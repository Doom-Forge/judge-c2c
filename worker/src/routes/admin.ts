import { Hono } from "hono";
import { z } from "zod";
import { repos, type AppEnv } from "../env";
import { randomToken, sha256 } from "../lib/crypto";
import { startEvaluation } from "../lib/evaluations";
import { appHealth } from "../lib/github";
import { audit, computeScores } from "../lib/scores";
import { requireKind } from "../lib/session";

export const admin = new Hono<AppEnv>();
admin.use("*", requireKind("admin"));

const body = async (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

admin.get("/overview", async (c) => {
	const [teams, settings, judges, assignments] = await c.env.DB.batch([
		c.env.DB.prepare(
			`SELECT t.id, t.code, t.name, t.lead_name, t.lead_email, t.repo, t.member_password_hash IS NOT NULL AS has_password,
			  (SELECT COUNT(*) FROM github_members g WHERE g.team_id = t.id) AS github_members,
			  (SELECT COUNT(*) FROM pull_requests p WHERE p.team_id = t.id) AS prs,
			  (SELECT COUNT(*) FROM documents d WHERE d.team_id = t.id) AS documents,
			  f.pr_number AS final_pr, f.head_sha AS final_sha,
			  (SELECT status FROM evaluations e WHERE e.team_id = t.id ORDER BY attempt DESC LIMIT 1) AS eval_status
			 FROM teams t LEFT JOIN final_submissions f ON f.team_id = t.id ORDER BY t.code`,
		),
		c.env.DB.prepare("SELECT key, value FROM settings"),
		c.env.DB.prepare("SELECT id, name, revoked, created_at FROM judges ORDER BY created_at"),
		c.env.DB.prepare("SELECT judge_id, team_id FROM judge_assignments"),
	]);
	const scores = await computeScores(c.env);
	return c.json({
		repos: repos(c.env),
		settings: Object.fromEntries((settings!.results as { key: string; value: string }[]).map((r) => [r.key, r.value === "true"])),
		teams: (teams!.results as { id: string }[]).map((t) => ({ ...t, score: scores.get(t.id) })),
		judges: judges!.results,
		assignments: assignments!.results,
	});
});

admin.get("/teams/:id", async (c) => {
	const id = c.req.param("id");
	const [members, prs, evals, marks, docs, overrides, activity] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT login, role, linked_at FROM github_members WHERE team_id = ?").bind(id),
		c.env.DB.prepare("SELECT repo, number, title, url, state, author_login, head_sha, form_ok, form_errors, updated_at FROM pull_requests WHERE team_id = ? ORDER BY number").bind(id),
		c.env.DB.prepare("SELECT id, attempt, head_sha, status, score, breakdown, error, created_at, finished_at FROM evaluations WHERE team_id = ? ORDER BY attempt DESC").bind(id),
		c.env.DB.prepare("SELECT j.name AS judge, m.judge_id, m.judge_score, m.document_score, m.remarks, m.submitted, m.updated_at FROM judge_marks m JOIN judges j ON j.id = m.judge_id WHERE m.team_id = ?").bind(id),
		c.env.DB.prepare("SELECT id, version, filename, bytes, uploaded_at FROM documents WHERE team_id = ? ORDER BY version DESC").bind(id),
		c.env.DB.prepare("SELECT part, value, reason, at FROM overrides WHERE team_id = ? ORDER BY id DESC").bind(id),
		c.env.DB.prepare("SELECT repo, actor_login, event, summary, at FROM activity WHERE team_id = ? ORDER BY id DESC LIMIT 200").bind(id),
	]);
	return c.json({
		members: members!.results,
		pullRequests: (prs!.results as Record<string, unknown>[]).map((p) => ({ ...p, form_errors: JSON.parse(String(p.form_errors)) })),
		evaluations: (evals!.results as Record<string, unknown>[]).map((e) => ({ ...e, breakdown: e.breakdown ? JSON.parse(String(e.breakdown)) : null })),
		marks: marks!.results,
		documents: docs!.results,
		overrides: overrides!.results,
		activity: activity!.results,
		score: (await computeScores(c.env, id)).get(id),
	});
});

