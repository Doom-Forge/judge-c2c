import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { audit, computeScores } from "../lib/scores";
import { requireKind } from "../lib/session";

/**
 * One judge owns both tasks for a team:
 * - "pr":  PR evaluation, 50 marks from a 5-part rubric (RUBRIC below)
 * - "doc": analysis document, 10 marks
 * A task lock controls editing. Team ownership persists after each task is submitted.
 */
export const judge = new Hono<AppEnv>();
judge.use("*", requireKind("judge"));

export const RUBRIC = [
	{ key: "new_features", field: "newFeatures", label: "New features", max: 25 },
	{ key: "relevance", field: "relevance", label: "Relevance of features to the problem statement, and scalability", max: 5 },
	{ key: "ui_ux", field: "uiUx", label: "UI and UX", max: 10 },
	{ key: "security", field: "security", label: "Security", max: 5 },
	{ key: "presentation", field: "presentation", label: "Presentation", max: 5 },
] as const;

type Task = "pr" | "doc";
const TASK = z.enum(["pr", "doc"]);
const MARKS_TABLE: Record<Task, string> = { pr: "pr_marks", doc: "doc_marks" };
type Ctx = { env: AppEnv["Bindings"] };

const EDITABLE_TASK = `SELECT 1 FROM review_locks l JOIN team_review_owners o USING (team_id, judge_id)
	WHERE l.team_id = ? AND l.judge_id = ? AND l.task = ?`;

const holdsLock = (c: Ctx, judgeId: string, teamId: string, task: Task) =>
	c.env.DB.prepare(EDITABLE_TASK).bind(teamId, judgeId, task).first();

/** Every team with a final PR or a document, with the status of both tasks for this judge. */
judge.get("/teams", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const me = await c.env.DB.prepare("SELECT name FROM judges WHERE id = ?").bind(judgeId).first<{ name: string }>();
	const rows = await c.env.DB.prepare(
		`SELECT t.id, t.code, t.name, t.repo, f.pr_number,
		  (SELECT COUNT(*) FROM documents d WHERE d.team_id = t.id) AS documents,
		  pm.submitted AS pr_submitted, dm.submitted AS doc_submitted,
		  (SELECT COUNT(*) FROM pr_marks x JOIN judges jx ON jx.id = x.judge_id AND jx.revoked = 0 WHERE x.team_id = t.id AND x.submitted = 1) AS pr_reviews,
		  (SELECT COUNT(*) FROM doc_marks x JOIN judges jx ON jx.id = x.judge_id AND jx.revoked = 0 WHERE x.team_id = t.id AND x.submitted = 1) AS doc_reviews,
		  lp.judge_id = ?1 AS pr_locked_by_me, ld.judge_id = ?1 AS doc_locked_by_me,
		  o.judge_id = ?1 AS owned_by_me, CASE WHEN o.judge_id != ?1 THEN jo.name END AS owned_by
		 FROM teams t
		 LEFT JOIN final_submissions f ON f.team_id = t.id
		 LEFT JOIN pr_marks pm ON pm.team_id = t.id AND pm.judge_id = ?1
		 LEFT JOIN doc_marks dm ON dm.team_id = t.id AND dm.judge_id = ?1
		 LEFT JOIN review_locks lp ON lp.team_id = t.id AND lp.task = 'pr'
		 LEFT JOIN review_locks ld ON ld.team_id = t.id AND ld.task = 'doc'
		 LEFT JOIN team_review_owners o ON o.team_id = t.id
		 LEFT JOIN judges jo ON jo.id = o.judge_id
		 WHERE f.team_id IS NOT NULL OR EXISTS (SELECT 1 FROM documents d WHERE d.team_id = t.id)
		 ORDER BY length(t.code), t.code`,
	)
		.bind(judgeId)
		.all();
	const scores = await computeScores(c.env);
	return c.json({ judge: me, rubric: RUBRIC, teams: rows.results.map((r) => ({ ...r, automated: scores.get(String(r.id))?.automated ?? null })) });
});

