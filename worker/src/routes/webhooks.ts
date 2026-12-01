import { Hono } from "hono";
import { z } from "zod";
import { repos, type AppEnv } from "../env";
import { timingSafeEqual } from "../lib/crypto";
import { commentOnce, verifyWebhook } from "../lib/github";
import { validatePrForm } from "../lib/pr-form";

const FORM_MARKER = "<!-- doombot:form-check -->";

export const webhooks = new Hono<AppEnv>();

webhooks.post("/github", async (c) => {
	const raw = await c.req.text();
	if (!(await verifyWebhook(c.env, raw, c.req.header("x-hub-signature-256") ?? null))) return c.json({ error: "BAD_SIGNATURE" }, 401);
	const event = c.req.header("x-github-event") ?? "";
	const payload = JSON.parse(raw) as Record<string, any>;
	const repo: string | undefined = payload.repository?.name;
	if (!repo || payload.repository?.owner?.login !== c.env.GITHUB_ORG || !repos(c.env).includes(repo)) return c.json({ ignored: true });

	const sender = payload.sender as { id: number; login: string } | undefined;
	const senderTeam = sender
		? (await c.env.DB.prepare("SELECT team_id FROM github_members WHERE github_id = ?").bind(sender.id).first<{ team_id: string }>())?.team_id ?? null
		: null;

	// Tracking: log every action by anyone in the 4 repos.
	const summary = describe(event, payload);
	if (summary && sender) {
		await c.env.DB.prepare("INSERT INTO activity (team_id, repo, actor_login, event, summary) VALUES (?,?,?,?,?)").bind(senderTeam, repo, sender.login, event, summary).run();
	}

	if (event === "pull_request") {
		const pr = payload.pull_request;
		const author = pr.user as { id: number; login: string };
		const authorTeam = (await c.env.DB.prepare("SELECT team_id FROM github_members WHERE github_id = ?").bind(author.id).first<{ team_id: string }>())?.team_id ?? null;
		const form = validatePrForm(pr.body);
		const state = pr.merged ? "merged" : pr.state;
		await c.env.DB.prepare(
			`INSERT INTO pull_requests (repo, number, team_id, author_login, author_id, title, url, state, head_sha, form_ok, form_errors, updated_at)
			 VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
			 ON CONFLICT(repo, number) DO UPDATE SET team_id = COALESCE(pull_requests.team_id, excluded.team_id), title = excluded.title, state = excluded.state,
			  head_sha = excluded.head_sha, form_ok = excluded.form_ok, form_errors = excluded.form_errors, updated_at = excluded.updated_at`,
		)
			.bind(repo, pr.number, authorTeam, author.login, author.id, pr.title, pr.html_url, state, pr.head.sha, form.ok ? 1 : 0, JSON.stringify(form.errors), pr.updated_at)
			.run();

		if (["opened", "edited", "reopened"].includes(payload.action) && state === "open") {
			const finalErrors = form.ok ? validatePrForm(pr.body, { final: true }).errors : [];
			const lines = !form.ok
				? ["⚠️ **DoomBot: PR form incomplete.** Edit the PR description and fill in:", "", ...form.errors.map((e) => `- ${e}`), "", "This PR cannot be submitted for final evaluation until the form is complete."]
				: finalErrors.length
					? ["✅ **DoomBot: PR form complete.**", "", "Before this PR can be submitted as your team's **final PR**, also fill in:", "", ...finalErrors.map((e) => `- ${e}`)]
					: ["✅ **DoomBot: PR form complete.** Your team lead can submit this PR for final evaluation from the DOOMFORGE dashboard."];
			if (!authorTeam) lines.push("", "ℹ️ The author's GitHub account is not linked to a DOOMFORGE team yet. Sign in to the dashboard and connect GitHub.");
			c.executionCtx.waitUntil(commentOnce(c.env, repo, pr.number, FORM_MARKER, lines.join("\n")).catch((e) => console.error("form comment failed", String(e))));
		}
	}
	return c.json({ ok: true });
});

function describe(event: string, p: Record<string, any>): string | null {
	switch (event) {
		case "pull_request": return `PR #${p.pull_request.number} ${p.action}: ${p.pull_request.title}`;
		case "push": return `pushed ${p.commits?.length ?? 0} commit(s) to ${String(p.ref).replace("refs/heads/", "")}`;
		case "issues": return `issue #${p.issue.number} ${p.action}: ${p.issue.title}`;
		case "issue_comment": return `commented on #${p.issue.number}`;
		case "pull_request_review": return `reviewed PR #${p.pull_request.number} (${p.review.state})`;
		case "create": return `created ${p.ref_type} ${p.ref}`;
		case "fork": return "forked the repository";
		default: return null;
	}
}

/** Callback from the Cloudflare Container scorer. Score is out of 40; breakdown stays private. */
export const internal = new Hono<AppEnv>();
internal.post("/evaluations/:id/result", async (c) => {
	const auth = c.req.header("authorization") ?? "";
	if (!c.env.SCORER_TOKEN || !timingSafeEqual(auth, `Bearer ${c.env.SCORER_TOKEN}`)) return c.json({ error: "UNAUTHORIZED" }, 401);
	const parsed = z
		.object({ status: z.enum(["scored", "error"]), score: z.number().min(0).max(40).nullable(), breakdown: z.unknown(), error: z.string().max(2000).nullable().optional() })
		.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "INVALID" }, 400);
	const r = parsed.data;
	const res = await c.env.DB.prepare(
		"UPDATE evaluations SET status = ?, score = ?, breakdown = ?, error = ?, finished_at = datetime('now') WHERE id = ? AND status IN ('queued','running')",
	)
		.bind(r.status, r.status === "scored" ? r.score : null, JSON.stringify(r.breakdown ?? null), r.error ?? null, c.req.param("id"))
		.run();
	// Locked: a finished evaluation can't be overwritten by a late or replayed callback.
	if (!res.meta.changes) return c.json({ error: "ALREADY_FINISHED_OR_UNKNOWN" }, 409);
	return c.json({ ok: true });
});
