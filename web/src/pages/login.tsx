import { ArrowRight, KeyRound, Mail, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Brand } from "../components/ui";
import { api } from "../lib/api";

type Mode = "lead" | "member";

export function LoginPage() {
	const navigate = useNavigate();
	const [mode, setMode] = useState<Mode>("lead");
	const [email, setEmail] = useState("");
	const [code, setCode] = useState("");
	const [password, setPassword] = useState("");
	const [codeSent, setCodeSent] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [info, setInfo] = useState<string | null>(null);

	const run = async (fn: () => Promise<void>) => {
		setBusy(true);
		setError(null);
		try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); }
	};

	const requestCode = (e?: FormEvent) => {
		e?.preventDefault();
		void run(async () => {
			const res = await api<{ message: string }>("/auth/otp/request", { method: "POST", json: { email } });
			setCodeSent(true);
			setInfo(res.message);
		});
	};
	const verifyCode = (e: FormEvent) => {
		e.preventDefault();
		void run(async () => {
			await api("/auth/otp/verify", { method: "POST", json: { email, code } });
			navigate("/dashboard");
		});
	};
	const memberLogin = (e: FormEvent) => {
		e.preventDefault();
		void run(async () => {
			await api("/auth/password", { method: "POST", json: { email, password } });
			navigate("/dashboard");
		});
	};

	const switchMode = (m: Mode) => { setMode(m); setError(null); setInfo(null); setCodeSent(false); setCode(""); setPassword(""); };

	return (
		<main className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
			<aside className="relative hidden overflow-hidden border-r border-line bg-panel p-12 lg:flex lg:flex-col lg:justify-between">
				<div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-forge/20 blur-3xl" />
				<Brand />
				<div className="relative max-w-md">
					<h1 className="text-4xl font-bold leading-tight tracking-tight">Round 2 — build it, ship the PR, get judged.</h1>
					<ul className="mt-8 space-y-4 text-sm text-muted">
						<li className="flex gap-3"><span className="font-mono text-forge">40</span> automated tests on your final PR, run in an isolated container</li>
						<li className="flex gap-3"><span className="font-mono text-forge">10</span> for your analysis document</li>
						<li className="flex gap-3"><span className="font-mono text-forge">50</span> from the judges</li>
					</ul>
				</div>
				<p className="relative text-xs text-muted">180 Degrees Consulting · VIT Chennai</p>
			</aside>

			<div className="flex items-center justify-center px-4 py-12 sm:px-8">
				<div className="w-full max-w-sm">
					<div className="mb-8 lg:hidden"><Brand /></div>
					<h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
					<p className="mt-1 text-sm text-muted">Use the email your team lead registered on Unstop.</p>

					<div className="mt-6 grid grid-cols-2 gap-1 rounded-lg border border-line bg-panel p-1" role="tablist">
						{([["lead", "Team lead", Mail], ["member", "Team member", Users]] as const).map(([m, label, Icon]) => (
							<button key={m} role="tab" aria-selected={mode === m} onClick={() => switchMode(m)}
								className={`flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition ${mode === m ? "bg-raised text-text shadow" : "text-muted hover:text-text"}`}>
								<Icon size={15} /> {label}
							</button>
						))}
					</div>

					<div className="mt-6 space-y-4">
						{error && <Alert>{error}</Alert>}
						{info && !error && <Alert tone="info">{info}</Alert>}

						{mode === "lead" && !codeSent && (
							<form onSubmit={requestCode} className="space-y-4">
								<div>
									<label className="label" htmlFor="email">Team lead email</label>
									<input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" />
								</div>
								<button className="btn-primary w-full" disabled={busy}>Email me a code <ArrowRight size={16} /></button>
							</form>
						)}

						{mode === "lead" && codeSent && (
							<form onSubmit={verifyCode} className="space-y-4">
								<div>
									<label className="label" htmlFor="code">6-digit code sent to {email}</label>
									<input id="code" className="input text-center font-mono text-lg tracking-[0.5em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
								</div>
								<button className="btn-primary w-full" disabled={busy || code.length !== 6}>Sign in <ArrowRight size={16} /></button>
								<div className="flex justify-between text-xs">
									<button type="button" className="text-muted hover:text-text" onClick={() => switchMode("lead")}>Use a different email</button>
									<button type="button" className="text-forge hover:underline" onClick={() => requestCode()} disabled={busy}>Resend code</button>
								</div>
							</form>
						)}

						{mode === "member" && (
							<form onSubmit={memberLogin} className="space-y-4">
								<div>
									<label className="label" htmlFor="m-email">Team lead's email</label>
									<input id="m-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="lead@gmail.com" />
								</div>
								<div>
									<label className="label" htmlFor="m-pass">Team password</label>
									<input id="m-pass" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
									<p className="mt-1.5 text-xs text-muted">Your team lead sets this from their dashboard.</p>
								</div>
								<button className="btn-primary w-full" disabled={busy}><KeyRound size={16} /> Sign in</button>
							</form>
						)}

						<p className="pt-2 text-xs leading-relaxed text-muted">
							After signing in, everyone connects their GitHub account through the DoomBot app so your team's work in the challenge repositories is tracked.
						</p>
					</div>
				</div>
			</div>
		</main>
	);
}
