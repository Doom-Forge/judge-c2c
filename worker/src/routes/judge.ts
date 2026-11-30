import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { computeScores } from "../lib/scores";
import { requireKind } from "../lib/session";

export const judge = new Hono<AppEnv>();
judge.use("*", requireKind("judge"));

const assigned = (c: { env: AppEnv["Bindings"] }, judgeId: string, teamId: string) =>
	c.env.DB.prepare("SELECT 1 AS ok FROM judge_assignments WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId).first();

judge.get("/teams", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const me = await c.env.DB.prepare("SELECT name FROM judges WHERE id = ?").bind(judgeId).first<{ name: string }>();
	const rows = await c.env.DB.prepare(
		`SELECT t.id, t.code, t.name, t.repo, f.pr_number, m.judge_score, m.document_score, m.submitted,
		  (SELECT COUNT(*) FROM documents d WHERE d.team_id = t.id) AS documents
		 FROM judge_assignments a JOIN teams t ON t.id = a.team_id
		 LEFT JOIN final_submissions f ON f.team_id = t.id
		 LEFT JOIN judge_marks m ON m.team_id = t.id AND m.judge_id = a.judge_id
		 WHERE a.judge_id = ? ORDER BY t.code`,
	)
		.bind(judgeId)
		.all();
	const scores = await computeScores(c.env);
	return c.json({
		judge: me,
		teams: rows.results.map((r) => ({ ...r, automated: scores.get(String(r.id))?.automated ?? null })),
	});
});

judge.get("/teams/:id", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const teamId = c.req.param("id");
	if (!(await assigned(c, judgeId, teamId))) return c.json({ error: "This team is not assigned to you." }, 403);
	const [t, final, evaluation, docs, prs, mine] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT id, code, name, repo FROM teams WHERE id = ?").bind(teamId),
		c.env.DB.prepare("SELECT f.repo, f.pr_number, f.head_sha, f.submitted_at, p.url, p.title FROM final_submissions f LEFT JOIN pull_requests p ON p.repo = f.repo AND p.number = f.pr_number WHERE f.team_id = ?").bind(teamId),
		c.env.DB.prepare("SELECT status, score, breakdown, error, finished_at FROM evaluations WHERE team_id = ? ORDER BY attempt DESC LIMIT 1").bind(teamId),
		c.env.DB.prepare("SELECT id, version, filename, bytes, uploaded_at FROM documents WHERE team_id = ? ORDER BY version DESC").bind(teamId),
		c.env.DB.prepare("SELECT number, title, url, state, author_login, form_ok FROM pull_requests WHERE team_id = ? ORDER BY number").bind(teamId),
		c.env.DB.prepare("SELECT judge_score, document_score, remarks, submitted, updated_at FROM judge_marks WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId),
	]);
	const ev = evaluation!.results[0] as { breakdown: string | null } | undefined;
	return c.json({
		team: t!.results[0],
		finalSubmission: final!.results[0] ?? null,
		evaluation: ev ? { ...ev, breakdown: ev.breakdown ? JSON.parse(ev.breakdown) : null } : null,
		automated: (await computeScores(c.env, teamId)).get(teamId)?.automated ?? null,
		documents: docs!.results,
		pullRequests: prs!.results,
		marks: mine!.results[0] ?? null,
	});
});

judge.put("/teams/:id/marks", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const teamId = c.req.param("id");
	if (!(await assigned(c, judgeId, teamId))) return c.json({ error: "This team is not assigned to you." }, 403);
	const parsed = z
		.object({
			judgeScore: z.number().min(0).max(50).nullable(),
			documentScore: z.number().min(0).max(10).nullable(),
			remarks: z.string().max(5000),
			submit: z.boolean(),
		})
		.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Judge marks must be 0–50 and document marks 0–10." }, 400);
	const m = parsed.data;
	if (m.submit && (m.judgeScore === null || m.documentScore === null)) return c.json({ error: "Enter both marks before submitting." }, 400);
	const existing = await c.env.DB.prepare("SELECT submitted FROM judge_marks WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId).first<{ submitted: number }>();
	if (existing?.submitted) return c.json({ error: "You already submitted marks for this team. Ask the super admin to change them." }, 409);
	await c.env.DB.prepare(
		`INSERT INTO judge_marks (judge_id, team_id, judge_score, document_score, remarks, submitted, updated_at) VALUES (?,?,?,?,?,?, datetime('now'))
		 ON CONFLICT(judge_id, team_id) DO UPDATE SET judge_score = excluded.judge_score, document_score = excluded.document_score, remarks = excluded.remarks, submitted = excluded.submitted, updated_at = excluded.updated_at`,
	)
		.bind(judgeId, teamId, m.judgeScore, m.documentScore, m.remarks, m.submit ? 1 : 0)
		.run();
	return c.json({ ok: true });
});

judge.get("/documents/:id", async (c) => {
	const doc = await c.env.DB.prepare(
		"SELECT d.r2_key, d.filename, d.content_type FROM documents d JOIN judge_assignments a ON a.team_id = d.team_id AND a.judge_id = ? WHERE d.id = ?",
	)
		.bind(c.get("session").judgeId, c.req.param("id"))
		.first<{ r2_key: string; filename: string; content_type: string }>();
	if (!doc) return c.json({ error: "NOT_FOUND" }, 404);
	const obj = await c.env.DOCS.get(doc.r2_key);
	if (!obj) return c.json({ error: "NOT_FOUND" }, 404);
	return new Response(obj.body, { headers: { "content-type": doc.content_type, "content-disposition": `attachment; filename="${doc.filename}"`, "cache-control": "private, no-store" } });
});
