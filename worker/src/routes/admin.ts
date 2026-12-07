import { Hono } from "hono";
import { z } from "zod";
import { repos, type AppEnv } from "../env";
import { randomToken, sha256 } from "../lib/crypto";
import { startEvaluation } from "../lib/evaluations";
import { appHealth } from "../lib/github";
import { inviteEmail, smtpTestEmail } from "../lib/email-templates";
import { sendMail, verifyMailLogin } from "../lib/mail";
import { audit, computeScores } from "../lib/scores";
import { requireKind } from "../lib/session";

export const admin = new Hono<AppEnv>();
admin.use("*", requireKind("admin"));

const body = async (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

admin.get("/overview", async (c) => {
	const [teams, settings, judges, reviewOwners] = await c.env.DB.batch([
		c.env.DB.prepare(
			`SELECT t.id, t.code, t.name, t.lead_name, t.lead_email, t.repo, 
			  (SELECT COUNT(*) FROM github_members g WHERE g.team_id = t.id) AS github_members,
			  (SELECT COUNT(*) FROM pull_requests p WHERE p.team_id = t.id) AS prs,
			  (SELECT COUNT(*) FROM documents d WHERE d.team_id = t.id) AS documents,
			  f.pr_number AS final_pr, f.head_sha AS final_sha,
			  (SELECT status FROM evaluations e WHERE e.team_id = t.id ORDER BY attempt DESC LIMIT 1) AS eval_status
			 FROM teams t LEFT JOIN final_submissions f ON f.team_id = t.id ORDER BY length(t.code), t.code`,
		),
		c.env.DB.prepare("SELECT key, value FROM settings"),
		c.env.DB.prepare("SELECT id, name, revoked, created_at FROM judges ORDER BY created_at"),
		c.env.DB.prepare(`SELECT o.team_id, o.judge_id, j.name AS judge, o.claimed_at,
		    EXISTS (SELECT 1 FROM pr_marks p WHERE p.team_id = o.team_id AND p.judge_id = o.judge_id AND p.submitted = 1) AS pr_done,
		    EXISTS (SELECT 1 FROM doc_marks d WHERE d.team_id = o.team_id AND d.judge_id = o.judge_id AND d.submitted = 1) AS doc_done
		    FROM team_review_owners o JOIN judges j ON j.id = o.judge_id ORDER BY o.claimed_at`),
	]);
	const scores = await computeScores(c.env);
	return c.json({
		repos: repos(c.env),
		settings: Object.fromEntries((settings!.results as { key: string; value: string }[]).map((r) => [r.key, r.value === "true"])),
		teams: (teams!.results as { id: string }[]).map((t) => ({ ...t, score: scores.get(t.id) })),
		judges: judges!.results,
		reviewOwners: reviewOwners!.results,
	});
});

admin.get("/teams/:id", async (c) => {
	const id = c.req.param("id");
	const [members, prs, evals, marks, docs, overrides, activity] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT login, role, linked_at FROM github_members WHERE team_id = ?").bind(id),
		c.env.DB.prepare("SELECT repo, number, title, url, state, author_login, head_sha, form_ok, form_errors, updated_at FROM pull_requests WHERE team_id = ? ORDER BY number").bind(id),
		c.env.DB.prepare("SELECT id, attempt, head_sha, status, score, breakdown, error, created_at, finished_at FROM evaluations WHERE team_id = ? ORDER BY attempt DESC").bind(id),
		c.env.DB.prepare(
			`SELECT 'pr' AS task, j.name AS judge, m.judge_id, m.new_features, m.relevance, m.ui_ux, m.security, m.presentation,
			   (m.new_features + m.relevance + m.ui_ux + m.security + m.presentation) AS total, NULL AS score, m.remarks, m.submitted, m.updated_at
			 FROM pr_marks m JOIN judges j ON j.id = m.judge_id WHERE m.team_id = ?1
			 UNION ALL
			 SELECT 'doc', j.name, m.judge_id, NULL, NULL, NULL, NULL, NULL, NULL, m.score, m.remarks, m.submitted, m.updated_at
			 FROM doc_marks m JOIN judges j ON j.id = m.judge_id WHERE m.team_id = ?1`,
		).bind(id),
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

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Next free DF-NN codes, so CSVs from Unstop don't need a code column. */
async function nextCodes(env: AppEnv["Bindings"], n: number): Promise<string[]> {
	const rows = await env.DB.prepare("SELECT code FROM teams WHERE code LIKE 'DF-%'").all<{ code: string }>();
	let max = 0;
	for (const r of rows.results) max = Math.max(max, Number(r.code.slice(3)) || 0);
	return Array.from({ length: n }, (_, i) => `DF-${String(max + i + 1).padStart(2, "0")}`);
}


async function sendInvites(env: AppEnv["Bindings"], list: { lead: string; team: string; email: string; code: string }[]): Promise<{ sent: number; failed: string[] }> {
	let sent = 0;
	const failed: string[] = [];
	for (const t of list) {
		try { await sendMail(env, t.email, inviteEmail({ publicUrl: env.PUBLIC_URL, leadName: t.lead, teamName: t.team, teamCode: t.code })); sent++; }
		catch (e) { failed.push(`${t.email}: ${e instanceof Error ? e.message : String(e)}`); }
	}
	return { sent, failed };
}

const upsertTeam = (env: AppEnv["Bindings"], code: string, name: string, lead: string, email: string) =>
	env.DB.prepare(
		`INSERT INTO teams (id, code, name, lead_name, lead_email) VALUES (?,?,?,?,?)
		 ON CONFLICT(code) DO UPDATE SET name = excluded.name, lead_name = excluded.lead_name, lead_email = excluded.lead_email`,
	).bind(randomToken(8), code, name, lead, email.toLowerCase());

/**
 * CSV import (header row required). Columns: team_name, lead_name, lead_email, optional team_code.
 * Upserts by team_code; rows without a code get the next free DF-NN. ?invite=1 emails each lead.
 */
admin.post("/teams/import", async (c) => {
	const csv = await c.req.text();
	const rows = parseCsv(csv);
	if (rows.length < 2) return c.json({ error: "The CSV needs a header row and at least one team." }, 400);
	const header = rows[0]!.map((h) => h.trim().toLowerCase().replace(/['’]/g, "").replace(/[\s-]+/g, "_"));
	const col = (...names: string[]) => names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;
	const idx = {
		code: col("team_code", "code", "team_id"),
		name: col("team_name", "team"),
		lead: col("lead_name", "team_lead", "team_leader", "team_leader_name", "leader_name", "name", "candidate_name"),
		email: col("lead_email", "team_lead_email", "team_leader_email", "leader_email", "email", "email_id", "candidates_email"),
	};
	if (idx.name < 0 || idx.lead < 0 || idx.email < 0) return c.json({ error: "Columns required: team_name, lead_name, lead_email (team_code optional)." }, 400);
	const errors: string[] = [];
	const parsed: { code: string; name: string; lead: string; email: string }[] = [];
	const seen = new Set<string>();
	rows.slice(1).forEach((r, i) => {
		if (r.every((v) => !v.trim())) return;
		const get = (j: number) => (j >= 0 ? (r[j] ?? "").trim() : "");
		const row = { code: get(idx.code), name: get(idx.name), lead: get(idx.lead), email: get(idx.email).toLowerCase() };
		if (!row.name || !row.lead || !emailRe.test(row.email)) return errors.push(`Row ${i + 2}: missing team name, lead name or a valid email`);
		if (seen.has(row.email)) return errors.push(`Row ${i + 2}: ${row.email} appears twice`);
		seen.add(row.email);
		parsed.push(row);
	});
	if (errors.length) return c.json({ error: "Fix these rows and upload again.", details: errors }, 400);
	// Rows without a code: reuse the team already registered with that email, else assign the next DF-NN.
	const existing = new Map((await c.env.DB.prepare("SELECT code, lead_email FROM teams").all<{ code: string; lead_email: string }>()).results.map((t) => [t.lead_email.toLowerCase(), t.code]));
	const missing = parsed.filter((p) => !p.code && !existing.has(p.email));
	const fresh = await nextCodes(c.env, missing.length);
	missing.forEach((p, i) => (p.code = fresh[i]!));
	parsed.forEach((p) => { if (!p.code) p.code = existing.get(p.email)!; });
	try {
		await c.env.DB.batch(parsed.map((p) => upsertTeam(c.env, p.code, p.name, p.lead, p.email)));
	} catch (e) {
		return c.json({ error: "Import failed: a lead email may already belong to a different team code.", details: [String(e)] }, 400);
	}
	await audit(c.env, "admin", "teams.import", { count: parsed.length });
	const invites = c.req.query("invite") === "1" ? await sendInvites(c.env, parsed.map((p) => ({ lead: p.lead, team: p.name, email: p.email, code: p.code! }))) : null;
	return c.json({ ok: true, imported: parsed.length, invites });
});

/** Adds (or updates, by code) a single team lead by hand. */
admin.post("/teams", async (c) => {
	const parsed = z
		.object({ code: z.string().trim().max(20).optional(), name: z.string().trim().min(1).max(120), leadName: z.string().trim().min(1).max(120), leadEmail: z.string().trim().email(), invite: z.boolean().optional() })
		.safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Enter a team name, the lead's name and a valid email." }, 400);
	const d = parsed.data;
	const clash = await c.env.DB.prepare("SELECT code FROM teams WHERE lead_email = ?").bind(d.leadEmail.toLowerCase()).first<{ code: string }>();
	if (clash && clash.code !== d.code) return c.json({ error: `That email is already the lead of team ${clash.code}.` }, 409);
	const code = d.code || (await nextCodes(c.env, 1))[0]!;
	await upsertTeam(c.env, code, d.name, d.leadName, d.leadEmail).run();
	await audit(c.env, "admin", "team.add", { code, email: d.leadEmail });
	const invites = d.invite ? await sendInvites(c.env, [{ lead: d.leadName, team: d.name, email: d.leadEmail.toLowerCase(), code }]) : null;
	return c.json({ ok: true, code, invites });
});

/** Logs in to SMTP and disconnects, checks the password without sending an email. */
admin.post("/mail/check", async (c) => {
	try {
		await verifyMailLogin(c.env);
		return c.json({ ok: true });
	} catch (e) {
		return c.json({ error: `SMTP login failed: ${e instanceof Error ? e.message : String(e)}` }, 502);
	}
});

/** Sends a test email so the organizers can confirm SpaceMail SMTP works. */
admin.post("/mail/test", async (c) => {
	const parsed = z.object({ to: z.string().trim().email() }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Enter a valid email." }, 400);
	try {
		await sendMail(c.env, parsed.data.to, smtpTestEmail({ publicUrl: c.env.PUBLIC_URL, sentAt: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" }));
		return c.json({ ok: true });
	} catch (e) {
		return c.json({ error: `SMTP failed: ${e instanceof Error ? e.message : String(e)}` }, 502);
	}
});

admin.patch("/teams/:id", async (c) => {
	const parsed = z.object({ repo: z.enum(repos(c.env) as [string, ...string[]]).nullable().optional(), name: z.string().min(1).max(120).optional(), leadEmail: z.string().email().optional() }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Invalid change." }, 400);
	const d = parsed.data;
	const id = c.req.param("id");
	const current = await c.env.DB.prepare("SELECT lead_email FROM teams WHERE id = ?").bind(id).first<{ lead_email: string }>();
	if (!current) return c.json({ error: "Team not found." }, 404);
	const newEmail = d.leadEmail?.trim().toLowerCase();
	if (newEmail && newEmail !== current.lead_email.toLowerCase()) {
		const clash = await c.env.DB.prepare("SELECT code FROM teams WHERE lead_email = ? AND id != ?").bind(newEmail, id).first<{ code: string }>();
		if (clash) return c.json({ error: `That email is already the lead of team ${clash.code}.` }, 409);
	}
	if (d.repo !== undefined) await c.env.DB.prepare("UPDATE teams SET repo = ? WHERE id = ?").bind(d.repo, id).run();
	if (d.name) await c.env.DB.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(d.name, id).run();
	if (newEmail && newEmail !== current.lead_email.toLowerCase()) {
		// A new lead: the previous lead is signed out and their GitHub account stays on the team as a member,
		// so the new lead connects their own GitHub before submitting.
		await c.env.DB.batch([
			c.env.DB.prepare("UPDATE teams SET lead_email = ? WHERE id = ?").bind(newEmail, id),
			c.env.DB.prepare("DELETE FROM sessions WHERE team_id = ? AND kind = 'lead'").bind(id),
			c.env.DB.prepare("UPDATE github_members SET role = 'member' WHERE team_id = ? AND role = 'lead'").bind(id),
			c.env.DB.prepare("DELETE FROM otp_codes WHERE email = ?").bind(current.lead_email.toLowerCase()),
		]);
	}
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
	if (!(await c.env.DB.prepare("SELECT 1 FROM teams WHERE id = ?").bind(o.teamId).first())) return c.json({ error: "Team not found." }, 404);
	await c.env.DB.prepare("INSERT INTO overrides (team_id, part, value, reason) VALUES (?,?,?,?)").bind(o.teamId, o.part, o.value, o.reason).run();
	await audit(c.env, "admin", "score.override", o);
	return c.json({ ok: true });
});

/** Admin can reopen a judge's submitted PR evaluation or document review so the judge can edit it. */
admin.post("/marks/reopen", async (c) => {
	const parsed = z.object({ judgeId: z.string(), teamId: z.string(), task: z.enum(["pr", "doc"]) }).safeParse(await body(c));
	if (!parsed.success) return c.json({ error: "Invalid request." }, 400);
	const { judgeId, teamId, task } = parsed.data;
	const table = task === "pr" ? "pr_marks" : "doc_marks";
	const [, , reopened] = await c.env.DB.batch([
		c.env.DB.prepare(`INSERT OR IGNORE INTO review_locks (team_id, task, judge_id, locked_at)
			SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM judges WHERE id = ?3 AND revoked = 0)
			  AND EXISTS (SELECT 1 FROM ${table} WHERE team_id = ?1 AND judge_id = ?3)
			  AND NOT EXISTS (SELECT 1 FROM team_review_owners WHERE team_id = ?1 AND judge_id != ?3)`)
			.bind(teamId, task, judgeId, Date.now()),
		c.env.DB.prepare(`INSERT OR IGNORE INTO team_review_owners (team_id, judge_id, claimed_at)
			SELECT team_id, judge_id, locked_at FROM review_locks WHERE team_id = ? AND judge_id = ? AND task = ?`)
			.bind(teamId, judgeId, task),
		c.env.DB.prepare(`UPDATE ${table} SET submitted = 0 WHERE team_id = ?1 AND judge_id = ?2
			AND EXISTS (SELECT 1 FROM review_locks l JOIN team_review_owners o USING (team_id, judge_id)
			  WHERE l.team_id = ?1 AND l.judge_id = ?2 AND l.task = ?3)`).bind(teamId, judgeId, task),
	]);
	if (!reopened?.meta.changes) return c.json({ error: "This review cannot be reopened. Check team ownership and the judge's active reviews." }, 409);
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
	const judgeId = c.req.param("id");
	await c.env.DB.batch([
		c.env.DB.prepare("UPDATE judges SET revoked = 1 WHERE id = ?").bind(judgeId),
		c.env.DB.prepare("DELETE FROM sessions WHERE judge_id = ?").bind(judgeId),
		c.env.DB.prepare("DELETE FROM review_locks WHERE judge_id = ?").bind(judgeId),
		c.env.DB.prepare("DELETE FROM team_review_owners WHERE judge_id = ?").bind(judgeId),
	]);
	await audit(c.env, "admin", "judge.revoke", { id: c.req.param("id") });
	return c.json({ ok: true });
});

/** Release both tasks together while the owner has only drafts. */
admin.post("/locks/:teamId/release", async (c) => {
	const teamId = c.req.param("teamId");
	const [released] = await c.env.DB.batch<{ judge_id: string }>([
		c.env.DB.prepare(`DELETE FROM team_review_owners WHERE team_id = ?1
			AND NOT EXISTS (SELECT 1 FROM pr_marks p WHERE p.team_id = ?1 AND p.judge_id = team_review_owners.judge_id AND p.submitted = 1)
			AND NOT EXISTS (SELECT 1 FROM doc_marks d WHERE d.team_id = ?1 AND d.judge_id = team_review_owners.judge_id AND d.submitted = 1)
			RETURNING judge_id`).bind(teamId),
		c.env.DB.prepare(`DELETE FROM review_locks WHERE team_id = ?1
			AND NOT EXISTS (SELECT 1 FROM team_review_owners WHERE team_id = ?1)`).bind(teamId),
	]);
	const owner = released?.results[0];
	if (!owner) return c.json({ error: "Only an assigned team without submitted marks can be released." }, 409);
	await audit(c.env, "admin", "lock.release", { teamId, judgeId: owner.judge_id });
	return c.json({ ok: true });
});

admin.get("/github", async (c) => c.json(await appHealth(c.env, repos(c.env))));

admin.get("/documents/:id", async (c) => {
	const doc = await c.env.DB.prepare("SELECT r2_key, filename, content_type FROM documents WHERE id = ?").bind(c.req.param("id")).first<{ r2_key: string; filename: string; content_type: string }>();
	const obj = doc && (await c.env.DOCS.get(doc.r2_key));
	if (!doc || !obj) return c.json({ error: "NOT_FOUND" }, 404);
	return new Response(obj.body, { headers: { "content-type": doc.content_type, "content-disposition": `attachment; filename="${doc.filename}"`, "cache-control": "private, no-store" } });
});

/** CSV cell: quoted, and formula-like values neutralised so Excel/Sheets can't execute them. */
const csvCell = (v: unknown) => {
	let t = String(v ?? "");
	if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
	return `"${t.replace(/"/g, '""')}"`;
};
const csvResponse = (rows: unknown[][], filename: string) =>
	new Response("\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n"), {
		headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" },
	});
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");

/** Scores: ranked by total, then automated. Includes each PR-rubric criterion averaged over judges. */
admin.get("/export.csv", async (c) => {
	const scores = await computeScores(c.env);
	const [teams, rubric] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT id, code, name, repo FROM teams ORDER BY length(code), code"),
		c.env.DB.prepare(
			`SELECT m.team_id, AVG(m.new_features) nf, AVG(m.relevance) rel, AVG(m.ui_ux) ux, AVG(m.security) sec, AVG(m.presentation) pres
			 FROM pr_marks m JOIN judges j ON j.id = m.judge_id AND j.revoked = 0 WHERE m.submitted = 1 GROUP BY m.team_id`,
		),
	]);
	const r1 = (v: number | null | undefined) => (v === null || v === undefined ? "" : Math.round(v * 10) / 10);
	const crit = new Map((rubric!.results as Record<string, number>[]).map((r) => [String(r.team_id), r]));
	const list = (teams!.results as { id: string; code: string; name: string; repo: string | null }[]).map((t) => ({ t, s: scores.get(t.id)! }));
	const key = (x: (typeof list)[number]) => [x.s.total ?? -1, x.s.automated ?? -1];
	list.sort((a, b) => key(b)[0]! - key(a)[0]! || key(b)[1]! - key(a)[1]! || a.t.code.localeCompare(b.t.code, undefined, { numeric: true }));
	const rows: unknown[][] = [[
		"rank", "team_code", "team_name", "repo", "automated_40", "document_10", "judge_50", "total_100",
		"new_features_25", "relevance_scalability_5", "ui_ux_10", "security_5", "presentation_5", "pr_evaluations", "document_reviews",
	]];
	let rank = 0, prev = "";
	list.forEach((x, i) => {
		const k = key(x).join("|");
		if (x.s.total === null && x.s.automated === null) rank = 0;
		else if (k !== prev) rank = i + 1;
		prev = k;
		const r = crit.get(x.t.id);
		rows.push([rank || "", x.t.code, x.t.name, x.t.repo, x.s.automated, x.s.document, x.s.judge, x.s.total,
			r1(r?.nf), r1(r?.rel), r1(r?.ux), r1(r?.sec), r1(r?.pres), x.s.judgeCount, x.s.documentCount]);
	});
	return csvResponse(rows, `doomforge-scores-${stamp()}.csv`);
});

/** Team details: who is on each team and what they submitted. */
admin.get("/teams.csv", async (c) => {
	const rows = await c.env.DB.prepare(
		`SELECT t.code, t.name, t.repo, t.lead_name, t.lead_email, t.created_at,
		   (SELECT login FROM github_members g WHERE g.team_id = t.id AND g.role = 'lead' LIMIT 1) AS lead_github,
		   (SELECT GROUP_CONCAT(login, ' ') FROM github_members g WHERE g.team_id = t.id AND g.role = 'member') AS member_githubs,
		   (SELECT COUNT(*) FROM github_members g WHERE g.team_id = t.id) AS github_accounts,
		   f.pr_number, p.url AS pr_url, f.head_sha, f.submitted_at,
		   (SELECT filename FROM documents d WHERE d.team_id = t.id ORDER BY version DESC LIMIT 1) AS document,
		   (SELECT MAX(version) FROM documents d WHERE d.team_id = t.id) AS document_version
		 FROM teams t
		 LEFT JOIN final_submissions f ON f.team_id = t.id
		 LEFT JOIN pull_requests p ON p.repo = f.repo AND p.number = f.pr_number
		 ORDER BY length(t.code), t.code`,
	).all<Record<string, unknown>>();
	const out: unknown[][] = [[
		"team_code", "team_name", "repo", "lead_name", "lead_email", "lead_github", "member_githubs", "github_accounts_linked",
		"final_pr", "final_pr_url", "final_commit", "final_submitted_at", "document", "document_version", "registered_at",
	]];
	for (const r of rows.results) {
		out.push([r.code, r.name, r.repo, r.lead_name, r.lead_email, r.lead_github, r.member_githubs, r.github_accounts,
			r.pr_number, r.pr_url, r.head_sha, r.submitted_at, r.document, r.document_version, r.created_at]);
	}
	return csvResponse(out, `doomforge-teams-${stamp()}.csv`);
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
