import { KeyRound, LogOut } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, logout, type Me } from "../lib/api";
import { Alert, Brand, Spinner } from "./ui";

/** Token sign-in for /judge and /super-admin. Participant sessions never satisfy it. */
export function TokenGate({ kind, title, children }: { kind: "judge" | "admin"; title: string; children: (signOut: () => void) => ReactNode }) {
	const [state, setState] = useState<"loading" | "out" | "in">("loading");
	const [token, setToken] = useState("");
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		api<Me>("/auth/me").then((me) => setState(me.authenticated && me.kind === kind ? "in" : "out")).catch(() => setState("out"));
	}, [kind]);

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setError(null);
		try { await api(`/auth/${kind}`, { method: "POST", json: { token } }); setToken(""); setState("in"); } catch (err) { setError(err instanceof Error ? err.message : "Sign-in failed"); }
	};
	const signOut = () => { void logout().finally(() => setState("out")); };

	if (state === "loading") return <Spinner />;
	if (state === "in") return <>{children(signOut)}</>;
	return (
		<main className="grid min-h-full place-items-center px-4">
			<form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
				<Brand small />
				<div><h1 className="text-xl font-semibold">{title}</h1><p className="mt-1 text-sm text-muted">Restricted. Sign in with the access token issued to you.</p></div>
				{error && <Alert>{error}</Alert>}
				<div><label className="label" htmlFor="token">Access token</label><input id="token" type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} className="input font-mono" required value={token} onChange={(e) => setToken(e.target.value)} /></div>
				<button className="btn-primary w-full"><KeyRound size={15} /> Sign in</button>
			</form>
		</main>
	);
}

export function PortalHeader({ title, onLogout, children }: { title: string; onLogout: () => void; children?: ReactNode }) {
	return (
		<header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-ink/90 px-4 py-3 backdrop-blur sm:px-8">
			<div className="flex items-center gap-4"><Brand small /><span className="chip bg-forge-soft text-forge">{title}</span></div>
			<div className="flex items-center gap-2">{children}<button onClick={onLogout} className="btn-ghost"><LogOut size={15} /> Log out</button></div>
		</header>
	);
}