/** CSV columns (header row required): team_code, team_name, lead_name, lead_email. Upserts by team_code. */
admin.post("/teams/import", async (c) => {
	const csv = await c.req.text();
	const rows = parseCsv(csv);
	if (rows.length < 2) return c.json({ error: "The CSV needs a header row and at least one team." }, 400);
	const header = rows[0]!.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
	const col = (name: string, ...alts: string[]) => [name, ...alts].map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;
	const idx = { code: col("team_code", "code", "team_id"), name: col("team_name", "team"), lead: col("lead_name", "team_lead", "leader_name", "name"), email: col("lead_email", "email", "leader_email") };
	if (Object.values(idx).some((i) => i < 0)) return c.json({ error: "Columns required: team_code, team_name, lead_name, lead_email." }, 400);
	const errors: string[] = [];
	const statements: D1PreparedStatement[] = [];
	const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
	rows.slice(1).forEach((r, i) => {
		if (r.every((v) => !v.trim())) return;
		const [code, name, lead, email] = [r[idx.code], r[idx.name], r[idx.lead], r[idx.email]].map((v) => (v ?? "").trim());
		if (!code || !name || !lead || !emailRe.test(email!)) return errors.push(`Row ${i + 2}: missing or invalid value`);
		statements.push(
			c.env.DB.prepare(
				`INSERT INTO teams (id, code, name, lead_name, lead_email) VALUES (?,?,?,?,?)
				 ON CONFLICT(code) DO UPDATE SET name = excluded.name, lead_name = excluded.lead_name, lead_email = excluded.lead_email`,
			).bind(randomToken(8), code, name, lead, email!.toLowerCase()),
		);
	});
	if (errors.length) return c.json({ error: "Fix these rows and upload again.", details: errors }, 400);
	try {
		await c.env.DB.batch(statements);
	} catch (e) {
		return c.json({ error: "Import failed — two teams may share a lead email.", details: [String(e)] }, 400);
	}
	await audit(c.env, "admin", "teams.import", { count: statements.length });
	return c.json({ ok: true, imported: statements.length });
});

admin.patch("/teams/:id", async (c) => {
	const parsed = z.object({ repo: z.enum(repos(c.env) as [string, ...string[]]).nullable().optional(), name: z.string().min(1).max(120).optional(), leadEmail: z.string().email().optional() }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Invalid change." }, 400);
	const d = parsed.data;
	if (d.repo !== undefined) await c.env.DB.prepare("UPDATE teams SET repo = ? WHERE id = ?").bind(d.repo, c.req.param("id")).run();
	if (d.name) await c.env.DB.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(d.name, c.req.param("id")).run();
	if (d.leadEmail) await c.env.DB.prepare("UPDATE teams SET lead_email = ? WHERE id = ?").bind(d.leadEmail.toLowerCase(), c.req.param("id")).run();
	await audit(c.env, "admin", "team.update", { id: c.req.param("id"), ...d });
	return c.json({ ok: true });
});

/** Unlocks a team's final submission (e.g. wrong PR chosen). Evaluation history is kept. */
admin.delete("/teams/:id/final", async (c) => {
	const reason = String(((await body(c)) as { reason?: string } | null)?.reason ?? "").trim();
	if (reason.length < 5) return c.json({ error: "Give a reason." }, 400);
	await c.env.DB.prepare("DELETE FROM final_submissions WHERE team_id = ?").bind(c.req.param("id")).run();
	await audit(c.env, "admin", "final.unlock", { team: c.req.param("id"), reason });
	return c.json({ ok: true });
});

admin.post("/teams/:id/rerun", async (c) => {
	try {
		const id = await startEvaluation(c.env, c.req.param("id"), c.executionCtx);
		await audit(c.env, "admin", "evaluation.rerun", { team: c.req.param("id"), evaluation: id });
		return c.json({ ok: true, id });
	} catch (e) {
		return c.json({ error: String(e instanceof Error ? e.message : e) }, 400);
	}
});

admin.post("/overrides", async (c) => {
	const parsed = z
		.object({ teamId: z.string(), part: z.enum(["automated", "document", "judge"]), value: z.number().min(0), reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500) })
		.refine((o) => o.value <= { automated: 40, document: 10, judge: 50 }[o.part], "Value is above the maximum for that part.")
		.safeParse(await body(c));
	if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid override (reason is required)." }, 400);
	const o = parsed.data;
	await c.env.DB.prepare("INSERT INTO overrides (team_id, part, value, reason) VALUES (?,?,?,?)").bind(o.teamId, o.part, o.value, o.reason).run();
	await audit(c.env, "admin", "score.override", o);
	return c.json({ ok: true });
});

