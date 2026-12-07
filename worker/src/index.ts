import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./env";
import { allow, clientIp, rateLimit, tooMany } from "./lib/ratelimit";
import { getCookie } from "hono/cookie";
import { sha256 } from "./lib/crypto";
import { sweepEvaluations } from "./lib/evaluations";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { judge } from "./routes/judge";
import { team } from "./routes/team";
import { internal, webhooks } from "./routes/webhooks";

const app = new Hono<AppEnv>();

app.use("*", secureHeaders());

// CSRF guard: state-changing API calls must come from our own origin.
app.use("/api/*", async (c, next) => {
	if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !c.req.path.startsWith("/api/internal/")) {
		const origin = c.req.header("origin");
		let sameSite = true;
		try { sameSite = !origin || new URL(origin).host === new URL(c.req.url).host; } catch { sameSite = false; } // e.g. "Origin: null"
		if (!sameSite) return c.json({ error: "BAD_ORIGIN" }, 403);
	}
	await next();
});

// Rate limits per client IP: all API calls, plus a tighter budget for anything that changes data.
// The scorer callback (/api/internal) is authenticated with its own token and never limited.
app.use("/api/*", async (c, next) => {
	if (c.req.path.startsWith("/api/internal/")) return next();
	// Sign-in routes have their own limits (routes/auth.ts). Before sign-in everyone on a campus Wi-Fi
	// shares one address, so they must not also share this general budget.
	if (c.req.path.startsWith("/api/auth/")) return next();
	// Signed-in users are limited per session, not per IP: whole teams sit behind one
	// college Wi-Fi address and must never block each other at the deadline.
	const sess = getCookie(c, "df_session");
	const who = sess && /^[a-f0-9]{64}$/.test(sess) ? `s:${(await sha256(sess)).slice(0, 32)}` : `ip:${clientIp(c)}`;
	if (!(await allow(c.env, "RL_API", `api:${who}`))) return tooMany(c);
	if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !(await allow(c.env, "RL_WRITE", `write:${who}`))) return tooMany(c);
	await next();
});
app.use("/webhooks/*", rateLimit("RL_HOOK", "hook"));

app.route("/api/auth", auth);
app.route("/api/team", team);
app.route("/api/judge", judge);
app.route("/api/admin", admin);
app.route("/api/internal", internal);
app.route("/webhooks", webhooks);
app.get("/api/health", (c) => c.json({ ok: true }));
app.all("/api/*", (c) => c.json({ error: "NOT_FOUND" }, 404));

app.onError((err, c) => {
	console.error("unhandled", err.stack ?? String(err));
	return c.json({ error: "Something went wrong. Please try again." }, 500);
});

export default {
	fetch: app.fetch,
	// Every minute: re-send any evaluation whose hand-off or result went missing.
	async scheduled(_event: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
		ctx.waitUntil(sweepEvaluations(env));
	},
};