/** Start a task and reserve both reviews for the same judge. */
judge.post("/teams/:id/claim", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const teamId = c.req.param("id");
	const parsed = z.object({ task: TASK }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Choose PR evaluation or document review." }, 400);
	const task = parsed.data.task;
	if (task === "pr" && !(await c.env.DB.prepare("SELECT 1 AS ok FROM final_submissions WHERE team_id = ?").bind(teamId).first())) {
		return c.json({ error: "This team has not submitted a final PR yet." }, 400);
	}
	if (task === "doc" && !(await c.env.DB.prepare("SELECT 1 AS ok FROM documents WHERE team_id = ?").bind(teamId).first())) {
		return c.json({ error: "This team has not uploaded a document yet." }, 400);
	}
	const owner = await c.env.DB.prepare("SELECT judge_id FROM team_review_owners WHERE team_id = ?").bind(teamId).first<{ judge_id: string }>();
	if (owner && owner.judge_id !== judgeId) return c.json({ error: "Another judge owns both reviews for this team." }, 409);
	const done = await c.env.DB.prepare(`SELECT submitted FROM ${MARKS_TABLE[task]} WHERE judge_id = ? AND team_id = ?`).bind(judgeId, teamId).first<{ submitted: number }>();
	if (done?.submitted) return c.json({ error: "You already submitted marks for this." }, 409);
	const current = await c.env.DB.prepare("SELECT team_id FROM review_locks WHERE judge_id = ? AND task = ?").bind(judgeId, task).first<{ team_id: string }>();
	if (current && current.team_id !== teamId) {
		return c.json({ error: `Finish the ${task === "pr" ? "PR evaluation" : "document review"} you already started (submit final marks) before picking another.` }, 409);
	}
	// Both writes share a transaction, so concurrent PR and document claims cannot split the team.
	const now = Date.now();
	const [inserted, , held] = await c.env.DB.batch([
		c.env.DB.prepare(`INSERT OR IGNORE INTO review_locks (team_id, task, judge_id, locked_at)
			SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM judges WHERE id = ?3 AND revoked = 0)
			  AND NOT EXISTS (SELECT 1 FROM team_review_owners WHERE team_id = ?1 AND judge_id != ?3)
			  AND NOT EXISTS (SELECT 1 FROM ${MARKS_TABLE[task]} WHERE team_id = ?1 AND judge_id = ?3 AND submitted = 1)`)
			.bind(teamId, task, judgeId, now),
		c.env.DB.prepare(`INSERT OR IGNORE INTO team_review_owners (team_id, judge_id, claimed_at)
			SELECT team_id, judge_id, locked_at FROM review_locks WHERE team_id = ? AND judge_id = ? AND task = ?`)
			.bind(teamId, judgeId, task),
		c.env.DB.prepare(EDITABLE_TASK).bind(teamId, judgeId, task),
	]);
	if (!held?.results.length) return c.json({ error: "This review is unavailable. Refresh the list and try again." }, 409);
	if (inserted?.meta.changes) await audit(c.env, `judge:${judgeId}`, "review.claim", { teamId, task });
	return c.json({ ok: true });
});

judge.get("/teams/:id", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const teamId = c.req.param("id");
	if (!(await c.env.DB.prepare("SELECT 1 FROM team_review_owners WHERE team_id = ? AND judge_id = ?").bind(teamId, judgeId).first())) {
		return c.json({ error: "Pick an available team first." }, 403);
	}
	const [t, final, evaluation, docs, prs, pr, doc, locks] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT id, code, name, repo FROM teams WHERE id = ?").bind(teamId),
		c.env.DB.prepare("SELECT f.repo, f.pr_number, f.head_sha, f.submitted_at, p.url, p.title FROM final_submissions f LEFT JOIN pull_requests p ON p.repo = f.repo AND p.number = f.pr_number WHERE f.team_id = ?").bind(teamId),
		c.env.DB.prepare("SELECT status, score, breakdown, error, finished_at FROM evaluations WHERE team_id = ? ORDER BY attempt DESC LIMIT 1").bind(teamId),
		c.env.DB.prepare("SELECT id, version, filename, bytes, uploaded_at FROM documents WHERE team_id = ? ORDER BY version DESC").bind(teamId),
		c.env.DB.prepare("SELECT number, title, url, state, author_login, form_ok FROM pull_requests WHERE team_id = ? ORDER BY number").bind(teamId),
		c.env.DB.prepare("SELECT new_features, relevance, ui_ux, security, presentation, remarks, submitted, updated_at FROM pr_marks WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId),
		c.env.DB.prepare("SELECT score, remarks, submitted, updated_at FROM doc_marks WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId),
		c.env.DB.prepare("SELECT task FROM review_locks WHERE team_id = ? AND judge_id = ?").bind(teamId, judgeId),
	]);
	const ev = evaluation!.results[0] as { breakdown: string | null } | undefined;
	const mine = new Set((locks!.results as { task: Task }[]).map((l) => l.task));
	return c.json({
		team: t!.results[0],
		finalSubmission: final!.results[0] ?? null,
		evaluation: ev ? { ...ev, breakdown: ev.breakdown ? JSON.parse(ev.breakdown) : null } : null,
		automated: (await computeScores(c.env, teamId)).get(teamId)?.automated ?? null,
		documents: docs!.results,
		pullRequests: prs!.results,
		rubric: RUBRIC,
		prMarks: pr!.results[0] ?? null,
		docMarks: doc!.results[0] ?? null,
		prLockedByMe: mine.has("pr"),
		docLockedByMe: mine.has("doc"),
	});
});

const optionalMark = (max: number) => z.number().min(0).max(max).nullable();
const prSchema = z.object({
	newFeatures: optionalMark(25),
	relevance: optionalMark(5),
	uiUx: optionalMark(10),
	security: optionalMark(5),
	presentation: optionalMark(5),
	remarks: z.string().max(5000),
	submit: z.boolean(),
});