/** Admin can reopen a judge's submitted marks so the judge can edit them. */
admin.post("/marks/reopen", async (c) => {
	const parsed = z.object({ judgeId: z.string(), teamId: z.string() }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Invalid request." }, 400);
	await c.env.DB.prepare("UPDATE judge_marks SET submitted = 0 WHERE judge_id = ? AND team_id = ?").bind(parsed.data.judgeId, parsed.data.teamId).run();
	await audit(c.env, "admin", "marks.reopen", parsed.data);
	return c.json({ ok: true });
});

admin.post("/settings", async (c) => {
	const parsed = z.object({ submissions_open: z.boolean().optional(), results_published: z.boolean().optional() }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Invalid settings." }, 400);
	for (const [k, v] of Object.entries(parsed.data)) {
		await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").bind(k, String(v)).run();
	}
	await audit(c.env, "admin", "settings.update", parsed.data);
	return c.json({ ok: true });
});

admin.post("/judges", async (c) => {
	const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Enter the judge's name." }, 400);
	const token = `dfj_${randomToken(24)}`;
	const id = randomToken(8);
	await c.env.DB.prepare("INSERT INTO judges (id, name, token_hash) VALUES (?,?,?)").bind(id, parsed.data.name, await sha256(token)).run();
	await audit(c.env, "admin", "judge.create", { id, name: parsed.data.name });
	return c.json({ id, name: parsed.data.name, token }); // token is shown once
});

admin.post("/judges/:id/revoke", async (c) => {
	await c.env.DB.prepare("UPDATE judges SET revoked = 1 WHERE id = ?").bind(c.req.param("id")).run();
	await c.env.DB.prepare("DELETE FROM sessions WHERE judge_id = ?").bind(c.req.param("id")).run();
	await audit(c.env, "admin", "judge.revoke", { id: c.req.param("id") });
	return c.json({ ok: true });
});

admin.post("/assignments", async (c) => {
	const parsed = z.object({ judgeId: z.string(), teamIds: z.array(z.string()).max(500), assign: z.boolean() }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Invalid assignment." }, 400);
	const { judgeId, teamIds, assign } = parsed.data;
	if (teamIds.length) {
		await c.env.DB.batch(
			teamIds.map((t) =>
				assign
					? c.env.DB.prepare("INSERT OR IGNORE INTO judge_assignments (judge_id, team_id) VALUES (?,?)").bind(judgeId, t)
					: c.env.DB.prepare("DELETE FROM judge_assignments WHERE judge_id = ? AND team_id = ?").bind(judgeId, t),
			),
		);
	}
	await audit(c.env, "admin", assign ? "assign" : "unassign", parsed.data);
	return c.json({ ok: true });
});

admin.get("/github", async (c) => c.json(await appHealth(c.env, repos(c.env))));

admin.get("/documents/:id", async (c) => {
	const doc = await c.env.DB.prepare("SELECT r2_key, filename, content_type FROM documents WHERE id = ?").bind(c.req.param("id")).first<{ r2_key: string; filename: string; content_type: string }>();
	const obj = doc && (await c.env.DOCS.get(doc.r2_key));
	if (!doc || !obj) return c.json({ error: "NOT_FOUND" }, 404);
	return new Response(obj.body, { headers: { "content-type": doc.content_type, "content-disposition": `attachment; filename="${doc.filename}"`, "cache-control": "private, no-store" } });
});

admin.get("/export.csv", async (c) => {
	const scores = await computeScores(c.env);
	const teams = await c.env.DB.prepare("SELECT id, code, name, repo FROM teams ORDER BY code").all<{ id: string; code: string; name: string; repo: string | null }>();
	const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
	const lines = [["team_code", "team_name", "repo", "automated_40", "document_10", "judge_50", "total_100", "judges"].join(",")];
	for (const t of teams.results) {
		const s = scores.get(t.id)!;
		lines.push([t.code, t.name, t.repo, s.automated, s.document, s.judge, s.total, s.judgeCount].map(esc).join(","));
	}
	return new Response(lines.join("\n"), { headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="doomforge-scores.csv"' } });
});

export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [], field = "", quoted = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (quoted) {
			if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
			else if (ch === '"') quoted = false;
			else field += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ",") { row.push(field); field = ""; }
		else if (ch === "\n" || ch === "\r") {
			if (ch === "\r" && text[i + 1] === "\n") i++;
			row.push(field); rows.push(row); row = []; field = "";
		} else field += ch;
	}
	if (field || row.length) { row.push(field); rows.push(row); }
	return rows;
}
