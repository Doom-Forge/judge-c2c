import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { AppEnv } from "../env";
import { randomDigits, randomToken, sha256, timingSafeEqual, verifyPassword } from "../lib/crypto";
import { oauthAuthorizeUrl, oauthUser } from "../lib/github";
import { sendMail } from "../lib/mail";
import { createSession, destroySession, readSession, setSessionGithub } from "../lib/session";

const OTP_TTL_MS = 10 * 60_000;
const OTP_RESEND_MS = 60_000;
const OTP_MAX_ATTEMPTS = 5;

const email = z.string().trim().toLowerCase().email().max(254);

export const auth = new Hono<AppEnv>();

auth.post("/otp/request", async (c) => {
	const parsed = z.object({ email }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Enter a valid email address." }, 400);
	const team = await c.env.DB.prepare("SELECT id, name, lead_name FROM teams WHERE lead_email = ?").bind(parsed.data.email).first<{ id: string; name: string; lead_name: string }>();
	// Same response whether or not the email is on the list, so the list can't be probed.
	const generic = { ok: true, message: "If this email belongs to a registered team lead, a sign-in code is on its way." };
	if (!team) return c.json(generic);
	const existing = await c.env.DB.prepare("SELECT last_sent_at FROM otp_codes WHERE email = ?").bind(parsed.data.email).first<{ last_sent_at: number }>();
	if (existing && Date.now() - existing.last_sent_at < OTP_RESEND_MS) return c.json({ error: "Please wait a minute before requesting another code." }, 429);
	const code = randomDigits(6);
	await c.env.DB.prepare("INSERT OR REPLACE INTO otp_codes (email, code_hash, expires_at, attempts, last_sent_at) VALUES (?,?,?,0,?)")
		.bind(parsed.data.email, await sha256(`${parsed.data.email}:${code}`), Date.now() + OTP_TTL_MS, Date.now())
		.run();
	const body = `Hi ${team.lead_name},\n\nYour DOOMFORGE sign-in code for team ${team.name} is:\n\n    ${code}\n\nIt expires in 10 minutes. If you did not request it, ignore this email.\n\n— DOOMFORGE, 180 Degrees Consulting VIT Chennai`;
	if (c.env.DEV_PRINT_OTP === "true") console.log(`[dev] OTP for ${parsed.data.email}: ${code}`);
	else {
		try {
			await sendMail(c.env, parsed.data.email, `Your DOOMFORGE sign-in code: ${code}`, body);
		} catch (error) {
			console.error("otp mail failed", String(error));
			return c.json({ error: "We couldn't send the email right now. Try again in a minute." }, 502);
		}
	}
	return c.json(generic);
});

auth.post("/otp/verify", async (c) => {
	const parsed = z.object({ email, code: z.string().trim().regex(/^\d{6}$/) }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Enter the 6-digit code." }, 400);
	const row = await c.env.DB.prepare("SELECT code_hash, expires_at, attempts FROM otp_codes WHERE email = ?").bind(parsed.data.email).first<{ code_hash: string; expires_at: number; attempts: number }>();
	if (!row || row.expires_at < Date.now() || row.attempts >= OTP_MAX_ATTEMPTS) return c.json({ error: "This code has expired. Request a new one." }, 400);
	if (!timingSafeEqual(row.code_hash, await sha256(`${parsed.data.email}:${parsed.data.code}`))) {
		await c.env.DB.prepare("UPDATE otp_codes SET attempts = attempts + 1 WHERE email = ?").bind(parsed.data.email).run();
		return c.json({ error: "That code is not correct." }, 400);
	}
	await c.env.DB.prepare("DELETE FROM otp_codes WHERE email = ?").bind(parsed.data.email).run();
	const team = await c.env.DB.prepare("SELECT id FROM teams WHERE lead_email = ?").bind(parsed.data.email).first<{ id: string }>();
	if (!team) return c.json({ error: "Team not found." }, 404);
	// A lead who linked GitHub before stays linked across sign-ins.
	const lead = await c.env.DB.prepare("SELECT github_id FROM github_members WHERE team_id = ? AND role = 'lead'").bind(team.id).first<{ github_id: number }>();
	await createSession(c, { kind: "lead", teamId: team.id, judgeId: null, githubId: lead?.github_id ?? null });
	return c.json({ ok: true });
});

/** Team members sign in with the lead's email and the password the lead set. */
auth.post("/password", async (c) => {
	const parsed = z.object({ email, password: z.string().min(1).max(200) }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Enter the team lead's email and your team password." }, 400);
	const team = await c.env.DB.prepare("SELECT id, member_password_hash FROM teams WHERE lead_email = ?").bind(parsed.data.email).first<{ id: string; member_password_hash: string | null }>();
	if (!team?.member_password_hash || !(await verifyPassword(parsed.data.password, team.member_password_hash))) {
		return c.json({ error: "Email or team password is not correct." }, 401);
	}
	await createSession(c, { kind: "member", teamId: team.id, judgeId: null });
	return c.json({ ok: true });
});

auth.post("/judge", async (c) => {
	const token = String(((await c.req.json().catch(() => ({}))) as { token?: unknown }).token ?? "").trim();
	if (!token) return c.json({ error: "Enter your judge access token." }, 400);
	const judge = await c.env.DB.prepare("SELECT id FROM judges WHERE token_hash = ? AND revoked = 0").bind(await sha256(token)).first<{ id: string }>();
	if (!judge) return c.json({ error: "Invalid or revoked judge token." }, 401);
	await createSession(c, { kind: "judge", teamId: null, judgeId: judge.id });
	return c.json({ ok: true });
});

auth.post("/admin", async (c) => {
	const token = String(((await c.req.json().catch(() => ({}))) as { token?: unknown }).token ?? "").trim();
	const expected = c.env.SUPER_ADMIN_TOKEN;
	if (!expected || expected.length < 16 || !timingSafeEqual(await sha256(token), await sha256(expected))) return c.json({ error: "Invalid super-admin token." }, 401);
	await createSession(c, { kind: "admin", teamId: null, judgeId: null });
	return c.json({ ok: true });
});

auth.post("/logout", async (c) => {
	await destroySession(c);
	return c.json({ ok: true });
});

auth.get("/me", async (c) => {
	const current = await readSession(c);
	if (!current) return c.json({ authenticated: false });
	const s = current.session;
	let github: { login: string } | null = null;
	if (s.githubId) github = await c.env.DB.prepare("SELECT login FROM github_members WHERE github_id = ?").bind(s.githubId).first<{ login: string }>();
	return c.json({ authenticated: true, kind: s.kind, teamId: s.teamId, judgeId: s.judgeId, github });
});

/** GitHub App user authorization — links the signed-in lead/member's GitHub account to their team. */
auth.get("/github/start", async (c) => {
	const current = await readSession(c);
	if (!current || !["lead", "member"].includes(current.session.kind)) return c.redirect("/login");
	if (!c.env.GITHUB_APP_CLIENT_ID) return c.redirect("/dashboard?github=unconfigured");
	const state = randomToken(16);
	setCookie(c, "df_oauth_state", state, { httpOnly: true, sameSite: "Lax", path: "/api/auth/github", maxAge: 600, secure: c.env.PUBLIC_URL.startsWith("https://") });
	return c.redirect(oauthAuthorizeUrl(c.env, state));
});

auth.get("/github/callback", async (c) => {
	const current = await readSession(c);
	const state = getCookie(c, "df_oauth_state");
	deleteCookie(c, "df_oauth_state", { path: "/api/auth/github" });
	if (!current || !current.session.teamId || !state || state !== c.req.query("state") || !c.req.query("code")) return c.redirect("/dashboard?github=failed");
	try {
		const user = await oauthUser(c.env, c.req.query("code")!);
		const linked = await c.env.DB.prepare("SELECT team_id FROM github_members WHERE github_id = ?").bind(user.id).first<{ team_id: string }>();
		if (linked && linked.team_id !== current.session.teamId) return c.redirect("/dashboard?github=other-team");
		await c.env.DB.prepare(
			"INSERT INTO github_members (github_id, login, team_id, role) VALUES (?,?,?,?) ON CONFLICT(github_id) DO UPDATE SET login = excluded.login",
		)
			.bind(user.id, user.login, current.session.teamId, current.session.kind === "lead" ? "lead" : "member")
			.run();
		// Attribute PRs this account already opened before linking.
		await c.env.DB.prepare("UPDATE pull_requests SET team_id = ? WHERE author_id = ? AND team_id IS NULL").bind(current.session.teamId, user.id).run();
		await setSessionGithub(c.env, current.idHash, user.id);
		return c.redirect("/dashboard?github=linked");
	} catch (error) {
		console.error("github oauth failed", String(error));
		return c.redirect("/dashboard?github=failed");
	}
});
