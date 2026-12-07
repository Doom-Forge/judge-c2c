import { Hono } from "hono";
import { z } from "zod";
import { repos, type AppEnv } from "../env";
import { validatePrForm } from "../lib/pr-form";
import { randomToken, sha256 } from "../lib/crypto";
import { startEvaluation } from "../lib/evaluations";
import { gh } from "../lib/github";
import { audit, computeScores, setting } from "../lib/scores";
import { requireKind } from "../lib/session";

const MAX_DOC_BYTES = 2 * 1024 * 1024;
const DOC_TYPES: Record<string, string> = {
	pdf: "application/pdf",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const team = new Hono<AppEnv>();
team.use("*", requireKind("lead", "member"));

const leadOnly = requireKind("lead");

team.get("/", async (c) => {
	const s = c.get("session");
	const teamId = s.teamId!;
	const [t, members, prs, final, evaluation, docs] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT id, code, name, lead_name, lead_email, repo, (SELECT COUNT(*) FROM sessions m WHERE m.team_id = teams.id AND m.kind = 'member' AND m.expires_at > unixepoch() * 1000) AS member_sessions FROM teams WHERE id = ?").bind(teamId),
		c.env.DB.prepare("SELECT login, role, linked_at FROM github_members WHERE team_id = ? ORDER BY linked_at").bind(teamId),
		c.env.DB.prepare("SELECT repo, number, title, url, state, head_sha, author_login, form_ok, form_errors, updated_at FROM pull_requests WHERE team_id = ? ORDER BY updated_at DESC").bind(teamId),
		c.env.DB.prepare("SELECT repo, pr_number, head_sha, submitted_by, submitted_at FROM final_submissions WHERE team_id = ?").bind(teamId),
		c.env.DB.prepare("SELECT status, score, created_at, finished_at FROM evaluations WHERE team_id = ? ORDER BY attempt DESC LIMIT 1").bind(teamId),
		c.env.DB.prepare("SELECT id, version, filename, bytes, uploaded_at FROM documents WHERE team_id = ? ORDER BY version DESC").bind(teamId),
	]);
	const published = (await setting(c.env, "results_published")) === "true";
	const submissionsOpen = (await setting(c.env, "submissions_open")) === "true";
	const score = (await computeScores(c.env, teamId)).get(teamId)!;
	const ev = evaluation!.results[0] as { status: string; score: number | null } | undefined;
	return c.json({
		role: s.kind,
		githubLinked: s.githubId !== null,
		team: t!.results[0],
		repos: repos(c.env),
		org: c.env.GITHUB_ORG,
		members: members!.results,
		pullRequests: (prs!.results as Record<string, unknown>[]).map((p) => ({ ...p, form_errors: JSON.parse(String(p.form_errors)) })),
		finalSubmission: final!.results[0] ?? null,
		// The 40-mark automated score is shown (locked) as soon as it exists. No test breakdown is ever returned.
		evaluation: ev ? { status: ev.status, score: ev.status === "scored" ? score.automated : null } : null,
		documents: docs!.results,
		submissionsOpen,
		results: published ? { automated: score.automated, document: score.document, judge: score.judge, total: score.total } : null,
	});
});

