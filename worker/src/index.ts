import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./env";
import { allow, clientIp, rateLimit, tooMany } from "./lib/ratelimit";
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
		if (origin && new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: "BAD_ORIGIN" }, 403);
	}
	await next();
});

// Rate limits per client IP: all API calls, plus a tighter budget for anything that changes data.
// The scorer callback (/api/internal) is authenticated with its own token and never limited.
app.use("/api/*", async (c, next) => {
	if (c.req.path.startsWith("/api/internal/")) return next();
	const ip = clientIp(c);
	if (!(await allow(c.env, "RL_API", `api:${ip}`))) return tooMany(c);
	if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !(await allow(c.env, "RL_WRITE", `write:${ip}`))) return tooMany(c);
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

export default app;
