import { Hono } from "hono";
import { z } from "zod";
import { repos, type AppEnv } from "../env";
import { hashPassword, randomToken } from "../lib/crypto";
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
		c.env.DB.prepare("SELECT id, code, name, lead_name, lead_email, repo, member_password_hash IS NOT NULL AS has_password FROM teams WHERE id = ?").bind(teamId),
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

team.post("/password", leadOnly, async (c) => {
	const parsed = z.object({ password: z.string().min(10, "Use at least 10 characters.").max(200) }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid password." }, 400);
	await c.env.DB.prepare("UPDATE teams SET member_password_hash = ? WHERE id = ?").bind(await hashPassword(parsed.data.password), c.get("session").teamId).run();
	// Changing the password signs out existing member sessions.
	await c.env.DB.prepare("DELETE FROM sessions WHERE team_id = ? AND kind = 'member'").bind(c.get("session").teamId).run();
	await audit(c.env, `team:${c.get("session").teamId}`, "password.set", {});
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
	try {
		sha = (await gh<{ head: { sha: string } }>(c.env, `/repos/${c.env.GITHUB_ORG}/${t.repo}/pulls/${parsed.data.prNumber}`)).head.sha;
	} catch {
		return c.json({ error: "Could not reach GitHub to lock your PR. Try again." }, 502);
	}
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
	const prev = await c.env.DB.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM documents WHERE team_id = ?").bind(s.teamId).first<{ v: number }>();
	const id = randomToken(12);
	const key = `teams/${s.teamId}/${id}.${ext}`;
	await c.env.DOCS.put(key, bytes, { httpMetadata: { contentType: DOC_TYPES[ext] } });
	const filename = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120);
	await c.env.DB.prepare("INSERT INTO documents (id, team_id, version, filename, content_type, bytes, r2_key) VALUES (?,?,?,?,?,?,?)")
		.bind(id, s.teamId, (prev?.v ?? 0) + 1, filename, DOC_TYPES[ext], file.size, key)
		.run();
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
