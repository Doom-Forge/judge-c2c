import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, Env, Session } from "../env";
import { randomToken, sha256 } from "./crypto";

const COOKIE = "df_session";
const TTL_SECONDS = 60 * 60 * 24 * 7;

export async function createSession(
	c: Context<AppEnv>,
	session: Omit<Session, "githubId"> & { githubId?: number | null },
): Promise<void> {
	const token = randomToken();
	const now = Date.now();
	await c.env.DB.prepare(
		"INSERT INTO sessions (id_hash, kind, team_id, judge_id, github_id, expires_at, created_at) VALUES (?,?,?,?,?,?,?)",
	)
		.bind(await sha256(token), session.kind, session.teamId, session.judgeId, session.githubId ?? null, now + TTL_SECONDS * 1000, now)
		.run();
	setCookie(c, COOKIE, token, {
		httpOnly: true,
		secure: c.env.PUBLIC_URL.startsWith("https://"),
		sameSite: "Lax",
		path: "/",
		maxAge: TTL_SECONDS,
	});
}

export async function readSession(c: Context<AppEnv>): Promise<{ session: Session; idHash: string } | null> {
	const token = getCookie(c, COOKIE);
	if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
	const idHash = await sha256(token);
	const row = await c.env.DB.prepare(
		"SELECT s.kind, s.team_id, s.judge_id, s.github_id, s.expires_at, j.revoked FROM sessions s LEFT JOIN judges j ON j.id = s.judge_id WHERE s.id_hash = ?",
	)
		.bind(idHash)
		.first<{ kind: Session["kind"]; team_id: string | null; judge_id: string | null; github_id: number | null; expires_at: number; revoked: number | null }>();
	if (!row || row.expires_at < Date.now() || row.revoked) return null;
	return { idHash, session: { kind: row.kind, teamId: row.team_id, judgeId: row.judge_id, githubId: row.github_id } };
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
	const current = await readSession(c);
	if (current) await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(current.idHash).run();
	deleteCookie(c, COOKIE, { path: "/" });
}

export async function setSessionGithub(env: Env, idHash: string, githubId: number) {
	await env.DB.prepare("UPDATE sessions SET github_id = ? WHERE id_hash = ?").bind(githubId, idHash).run();
}

/** Require one of the given session kinds. Participants can never pass a judge/admin guard. */
export function requireKind(...kinds: Session["kind"][]): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		const current = await readSession(c);
		if (!current || !kinds.includes(current.session.kind)) return c.json({ error: "UNAUTHORIZED" }, 401);
		c.set("session", current.session);
		await next();
	};
}

export const sessionIdHash = async (c: Context<AppEnv>) => (await readSession(c))?.idHash ?? null;
