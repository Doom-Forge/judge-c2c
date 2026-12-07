export interface Env {
	DB: D1Database;
	DOCS: R2Bucket;
	ASSETS: Fetcher;
	GITHUB_ORG: string;
	CHALLENGE_REPOS: string;
	PUBLIC_URL: string;
	MAIL_FROM: string;
	SMTP_HOST: string;
	SMTP_PORT: string;
	SMTP_USER?: string;
	SMTP_PASSWORD?: string;
	SUPER_ADMIN_TOKEN?: string;
	SESSION_SECRET?: string;
	GITHUB_APP_ID?: string;
	GITHUB_APP_CLIENT_ID?: string;
	GITHUB_APP_CLIENT_SECRET?: string;
	GITHUB_APP_PRIVATE_KEY?: string;
	GITHUB_WEBHOOK_SECRET?: string;
	GITHUB_INSTALLATION_ID?: string;
	/** Optional scorer endpoint (Cloudflare Container gateway). */
	SCORER?: Fetcher;
	SCORER_TOKEN?: string;
	DEV_PRINT_OTP?: string;
	/** Rate limiters (optional so local dev without them still works). */
	RL_AUTH?: RateLimit;
	RL_LOGIN?: RateLimit;
	RL_JUDGE_LOGIN?: RateLimit;
	RL_API?: RateLimit;
	RL_WRITE?: RateLimit;
	RL_HOOK?: RateLimit;
}

export type Session = {
	kind: "lead" | "member" | "judge" | "admin";
	teamId: string | null;
	judgeId: string | null;
	githubId: number | null;
};

export type AppEnv = { Bindings: Env; Variables: { session: Session } };

export const repos = (env: Env) => env.CHALLENGE_REPOS.split(",").map((r) => r.trim()).filter(Boolean);
