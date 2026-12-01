export class ApiError extends Error {
	constructor(public status: number, message: string, public details?: string[]) {
		super(message);
	}
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
	const { json, ...rest } = init;
	const res = await fetch(`/api${path}`, {
		credentials: "same-origin",
		...rest,
		headers: { accept: "application/json", ...(json !== undefined ? { "content-type": "application/json" } : {}), ...rest.headers },
		body: json !== undefined ? JSON.stringify(json) : rest.body,
	});
	const data = (await res.json().catch(() => ({}))) as { error?: string; details?: string[] };
	if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, data.details);
	return data as T;
}

export type Me =
	| { authenticated: false }
	| { authenticated: true; kind: "lead" | "member" | "judge" | "admin"; teamId: string | null; judgeId: string | null; github: { login: string } | null };

export const logout = () => api("/auth/logout", { method: "POST" });

export const fmtScore = (v: number | null | undefined, max: number) => (v === null || v === undefined ? "-" : `${Number(v).toFixed(1)} / ${max}`);
export const fmtDate = (v: string | null | undefined) => (v ? new Date(v.endsWith("Z") || v.includes("T") ? v : `${v.replace(" ", "T")}Z`).toLocaleString() : "-");
export const fmtBytes = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