/** PR evaluation: 5-part rubric totalling 50. Draft saves keep the lock; final submit releases it. */
judge.put("/teams/:id/pr-marks", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const teamId = c.req.param("id");
	if (!(await holdsLock(c, judgeId, teamId, "pr"))) return c.json({ error: "You are not evaluating this PR. Pick it from the list first." }, 403);
	const parsed = prSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: `Marks must be within: ${RUBRIC.map((r) => `${r.label} 0-${r.max}`).join(", ")}.` }, 400);
	const m = parsed.data;
	if (m.submit && RUBRIC.some((r) => m[r.field] === null)) return c.json({ error: "Enter all five marks before submitting." }, 400);
	const existing = await c.env.DB.prepare("SELECT submitted FROM pr_marks WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId).first<{ submitted: number }>();
	if (existing?.submitted) return c.json({ error: "You already submitted this PR evaluation. Ask the super admin to reopen it." }, 409);
	const upsert = c.env.DB.prepare(
		`INSERT INTO pr_marks (judge_id, team_id, new_features, relevance, ui_ux, security, presentation, remarks, submitted, updated_at)
		 SELECT ?,?,?,?,?,?,?,?,?,datetime('now') WHERE EXISTS (${EDITABLE_TASK})
		 ON CONFLICT(judge_id, team_id) DO UPDATE SET new_features = excluded.new_features, relevance = excluded.relevance, ui_ux = excluded.ui_ux,
		   security = excluded.security, presentation = excluded.presentation, remarks = excluded.remarks, submitted = excluded.submitted, updated_at = excluded.updated_at
		 WHERE pr_marks.submitted = 0
		 RETURNING 1 AS saved`,
	).bind(judgeId, teamId, m.newFeatures, m.relevance, m.uiUx, m.security, m.presentation, m.remarks, m.submit ? 1 : 0, teamId, judgeId, "pr");
	if (m.submit) {
		const [saved] = await c.env.DB.batch([upsert, c.env.DB.prepare("DELETE FROM review_locks WHERE team_id = ? AND judge_id = ? AND task = 'pr'").bind(teamId, judgeId)]);
		if (!saved?.results.length) return c.json({ error: "This review is no longer editable." }, 409);
		await audit(c.env, `judge:${judgeId}`, "pr_marks.submit", { teamId });
	} else if (!(await upsert.all()).results.length) return c.json({ error: "This review is no longer editable." }, 409);
	return c.json({ ok: true });
});

/** Document review: one mark out of 10. */
judge.put("/teams/:id/doc-marks", async (c) => {
	const judgeId = c.get("session").judgeId!;
	const teamId = c.req.param("id");
	if (!(await holdsLock(c, judgeId, teamId, "doc"))) return c.json({ error: "You are not reviewing this document. Pick it from the list first." }, 403);
	const parsed = z.object({ score: optionalMark(10), remarks: z.string().max(5000), submit: z.boolean() }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Document marks must be 0-10." }, 400);
	const m = parsed.data;
	if (m.submit && m.score === null) return c.json({ error: "Enter the document mark before submitting." }, 400);
	const existing = await c.env.DB.prepare("SELECT submitted FROM doc_marks WHERE judge_id = ? AND team_id = ?").bind(judgeId, teamId).first<{ submitted: number }>();
	if (existing?.submitted) return c.json({ error: "You already submitted this document review. Ask the super admin to reopen it." }, 409);
	const upsert = c.env.DB.prepare(
		`INSERT INTO doc_marks (judge_id, team_id, score, remarks, submitted, updated_at)
		 SELECT ?,?,?,?,?,datetime('now') WHERE EXISTS (${EDITABLE_TASK})
		 ON CONFLICT(judge_id, team_id) DO UPDATE SET score = excluded.score, remarks = excluded.remarks, submitted = excluded.submitted, updated_at = excluded.updated_at
		 WHERE doc_marks.submitted = 0
		 RETURNING 1 AS saved`,
	).bind(judgeId, teamId, m.score, m.remarks, m.submit ? 1 : 0, teamId, judgeId, "doc");
	if (m.submit) {
		const [saved] = await c.env.DB.batch([upsert, c.env.DB.prepare("DELETE FROM review_locks WHERE team_id = ? AND judge_id = ? AND task = 'doc'").bind(teamId, judgeId)]);
		if (!saved?.results.length) return c.json({ error: "This review is no longer editable." }, 409);
		await audit(c.env, `judge:${judgeId}`, "doc_marks.submit", { teamId });
	} else if (!(await upsert.all()).results.length) return c.json({ error: "This review is no longer editable." }, 409);
	return c.json({ ok: true });
});

judge.get("/documents/:id", async (c) => {
	const doc = await c.env.DB.prepare(
		`SELECT d.r2_key, d.filename, d.content_type FROM documents d
		 JOIN team_review_owners o ON o.team_id = d.team_id WHERE d.id = ? AND o.judge_id = ?`,
	)
		.bind(c.req.param("id"), c.get("session").judgeId)
		.first<{ r2_key: string; filename: string; content_type: string }>();
	if (!doc) return c.json({ error: "NOT_FOUND" }, 404);
	const obj = await c.env.DOCS.get(doc.r2_key);
	if (!obj) return c.json({ error: "NOT_FOUND" }, 404);
	return new Response(obj.body, { headers: { "content-type": doc.content_type, "content-disposition": `attachment; filename="${doc.filename}"`, "cache-control": "private, no-store" } });
});
