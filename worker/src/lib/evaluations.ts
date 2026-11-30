import type { Env } from "../env";
import { randomToken } from "./crypto";
import { commentOnce } from "./github";

const NOTICE_MARKER = "<!-- doombot:final-evaluation -->";

/**
 * Queues a container run for the team's locked final submission.
 * The scorer (Cloudflare Container gateway) receives repo + exact SHA, runs the hidden
 * suite offline and posts the result back to /api/internal/evaluations/:id/result.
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
		if (!env.SCORER) return; // Stays queued until the scorer is deployed; admin can rerun later.
		const res = await env.SCORER.fetch("https://scorer/run", {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${env.SCORER_TOKEN ?? ""}` },
			body: JSON.stringify({ evaluationId: id, owner: env.GITHUB_ORG, repo: final.repo, sha: final.head_sha, callback: `${env.PUBLIC_URL}/api/internal/evaluations/${id}/result` }),
		});
		await env.DB.prepare("UPDATE evaluations SET status = ? , error = ? WHERE id = ? AND status = 'queued'")
			.bind(res.ok ? "running" : "error", res.ok ? null : `Scorer rejected the job (${res.status})`, id)
			.run();
	})();
	if (ctx) ctx.waitUntil(work);
	else await work;
	return id;
}
