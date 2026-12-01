import { ArrowRight, Link2, Mail, Users } from "lucide-react";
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
	const switchMode = (m: Mode) => { setMode(m); setError(null); setInfo(null); setCodeSent(false); setCode(""); };

	return (
		<main className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
			<aside className="relative hidden overflow-hidden border-r border-line bg-ink p-12 lg:flex lg:flex-col lg:justify-between">
				<div className="pointer-events-none absolute inset-0 bg-[radial-gradient(700px_420px_at_30%_35%,#1ee68a26,transparent_65%)]" />
				<div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_0%,#05080799_70%,#050807_100%)]" />
				<div className="pointer-events-none absolute -right-24 top-1/2 h-[520px] w-[520px] -translate-y-1/2 rotate-12 border border-forge/10" />
				<div className="pointer-events-none absolute -right-10 top-1/2 h-[380px] w-[380px] -translate-y-1/2 -rotate-6 border border-forge/15" />
				<div className="relative"><Brand /></div>
				<div className="relative max-w-lg">
					<div className="font-mono text-xs uppercase tracking-[0.35em] text-forge">// The forge is open</div>
					<h1 className="display metal-text mt-4 text-6xl font-bold leading-[0.95]">Build it.<br />Ship it.<br /><span className="text-forge glow [-webkit-text-fill-color:currentColor]">Face judgment.</span></h1>
				</div>
				<p className="relative font-mono text-[11px] uppercase tracking-[0.25em] text-muted">180 Degrees Consulting · VIT Chennai</p>
			</aside>

			<div className="flex items-center justify-center px-4 py-12 sm:px-8">
				<div className="w-full max-w-sm">
					<div className="mb-8 lg:hidden"><Brand /></div>
					<div className="font-mono text-[11px] uppercase tracking-[0.3em] text-forge">Access terminal</div>
					<h2 className="display mt-2 text-4xl font-bold">Sign in</h2>
					<p className="mt-1 text-sm text-muted">Use the email your team lead registered on Unstop.</p>

					<div className="mt-6 grid grid-cols-2 gap-1 rounded-sm border border-line bg-panel p-1" role="tablist">
						{([["lead", "Team lead", Mail], ["member", "Team member", Users]] as const).map(([m, label, Icon]) => (
							<button key={m} role="tab" aria-selected={mode === m} onClick={() => switchMode(m)}
								className={`display flex items-center justify-center gap-2 rounded-sm py-2 text-sm transition ${mode === m ? "bg-forge-soft text-forge ring-1 ring-inset ring-forge/40" : "text-muted hover:text-text"}`}>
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
									<input id="email" className="input" type="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" />
								</div>
								<button className="btn-primary w-full" disabled={busy}>Email me a code <ArrowRight size={16} /></button>
							</form>
						)}

						{mode === "lead" && codeSent && (
							<form onSubmit={verifyCode} className="space-y-4">
								<div>
									<label className="label" htmlFor="code">6-digit code sent to <span className="normal-case tracking-normal">{email}</span></label>
									<input id="code" className="input text-center font-mono text-lg tracking-[0.5em]" inputMode="numeric" autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
								</div>
								<button className="btn-primary w-full" disabled={busy || code.length !== 6}>Sign in <ArrowRight size={16} /></button>
								<div className="flex justify-between text-xs">
									<button type="button" className="text-muted hover:text-text" onClick={() => switchMode("lead")}>Use a different email</button>
									<button type="button" className="text-forge hover:underline" onClick={() => requestCode()} disabled={busy}>Resend code</button>
								</div>
							</form>
						)}

						{mode === "member" && (
							<div className="card space-y-3 p-5">
								<div className="flex items-center gap-2 text-forge"><Link2 size={16} /><span className="display text-sm tracking-wider">Join with an invite link</span></div>
								<p className="text-sm text-muted">Team members don't need a password. Ask your team lead to generate an invite link from their dashboard (<b className="text-text">Team access</b>), then open that link to sign in.</p>
								<p className="text-xs text-muted">Links are temporary and can only be used a limited number of times.</p>
							</div>
						)}

					</div>
				</div>
			</div>
		</main>
	);
}
