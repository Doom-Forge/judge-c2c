import type { Env } from "../env";
import { randomToken } from "./crypto";
import { commentOnce } from "./github";

const NOTICE_MARKER = "<!-- doombot:final-evaluation -->";
const QUEUED_RESEND_MS = 2 * 60_000; // hand-off never confirmed: re-send after 2 min
const RUNNING_RESEND_MS = 30 * 60_000; // no result yet: re-send after 30 min (the scorer returns its saved result, it never re-runs)
const MAX_DISPATCHES = 30; // ~1-2 hours of automatic recovery before the admin is asked to rerun

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Hands one evaluation to the scorer, retrying network blips. Never marks the evaluation as
 * failed on its own: if the hand-off can't be confirmed it stays "queued" and the per-minute
 * sweeper re-sends it. The scorer runs each evaluation id at most once, so re-sends are free.
 */
export async function dispatchEvaluation(env: Env, id: string): Promise<boolean> {
	const ev = await env.DB.prepare("SELECT repo, head_sha, status FROM evaluations WHERE id = ?").bind(id).first<{ repo: string; head_sha: string; status: string }>();
	if (!ev || !["queued", "running"].includes(ev.status)) return false;
	await env.DB.prepare("UPDATE evaluations SET dispatched_at = ?, dispatch_count = dispatch_count + 1 WHERE id = ?").bind(Date.now(), id).run();
	if (!env.SCORER) return false; // stays queued until the scorer is configured
	const body = JSON.stringify({ evaluationId: id, owner: env.GITHUB_ORG, repo: ev.repo, sha: ev.head_sha, callback: `${env.PUBLIC_URL}/api/internal/evaluations/${id}/result` });
	for (const wait of [0, 1_000, 3_000]) {
		if (wait) await sleep(wait);
		try {
			const res = await env.SCORER.fetch("https://scorer/run", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.SCORER_TOKEN ?? ""}` }, body });
			if (res.ok) {
				await env.DB.prepare("UPDATE evaluations SET status = 'running' WHERE id = ? AND status = 'queued'").bind(id).run();
				return true;
			}
			console.error("scorer refused hand-off", id, res.status, (await res.text()).slice(0, 200));
		} catch (e) {
			console.error("scorer hand-off failed", id, String(e));
		}
	}
	return false;
}

/**
 * Queues a container run for the team's locked final submission.
 * The scorer receives repo + exact SHA, runs the hidden suite offline and posts the result
 * back to /api/internal/evaluations/:id/result.
 */
export async function startEvaluation(env: Env, teamId: string, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<string> {
	const final = await env.DB.prepare("SELECT repo, pr_number, head_sha FROM final_submissions WHERE team_id = ?")
		.bind(teamId)
		.first<{ repo: string; pr_number: number; head_sha: string }>();
	if (!final) throw new Error("No final submission");
	const prev = await env.DB.prepare("SELECT COALESCE(MAX(attempt), 0) AS n FROM evaluations WHERE team_id = ?").bind(teamId).first<{ n: number }>();
	const id = randomToken(12);
	await env.DB.prepare("INSERT INTO evaluations (id, team_id, repo, head_sha, attempt, status) VALUES (?,?,?,?,?, 'queued')")
		.bind(id, teamId, final.repo, final.head_sha, (prev?.n ?? 0) + 1)
		.run();

	const work = (async () => {
		await commentOnce(env, final.repo, final.pr_number, NOTICE_MARKER, "🛡️ **DoomBot is evaluating your PR.** This is your team's final submission. Results appear on the DOOMFORGE dashboard.").catch((e) =>
			console.error("notice failed", String(e)),
		);
		await dispatchEvaluation(env, id);
	})();
	if (ctx) ctx.waitUntil(work);
	else await work;
	return id;
}

/** Runs every minute (cron): re-sends evaluations whose hand-off or result went missing. */
export async function sweepEvaluations(env: Env): Promise<{ resent: number; gaveUp: number }> {
	const now = Date.now();
	const stuck = await env.DB.prepare(
		`SELECT id, dispatch_count FROM evaluations
		 WHERE (status = 'queued' AND (dispatched_at IS NULL OR dispatched_at < ?))
		    OR (status = 'running' AND dispatched_at < ?)
		 ORDER BY created_at LIMIT 50`,
	)
		.bind(now - QUEUED_RESEND_MS, now - RUNNING_RESEND_MS)
		.all<{ id: string; dispatch_count: number }>();
	let resent = 0;
	let gaveUp = 0;
	for (const e of stuck.results) {
		if (e.dispatch_count >= MAX_DISPATCHES) {
			await env.DB.prepare("UPDATE evaluations SET status = 'error', error = ?, finished_at = datetime('now') WHERE id = ? AND status IN ('queued','running')")
				.bind("Scoring could not be completed automatically. An organizer will rerun it.", e.id)
				.run();
			gaveUp++;
			continue;
		}
		await dispatchEvaluation(env, e.id);
		resent++;
	}
	if (resent || gaveUp) console.log("evaluation sweep", { resent, gaveUp });
	return { resent, gaveUp };
}
