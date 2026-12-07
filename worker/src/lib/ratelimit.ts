import type { Context, MiddlewareHandler } from "hono";
import type { AppEnv, Env } from "../env";

/** Rate-limit bindings declared in wrangler.jsonc (Cloudflare Workers Rate Limiting). */
type Limiter = "RL_AUTH" | "RL_LOGIN" | "RL_JUDGE_LOGIN" | "RL_API" | "RL_WRITE" | "RL_HOOK";

export const clientIp = (c: Context<AppEnv>) => c.req.header("cf-connecting-ip") ?? "local";

const tooMany = (c: Context<AppEnv>) => {
	c.header("retry-after", "60");
	return c.json({ error: "Too many requests. Wait a minute and try again." }, 429);
};

/** Returns false when the key is over its limit. Missing bindings (local dev) never block. */
export async function allow(env: Env, limiter: Limiter, key: string): Promise<boolean> {
	const binding = env[limiter];
	if (!binding) return true;
	try {
		return (await binding.limit({ key })).success;
	} catch (e) {
		console.error("rate limiter failed", limiter, String(e));
		return true;
	}
}

/** Middleware: limit by `${scope}:${ip}` (or a custom key). */
export function rateLimit(limiter: Limiter, scope: string, key?: (c: Context<AppEnv>) => string): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		if (!(await allow(c.env, limiter, `${scope}:${key ? key(c) : clientIp(c)}`))) return tooMany(c);
		await next();
	};
}

export { tooMany };
