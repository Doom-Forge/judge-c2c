import type { Env } from "../env";

export type TeamScore = {
	teamId: string;
	automated: number | null;        // /40
	automatedOverridden: boolean;
	document: number | null;         // /10
	documentOverridden: boolean;
	judge: number | null;            // /50
	judgeOverridden: boolean;
	judgeCount: number;              // submitted PR evaluations
	documentCount: number;           // submitted document reviews
	total: number | null;            // /100, only when all three parts exist
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Computes scores for all teams, or one team when teamId is given. */
export async function computeScores(env: Env, teamId?: string): Promise<Map<string, TeamScore>> {
	const where = teamId ? "WHERE t.id = ?" : "";
	const bind = teamId ? [teamId] : [];
	const [teams, evals, prMarks, docMarks, overrides] = await env.DB.batch([
		env.DB.prepare(`SELECT t.id FROM teams t ${where}`).bind(...bind),
		env.DB.prepare(
			`SELECT e.team_id, e.score FROM evaluations e JOIN final_submissions f ON f.team_id = e.team_id AND f.head_sha = e.head_sha
			 WHERE e.status = 'scored' AND e.attempt = (SELECT MAX(attempt) FROM evaluations x WHERE x.team_id = e.team_id AND x.status IN ('scored','error'))
			 ${teamId ? "AND e.team_id = ?" : ""}`,
		).bind(...bind),
		// Judge /50 = average over judges of the 5-part PR rubric total.
		env.DB.prepare(
			`SELECT m.team_id, AVG(m.new_features + m.relevance + m.ui_ux + m.security + m.presentation) AS judge, COUNT(*) AS n
			 FROM pr_marks m JOIN judges j ON j.id = m.judge_id AND j.revoked = 0
			 WHERE m.submitted = 1 ${teamId ? "AND m.team_id = ?" : ""} GROUP BY m.team_id`,
		).bind(...bind),
		// Document /10 = average of the separate document reviews.
		env.DB.prepare(
			`SELECT m.team_id, AVG(m.score) AS doc, COUNT(*) AS n
			 FROM doc_marks m JOIN judges j ON j.id = m.judge_id AND j.revoked = 0
			 WHERE m.submitted = 1 ${teamId ? "AND m.team_id = ?" : ""} GROUP BY m.team_id`,
		).bind(...bind),
		env.DB.prepare(
			`SELECT o.team_id, o.part, o.value FROM overrides o
			 WHERE o.id = (SELECT MAX(id) FROM overrides x WHERE x.team_id = o.team_id AND x.part = o.part) ${teamId ? "AND o.team_id = ?" : ""}`,
		).bind(...bind),
	]);
	const out = new Map<string, TeamScore>();
	for (const { id } of teams!.results as { id: string }[]) {
		out.set(id, { teamId: id, automated: null, automatedOverridden: false, document: null, documentOverridden: false, judge: null, judgeOverridden: false, judgeCount: 0, documentCount: 0, total: null });
	}
	for (const e of evals!.results as { team_id: string; score: number }[]) {
		const s = out.get(e.team_id);
		if (s) s.automated = round1(e.score);
	}
	for (const m of prMarks!.results as { team_id: string; judge: number | null; n: number }[]) {
		const s = out.get(m.team_id);
		if (!s) continue;
		s.judgeCount = m.n;
		s.judge = m.judge === null ? null : round1(m.judge);
	}
	for (const m of docMarks!.results as { team_id: string; doc: number | null; n: number }[]) {
		const s = out.get(m.team_id);
		if (!s) continue;
		s.documentCount = m.n;
		s.document = m.doc === null ? null : round1(m.doc);
	}
	for (const o of overrides!.results as { team_id: string; part: "automated" | "document" | "judge"; value: number }[]) {
		const s = out.get(o.team_id);
		if (!s) continue;
		s[o.part] = o.value;
		s[`${o.part}Overridden`] = true;
	}
	for (const s of out.values()) {
		s.total = s.automated !== null && s.document !== null && s.judge !== null ? round1(s.automated + s.document + s.judge) : null;
	}
	return out;
}

export async function setting(env: Env, key: string): Promise<string | null> {
	return (await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>())?.value ?? null;
}

export async function audit(env: Env, actor: string, action: string, detail: unknown) {
	await env.DB.prepare("INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)").bind(actor, action, JSON.stringify(detail)).run();
}
