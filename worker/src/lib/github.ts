import type { Env } from "../env";
import { hmacSha256Hex, timingSafeEqual } from "./crypto";

const API = "https://api.github.com";
const UA = "doomforge-arena";

const b64url = (data: ArrayBuffer | string) => {
	const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function appJwt(env: Env): Promise<string> {
	if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) throw new Error("GitHub App credentials are not configured");
	const pem = env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n");
	if (!pem.includes("BEGIN PRIVATE KEY")) throw new Error("GITHUB_APP_PRIVATE_KEY must be PKCS#8 (convert with: openssl pkcs8 -topk8 -nocrypt)");
	const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (ch) => ch.charCodeAt(0));
	const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
	const now = Math.floor(Date.now() / 1000);
	const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: env.GITHUB_APP_ID }))}`;
	const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
	return `${unsigned}.${b64url(sig)}`;
}

let cachedToken: { token: string; expires: number } | null = null;

export async function installationToken(env: Env): Promise<string> {
	if (cachedToken && cachedToken.expires - 60_000 > Date.now()) return cachedToken.token;
	if (!env.GITHUB_INSTALLATION_ID) throw new Error("GITHUB_INSTALLATION_ID is not configured");
	const res = await fetch(`${API}/app/installations/${env.GITHUB_INSTALLATION_ID}/access_tokens`, {
		method: "POST",
		headers: { authorization: `Bearer ${await appJwt(env)}`, accept: "application/vnd.github+json", "user-agent": UA },
	});
	if (!res.ok) throw new Error(`GitHub installation token failed (${res.status})`);
	const body = (await res.json()) as { token: string; expires_at: string };
	cachedToken = { token: body.token, expires: Date.parse(body.expires_at) };
	return body.token;
}

export async function gh<T>(env: Env, path: string, init: RequestInit = {}): Promise<T> {
	const res = await fetch(`${API}${path}`, {
		...init,
		headers: {
			authorization: `Bearer ${await installationToken(env)}`,
			accept: "application/vnd.github+json",
			"user-agent": UA,
			...(init.body ? { "content-type": "application/json" } : {}),
		},
	});
	if (!res.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path} failed (${res.status})`);
	return (await res.json()) as T;
}

/** Health check used by the super-admin console: is the App installed, and on exactly the 4 repos? */
export async function appHealth(env: Env, expected: string[]) {
	const out = { configured: false, installed: false, repositories: [] as string[], missing: [] as string[], extra: [] as string[], error: null as string | null };
	try {
		await installationToken(env);
		out.configured = true;
		out.installed = true;
		const data = await gh<{ repositories: { name: string; owner: { login: string } }[] }>(env, "/installation/repositories?per_page=100");
		out.repositories = data.repositories.map((r) => r.name);
		out.missing = expected.filter((r) => !out.repositories.includes(r));
		out.extra = out.repositories.filter((r) => !expected.includes(r));
	} catch (error) {
		out.error = error instanceof Error ? error.message : String(error);
	}
	return out;
}

export async function verifyWebhook(env: Env, body: string, signature: string | null): Promise<boolean> {
	if (!env.GITHUB_WEBHOOK_SECRET || !signature?.startsWith("sha256=")) return false;
	return timingSafeEqual(`sha256=${await hmacSha256Hex(env.GITHUB_WEBHOOK_SECRET, body)}`, signature);
}

export function oauthAuthorizeUrl(env: Env, state: string): string {
	const url = new URL("https://github.com/login/oauth/authorize");
	url.searchParams.set("client_id", env.GITHUB_APP_CLIENT_ID ?? "");
	url.searchParams.set("redirect_uri", `${env.PUBLIC_URL}/api/auth/github/callback`);
	url.searchParams.set("state", state);
	return url.toString();
}

export async function oauthUser(env: Env, code: string): Promise<{ id: number; login: string }> {
	const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
		method: "POST",
		headers: { accept: "application/json", "content-type": "application/json", "user-agent": UA },
		body: JSON.stringify({ client_id: env.GITHUB_APP_CLIENT_ID, client_secret: env.GITHUB_APP_CLIENT_SECRET, code }),
	});
	const token = (await tokenRes.json()) as { access_token?: string };
	if (!token.access_token) throw new Error("GitHub sign-in was not completed");
	const userRes = await fetch(`${API}/user`, { headers: { authorization: `Bearer ${token.access_token}`, "user-agent": UA, accept: "application/vnd.github+json" } });
	if (!userRes.ok) throw new Error("Could not read GitHub user");
	const user = (await userRes.json()) as { id: number; login: string };
	return { id: user.id, login: user.login };
}

export async function commentOnce(env: Env, repo: string, number: number, marker: string, body: string) {
	const comments = await gh<{ id: number; body: string }[]>(env, `/repos/${env.GITHUB_ORG}/${repo}/issues/${number}/comments?per_page=100`);
	const existing = comments.find((c) => c.body.includes(marker));
	const full = `${body}\n\n${marker}`;
	if (existing) {
		if (existing.body !== full) await gh(env, `/repos/${env.GITHUB_ORG}/${repo}/issues/comments/${existing.id}`, { method: "PATCH", body: JSON.stringify({ body: full }) });
	} else {
		await gh(env, `/repos/${env.GITHUB_ORG}/${repo}/issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body: full }) });
	}
}