team.post("/repo", leadOnly, async (c) => {
	const parsed = z.object({ repo: z.enum(repos(c.env) as [string, ...string[]]) }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Choose one of the challenge repositories." }, 400);
	const res = await c.env.DB.prepare("UPDATE teams SET repo = ? WHERE id = ? AND repo IS NULL").bind(parsed.data.repo, c.get("session").teamId).run();
	if (!res.meta.changes) return c.json({ error: "Your repository is already chosen. Ask an organizer to change it." }, 409);
	await audit(c.env, `team:${c.get("session").teamId}`, "repo.select", parsed.data);
	return c.json({ ok: true });
});

const INVITE_DURATIONS = { "15m": 15, "1h": 60, "6h": 360, "24h": 1440 } as const;

const liveInvite = (c: { env: AppEnv["Bindings"] }, teamId: string) =>
	c.env.DB.prepare("SELECT created_at, expires_at, max_uses, uses FROM member_invites WHERE team_id = ? AND revoked = 0 AND expires_at > ? AND uses < max_uses ORDER BY created_at DESC LIMIT 1")
		.bind(teamId, Date.now())
		.first<{ created_at: number; expires_at: number; max_uses: number; uses: number }>();

/** Current invite link status (the link itself is only shown once, when created). */
team.get("/invite", leadOnly, async (c) => c.json({ invite: await liveInvite(c, c.get("session").teamId!) }));

/** Creates a temporary member invite link. Any previous link stops working. */
team.post("/invite", leadOnly, async (c) => {
	const parsed = z.object({
		duration: z.enum(Object.keys(INVITE_DURATIONS) as [keyof typeof INVITE_DURATIONS, ...(keyof typeof INVITE_DURATIONS)[]]),
		maxUses: z.number().int().min(1).max(10),
	}).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Choose how long the link lasts and how many people can use it (1–10)." }, 400);
	const teamId = c.get("session").teamId!;
	const token = randomToken();
	const now = Date.now();
	const expiresAt = now + INVITE_DURATIONS[parsed.data.duration] * 60_000;
	await c.env.DB.batch([
		c.env.DB.prepare("UPDATE member_invites SET revoked = 1 WHERE team_id = ? AND revoked = 0").bind(teamId),
		c.env.DB.prepare("INSERT INTO member_invites (token_hash, team_id, created_at, expires_at, max_uses) VALUES (?,?,?,?,?)").bind(await sha256(token), teamId, now, expiresAt, parsed.data.maxUses),
	]);
	await audit(c.env, `team:${teamId}`, "invite.create", parsed.data);
	// Token goes in the URL fragment so it never reaches server logs or Referer headers.
	return c.json({ url: `${c.env.PUBLIC_URL}/join#${token}`, expiresAt, maxUses: parsed.data.maxUses });
});

team.delete("/invite", leadOnly, async (c) => {
	const teamId = c.get("session").teamId!;
	await c.env.DB.prepare("UPDATE member_invites SET revoked = 1 WHERE team_id = ? AND revoked = 0").bind(teamId).run();
	await audit(c.env, `team:${teamId}`, "invite.revoke", {});
	return c.json({ ok: true });
});

/** Signs out every member session of the team (the lead stays signed in). */
team.post("/members/signout", leadOnly, async (c) => {
	const teamId = c.get("session").teamId!;
	await c.env.DB.prepare("DELETE FROM sessions WHERE team_id = ? AND kind = 'member'").bind(teamId).run();
	await audit(c.env, `team:${teamId}`, "members.signout", {});
	return c.json({ ok: true });
});

/** Locks one PR as the team's final submission and queues the container run. One-way. */
team.post("/final", leadOnly, async (c) => {
	const s = c.get("session");
	if (s.githubId === null) return c.json({ error: "Connect your GitHub account first." }, 403);
	if ((await setting(c.env, "submissions_open")) !== "true") return c.json({ error: "Final submissions are closed." }, 403);
	const parsed = z.object({ prNumber: z.number().int().positive() }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Choose a pull request." }, 400);
	const t = await c.env.DB.prepare("SELECT repo FROM teams WHERE id = ?").bind(s.teamId).first<{ repo: string | null }>();
	if (!t?.repo) return c.json({ error: "Choose your repository first." }, 400);
	const pr = await c.env.DB.prepare("SELECT state, form_ok FROM pull_requests WHERE repo = ? AND number = ? AND team_id = ?")
		.bind(t.repo, parsed.data.prNumber, s.teamId)
		.first<{ state: string; form_ok: number }>();
	if (!pr) return c.json({ error: "That pull request does not belong to your team." }, 404);
	if (pr.state !== "open") return c.json({ error: "Only an open pull request can be submitted." }, 400);
	if (!pr.form_ok) return c.json({ error: "Complete the PR form on GitHub before submitting." }, 400);
	// Freeze the exact commit GitHub reports right now.
	let sha: string;
	let prBody: string | null;
	{
		let live: { head: { sha: string }; body: string | null } | null = null;
		// GitHub blips are retried here so the team's single click goes through.
		for (const wait of [0, 700, 2_000, 4_000]) {
			if (wait) await new Promise((r) => setTimeout(r, wait));
			try { live = await gh<{ head: { sha: string }; body: string | null }>(c.env, `/repos/${c.env.GITHUB_ORG}/${t.repo}/pulls/${parsed.data.prNumber}`); break; }
			catch (e) { console.error("final: github lookup failed", String(e)); }
		}
		if (!live) return c.json({ error: "GitHub is not responding right now. Your PR is not submitted yet; please try again in a minute." }, 502);
		sha = live.head.sha;
		prBody = live.body;
	}
	// The final PR must also have the sections that are optional on working PRs (ElevenLabs).
	const finalForm = validatePrForm(prBody, { final: true });
	if (!finalForm.ok) return c.json({ error: `Fix the PR form before submitting it as final: ${finalForm.errors.join("; ")}` }, 400);
	const res = await c.env.DB.prepare("INSERT OR IGNORE INTO final_submissions (team_id, repo, pr_number, head_sha, submitted_by) VALUES (?,?,?,?,?)")
		.bind(s.teamId, t.repo, parsed.data.prNumber, sha, String(s.githubId))
		.run();
	if (!res.meta.changes) return c.json({ error: "Your team has already submitted its final PR." }, 409);
	await audit(c.env, `team:${s.teamId}`, "final.submit", { repo: t.repo, pr: parsed.data.prNumber, sha });
	await startEvaluation(c.env, s.teamId!, c.executionCtx);
	return c.json({ ok: true, sha });
});

team.post("/documents", leadOnly, async (c) => {
	const s = c.get("session");
	if ((await setting(c.env, "submissions_open")) !== "true") return c.json({ error: "Submissions are closed. The document can no longer be changed." }, 403);
	const form = await c.req.formData().catch(() => null);
	const file = form?.get("file");
	if (!(file instanceof File)) return c.json({ error: "Choose a PDF or DOCX file." }, 400);
	const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
	if (!DOC_TYPES[ext]) return c.json({ error: "Only PDF or DOCX files are accepted." }, 400);
	if (file.size > MAX_DOC_BYTES) return c.json({ error: "The file is larger than 2 MB." }, 400);
	const bytes = new Uint8Array(await file.arrayBuffer());
	// Check magic bytes, not just the extension.
	const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
	const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
	if ((ext === "pdf" && !isPdf) || (ext === "docx" && !isZip)) return c.json({ error: "The file content does not match its type." }, 400);
	const id = randomToken(12);
	const key = `teams/${s.teamId}/${id}.${ext}`;
	await c.env.DOCS.put(key, bytes, { httpMetadata: { contentType: DOC_TYPES[ext] } });
	const filename = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120);
	// The version is picked inside the INSERT, so uploads at the same moment get 1, 2, 3... instead of clashing.
	// A rare clash between two replicas is retried; the stored file is removed if the row can't be written.
	for (let attempt = 0; ; attempt++) {
		try {
			await c.env.DB.prepare(
				`INSERT INTO documents (id, team_id, version, filename, content_type, bytes, r2_key)
				 SELECT ?1, ?2, COALESCE(MAX(version), 0) + 1, ?3, ?4, ?5, ?6 FROM documents WHERE team_id = ?2`,
			)
				.bind(id, s.teamId, filename, DOC_TYPES[ext], file.size, key)
				.run();
			break;
		} catch (e) {
			if (attempt < 3 && /UNIQUE/.test(String(e))) continue;
			await c.env.DOCS.delete(key).catch(() => undefined);
			throw e;
		}
	}
	return c.json({ ok: true });
});

team.get("/documents/:id", async (c) => {
	const doc = await c.env.DB.prepare("SELECT r2_key, filename, content_type FROM documents WHERE id = ? AND team_id = ?")
		.bind(c.req.param("id"), c.get("session").teamId)
		.first<{ r2_key: string; filename: string; content_type: string }>();
	if (!doc) return c.json({ error: "NOT_FOUND" }, 404);
	const obj = await c.env.DOCS.get(doc.r2_key);
	if (!obj) return c.json({ error: "NOT_FOUND" }, 404);
	return new Response(obj.body, { headers: { "content-type": doc.content_type, "content-disposition": `attachment; filename="${doc.filename}"`, "cache-control": "private, no-store" } });
});
