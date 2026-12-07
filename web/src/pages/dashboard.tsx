import { Ban, CheckCircle2, Copy, ExternalLink, FileText, GitPullRequest, KeyRound, LayoutDashboard, Link2, Lock, LogOut, Menu, Trophy, Upload, X, XCircle } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { NavLink, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, Brand, Chip, Empty, Section, Spinner, Stat, StatusChip } from "../components/ui";
import { Github } from "../components/ui";
import { api, fmtBytes, fmtDate, fmtScore, logout, type Me } from "../lib/api";

type PR = { repo: string; number: number; title: string; url: string; state: string; head_sha: string; author_login: string; form_ok: number; form_errors: string[]; updated_at: string };
type TeamData = {
	role: "lead" | "member";
	githubLinked: boolean;
	team: { id: string; code: string; name: string; lead_name: string; lead_email: string; repo: string | null; member_sessions: number };
	repos: string[];
	org: string;
	members: { login: string; role: string; linked_at: string }[];
	pullRequests: PR[];
	finalSubmission: { repo: string; pr_number: number; head_sha: string; submitted_at: string } | null;
	evaluation: { status: string; score: number | null } | null;
	documents: { id: string; version: number; filename: string; bytes: number; uploaded_at: string }[];
	submissionsOpen: boolean;
	results: { automated: number | null; document: number | null; judge: number | null; total: number | null } | null;
};

const REPO_INFO: Record<string, { title: string; track: string; blurb: string }> = {
	godavri_freights: { title: "Godavari Freight", track: "Technology & Engineering", blurb: "Memory and context strategy for ShiftMate, a night-shift AI assistant, within a 6,000-token budget." },
	"mazhai-cover": { title: "Mazhai Cover", track: "Finance & FinTech", blurb: "Price parametric rain insurance for 22,400 Chennai delivery riders within loss and enrolment limits." },
	borrowed_audiences: { title: "Borrowed Audiences", track: "Marketing & Analytics", blurb: "Pick 15 of 400 creators for Veera Footwear to maximise unique genuine buyers per rupee." },
	pricingpulse: { title: "PricingPulse", track: "Business & Strategy", blurb: "A dynamic pricing simulator: elasticity, SaaS tier builder and discount impact." },
};

export function DashboardPage() {
	const navigate = useNavigate();
	const [data, setData] = useState<TeamData | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [params, setParams] = useSearchParams();

	const load = useCallback(async () => {
		try {
			const me = await api<Me>("/auth/me");
			if (!me.authenticated || (me.kind !== "lead" && me.kind !== "member")) return navigate("/login", { replace: true });
			setData(await api<TeamData>("/team"));
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not load your dashboard.");
		}
	}, [navigate]);
	useEffect(() => { void load(); }, [load]);

	const signOut = async () => { await logout().catch(() => undefined); navigate("/login"); };

	if (error) return <div className="mx-auto max-w-md p-8"><Alert>{error}</Alert></div>;
	if (!data) return <Spinner label="Loading your team…" />;

	const githubNotice = params.get("github");
	const notice = githubNotice && (
		<Alert tone={githubNotice === "linked" ? "ok" : "bad"}>
			{{ linked: "GitHub connected.", failed: "GitHub sign-in did not complete. Try again.", "other-team": "That GitHub account is already linked to a different team.", unconfigured: "GitHub sign-in is not configured yet. Contact the organizers." }[githubNotice] ?? "GitHub status updated."}
			<button className="float-right opacity-70 hover:opacity-100" onClick={() => setParams({})} aria-label="Dismiss"><X size={14} /></button>
		</Alert>
	);

	if (data.role === "lead" && !data.team.repo) return <Shell plain onLogout={signOut}><RepoPicker data={data} onDone={load} /></Shell>;
	if (!data.githubLinked) return <Shell plain onLogout={signOut}>{notice}<ConnectGitHub data={data} /></Shell>;

	if (data.role === "member") {
		return (
			<Shell plain onLogout={signOut}>
				{notice}
				<Overview data={data} />
				<PullRequests data={data} />
			</Shell>
		);
	}

	return (
		<Shell onLogout={signOut} data={data}>
			{notice}
			<Routes>
				<Route index element={<Overview data={data} />} />
				<Route path="pull-requests" element={<PullRequests data={data} />} />
				<Route path="final" element={<FinalSubmission data={data} onDone={load} />} />
				<Route path="document" element={<DocumentUpload data={data} onDone={load} />} />
				<Route path="team" element={<TeamAccess data={data} onDone={load} />} />
				<Route path="results" element={<Results data={data} />} />
			</Routes>
		</Shell>
	);
}

/* ---------- layout ---------- */

function Shell({ children, onLogout, data, plain = false }: { children: ReactNode; onLogout: () => void; data?: TeamData; plain?: boolean }) {
	const [open, setOpen] = useState(false);
	const nav = [
		["", "Overview", LayoutDashboard],
		["pull-requests", "Pull requests", GitPullRequest],
		["final", "Final submission", Lock],
		["document", "Analysis document", FileText],
		["team", "Team access", KeyRound],
		["results", "Results", Trophy],
	] as const;
	const logoutBtn = <button onClick={onLogout} className="btn-ghost w-full"><LogOut size={15} /> Log out</button>;

	if (plain) {
		return (
			<div className="min-h-full">
				<header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-ink/85 px-4 py-3 backdrop-blur sm:px-8"><Brand small /><div className="w-36">{logoutBtn}</div></header>
				<main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-8">{children}</main>
			</div>
		);
	}
	return (
		<div className="flex min-h-full">
			{open && <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}
			<aside className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-line bg-[linear-gradient(180deg,#0b100e,#050807)] p-5 transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
				<div className="flex items-center justify-between"><Brand small /><button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button></div>
				<div className="card mt-7 p-4">
					<div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.25em] text-muted"><span>Unit {data?.team.code}</span><span className="flex items-center gap-1.5 text-forge"><span className="pulse-glow h-1.5 w-1.5 rounded-full bg-forge" />Online</span></div>
					<div className="display mt-2 truncate text-xl font-semibold">{data?.team.name}</div>
					<div className="mt-1 truncate font-mono text-xs text-forge">{data?.team.repo}</div>
				</div>
				<div className="mt-7 font-mono text-[10px] uppercase tracking-[0.3em] text-muted">Command</div>
				<nav className="mt-2 flex-1 space-y-1" aria-label="Team navigation">
					{nav.map(([to, label, Icon]) => (
						<NavLink key={to} to={to ? `/dashboard/${to}` : "/dashboard"} end onClick={() => setOpen(false)}
							className={({ isActive }) => `display flex items-center gap-3 border-l-2 px-3 py-2.5 text-sm tracking-[0.12em] transition ${isActive ? "border-forge bg-[linear-gradient(90deg,#1ee68a26,transparent)] text-forge" : "border-transparent text-muted hover:border-line hover:bg-raised hover:text-text"}`}>
							<Icon size={16} /> {label}
						</NavLink>
					))}
				</nav>
				{logoutBtn}
			</aside>
			<div className="min-w-0 flex-1">
				<header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-ink/85 px-4 py-3 backdrop-blur lg:hidden">
					<button onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={20} /></button><Brand small />
				</header>
				<main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-8">{children}</main>
			</div>
		</div>
	);
}

/* ---------- onboarding ---------- */

function RepoPicker({ data, onDone }: { data: TeamData; onDone: () => void }) {
	const [choice, setChoice] = useState<string | null>(null);
	const [confirm, setConfirm] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const save = async () => {
		try { await api("/team/repo", { method: "POST", json: { repo: choice } }); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
	};
	return (
		<>
			<div>
				<p className="font-mono text-xs uppercase tracking-[0.25em] text-forge">Welcome, {data.team.lead_name} · {data.team.name}</p>
				<h1 className="display metal-text mt-2 text-4xl font-bold">Choose your battleground</h1>
				<p className="mt-2 text-sm text-muted">Pick your team's challenge repository. Your team will contribute only to this repository. This choice is final. Only organizers can change it.</p>
			</div>
			{error && <Alert>{error}</Alert>}
			<div className="grid gap-4 sm:grid-cols-2">
				{data.repos.map((r) => {
					const info = REPO_INFO[r] ?? { title: r, track: "", blurb: "" };
					return (
						<button key={r} onClick={() => { setChoice(r); setConfirm(false); }}
							className={`card group p-6 text-left transition hover:-translate-y-0.5 hover:border-forge/50 ${choice === r ? "!border-forge shadow-[0_0_32px_-8px_#1ee68a]" : ""}`}>
							<div className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted">{info.track}</div>
							<div className="display mt-2 text-2xl font-semibold group-hover:text-forge">{info.title}</div>
							<div className="mt-0.5 font-mono text-xs text-forge">{data.org}/{r}</div>
							<p className="mt-3 text-sm text-muted">{info.blurb}</p>
						</button>
					);
				})}
			</div>
			{choice && (
				<div className="card flex flex-wrap items-center justify-between gap-3 p-4">
					<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="accent-[var(--color-forge)]" /> I understand this choice can't be changed by my team.</label>
					<button className="btn-primary" disabled={!confirm} onClick={save}>Confirm {REPO_INFO[choice]?.title ?? choice}</button>
				</div>
			)}
		</>
	);
}

function ConnectGitHub({ data }: { data: TeamData }) {
	return (
		<div className="card mx-auto max-w-lg p-8 text-center">
			<div className="mx-auto grid h-16 w-16 place-items-center rounded-full border border-forge/40 bg-forge-soft text-forge shadow-[0_0_30px_-6px_#1ee68a]"><Github size={28} /></div>
			<h1 className="display mt-5 text-3xl font-bold">Link your GitHub</h1>
			<p className="mt-2 text-sm text-muted">
				Every team member signs in through the <b>DoomBot</b> GitHub app. This links your GitHub account to <b>{data.team.name}</b> so your
				pull requests in <span className="font-mono text-forge">{data.org}/{data.team.repo ?? "…"}</span> count for your team.
			</p>
			<a href="/api/auth/github/start" className="btn-primary mt-6 w-full"><Github size={16} /> Continue with GitHub</a>
			<p className="mt-3 text-xs text-muted">One GitHub account can belong to only one team.</p>
		</div>
	);
}

/* ---------- sections ---------- */

function Overview({ data }: { data: TeamData }) {
	const info = REPO_INFO[data.team.repo ?? ""];
	const validPrs = data.pullRequests.filter((p) => p.form_ok && p.state === "open").length;
	return (
		<>
			<div className="card relative overflow-hidden p-6 sm:p-8">
				<div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-forge/15 blur-3xl" />
				<div className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[repeating-linear-gradient(135deg,#1ee68a0a_0_2px,transparent_2px_14px)]" />
				<div className="relative">
					<div className="flex flex-wrap items-center gap-3 font-mono text-[11px] uppercase tracking-[0.3em] text-forge">
						<span>Unit {data.team.code}</span><span className="text-line">/</span><span className="text-muted">{data.role === "lead" ? "Team lead" : "Team member"}</span>
					</div>
					<h1 className="display metal-text mt-3 text-4xl font-bold sm:text-5xl">{data.team.name}</h1>
					<p className="mt-2 text-sm text-muted">{info ? <>Battleground: <span className="text-text">{info.title}</span> · {info.track}</> : "No battleground chosen yet."}</p>
				</div>
			</div>
			<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Stat label="Pull requests" value={data.pullRequests.length} hint={`${validPrs} open with a complete form`} />
				<Stat label="Final submission" value={data.finalSubmission ? `#${data.finalSubmission.pr_number}` : "-"} hint={data.finalSubmission ? "Locked" : data.submissionsOpen ? "Not yet submitted" : "Submissions closed"} tone={data.finalSubmission ? "ok" : undefined} />
				<Stat label="Automated score" value={fmtScore(data.evaluation?.score ?? null, 40)} hint={<StatusChip status={data.evaluation?.status} />} tone="forge" />
				<Stat label="Document" value={data.documents[0] ? `v${data.documents[0].version}` : "-"} hint={data.documents[0]?.filename ?? "Not uploaded"} />
			</div>
			<Section title={info?.title ?? data.team.repo ?? "Repository"} subtitle={info?.track}
				action={<a className="btn-ghost" href={`https://github.com/${data.org}/${data.team.repo}`} target="_blank" rel="noreferrer"><Github size={15} /> Open repository</a>}>
				<p className="text-sm text-muted">{info?.blurb}</p>
				<ol className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
					{[
						["Work in the repo", "Fork or branch, build your solution, open PRs using the PR form."],
						["Submit one final PR", "Your team lead locks exactly one PR. Only that PR is scored."],
						["Get evaluated", "40 automated (hidden tests) + 10 document + 50 judges = 100."],
					].map(([t, d], i) => (
						<li key={t} className="relative border border-line bg-ink/50 p-4"><div className="font-mono text-[10px] uppercase tracking-[0.3em] text-forge">Phase 0{i + 1}</div><div className="display mt-2 text-base font-semibold">{t}</div><div className="mt-1 text-muted">{d}</div></li>
					))}
				</ol>
			</Section>
			<Section title="Team on GitHub" subtitle="Accounts linked through the DoomBot app.">
				{data.members.length ? (
					<ul className="flex flex-wrap gap-2">{data.members.map((m) => <li key={m.login} className="chip bg-raised text-text normal-case"><Github size={12} /> {m.login} {m.role === "lead" && <span className="text-forge">· lead</span>}</li>)}</ul>
				) : <Empty>No one has connected GitHub yet.</Empty>}
			</Section>
		</>
	);
}

function PullRequests({ data }: { data: TeamData }) {
	return (
		<Section title="Pull requests" subtitle={<>Open PRs on <span className="font-mono">{data.org}/{data.team.repo}</span> using the PR form. DoomBot checks every form automatically.</>}>
			{data.pullRequests.length === 0 ? <Empty>No pull requests from your team yet. PRs appear here once a linked GitHub account opens one.</Empty> : (
				<ul className="divide-y divide-line">
					{data.pullRequests.map((p) => (
						<li key={`${p.repo}#${p.number}`} className="py-4 first:pt-0 last:pb-0">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<a href={p.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-medium hover:text-forge">
									<GitPullRequest size={15} className="text-muted" /> #{p.number} {p.title} <ExternalLink size={12} className="text-muted" />
								</a>
								<div className="flex gap-2">
									{data.finalSubmission?.pr_number === p.number && <Chip tone="forge"><Lock size={11} /> Final</Chip>}
									<Chip tone={p.state === "open" ? "ok" : "muted"}>{p.state}</Chip>
									{p.form_ok ? <Chip tone="ok"><CheckCircle2 size={11} /> Form complete</Chip> : <Chip tone="warn"><XCircle size={11} /> Form incomplete</Chip>}
								</div>
							</div>
							<div className="mt-1 text-xs text-muted">by {p.author_login} · updated {fmtDate(p.updated_at)}</div>
							{!p.form_ok && p.form_errors.length > 0 && <ul className="mt-2 list-inside list-disc text-xs text-warn">{p.form_errors.map((e) => <li key={e}>{e}</li>)}</ul>}
						</li>
					))}
				</ul>
			)}
		</Section>
	);
}

function FinalSubmission({ data, onDone }: { data: TeamData; onDone: () => void }) {
	const [pick, setPick] = useState<number | null>(null);
	const [typed, setTyped] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const eligible = data.pullRequests.filter((p) => p.state === "open" && p.form_ok);

	if (data.finalSubmission) {
		const f = data.finalSubmission;
		return (
			<Section title="Final submission" subtitle="Locked. Your team cannot change or resubmit it.">
				<div className="rounded-sm border border-ok/30 bg-ok/5 p-5">
					<div className="flex items-center gap-2 font-medium text-ok"><Lock size={16} /> PR #{f.pr_number} submitted {fmtDate(f.submitted_at)}</div>
					<div className="mt-2 font-mono text-xs text-muted">commit {f.head_sha.slice(0, 12)} · later pushes to this PR are not evaluated</div>
				</div>
				<div className="mt-5 grid gap-4 sm:grid-cols-2">
					<Stat label="Container evaluation" value={<StatusChip status={data.evaluation?.status} />} />
					<Stat label="Automated score" value={fmtScore(data.evaluation?.score ?? null, 40)} hint="Locked once scored" tone="forge" />
				</div>
			</Section>
		);
	}
	if (!data.submissionsOpen) return <Section title="Final submission"><Alert tone="warn">Final submissions are closed.</Alert></Section>;

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true); setError(null);
		try { await api("/team/final", { method: "POST", json: { prNumber: pick } }); onDone(); } catch (err) { setError(err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
	};
	return (
		<Section title="Submit your final PR" subtitle="Pick exactly one pull request. Only this PR runs through the hidden tests and earns the 40 automated marks.">
			<Alert tone="warn">This is one-way. Once submitted, the PR's current commit is locked and your team cannot submit again.</Alert>
			{eligible.length === 0 ? <div className="mt-4"><Empty>No eligible PRs. A PR must be open and have a complete PR form.</Empty></div> : (
				<form onSubmit={submit} className="mt-4 space-y-3">
					{eligible.map((p) => (
						<label key={p.number} className={`flex cursor-pointer items-center gap-3 rounded-sm border p-4 transition ${pick === p.number ? "border-forge bg-forge-soft" : "border-line hover:border-muted"}`}>
							<input type="radio" name="pr" className="accent-[var(--color-forge)]" checked={pick === p.number} onChange={() => setPick(p.number)} />
							<div className="min-w-0"><div className="truncate font-medium">#{p.number} {p.title}</div><div className="font-mono text-xs text-muted">{p.head_sha.slice(0, 12)} · by {p.author_login}</div></div>
						</label>
					))}
					{pick && (
						<div className="rounded-sm border border-line bg-raised p-4">
							<label className="label" htmlFor="confirm">Type SUBMIT to confirm PR #{pick}</label>
							<input id="confirm" className="input font-mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
						</div>
					)}
					{error && <Alert>{error}</Alert>}
					<button className="btn-primary" disabled={!pick || typed !== "SUBMIT" || busy}><Lock size={15} /> Submit for final evaluation</button>
				</form>
			)}
		</Section>
	);
}

function DocumentUpload({ data, onDone }: { data: TeamData; onDone: () => void }) {
	const [file, setFile] = useState<File | null>(null);
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
	const upload = async (e: FormEvent) => {
		e.preventDefault();
		if (!file) return;
		if (file.size > 2 * 1024 * 1024) return setMsg({ tone: "bad", text: "The file is larger than 2 MB." });
		setBusy(true); setMsg(null);
		const body = new FormData(); body.set("file", file);
		try { await api("/team/documents", { method: "POST", body }); setMsg({ tone: "ok", text: "Uploaded." }); setFile(null); onDone(); } catch (err) { setMsg({ tone: "bad", text: err instanceof Error ? err.message : "Upload failed" }); } finally { setBusy(false); }
	};
	return (
		<Section title="Analysis document" subtitle="Your findings, proposed fixes and feature ideas. PDF or DOCX, up to 2 MB. Judges mark it out of 10. Uploading again replaces the current version; history is kept.">
			{!data.submissionsOpen && <div className="mb-3"><Alert tone="warn">Submissions are closed. The document can no longer be changed.</Alert></div>}
			{data.submissionsOpen && data.role === "lead" && <form onSubmit={upload} className="flex flex-wrap items-center gap-3">
				<label className="btn-ghost cursor-pointer"><Upload size={15} /> {file ? file.name : "Choose file"}
					<input type="file" accept=".pdf,.docx" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
				</label>
				<button className="btn-primary" disabled={!file || busy}>{busy ? "Uploading…" : data.documents.length ? "Replace document" : "Upload"}</button>
			</form>}
			{msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
			<h3 className="display mt-6 text-sm text-steel">Versions</h3>
			{data.documents.length ? (
				<ul className="mt-2 divide-y divide-line text-sm">
					{data.documents.map((d, i) => (
						<li key={d.id} className="flex items-center justify-between py-3">
							<span>v{d.version} · {d.filename} <span className="text-xs text-muted">· {fmtBytes(d.bytes)} · {fmtDate(d.uploaded_at)}</span> {i === 0 && <Chip tone="forge">Current</Chip>}</span>
							<a className="text-forge hover:underline" href={`/api/team/documents/${d.id}`}>Download</a>
						</li>
					))}
				</ul>
			) : <p className="mt-2 text-sm text-muted">Nothing uploaded yet.</p>}
		</Section>
	);
}

type Invite = { created_at: number; expires_at: number; max_uses: number; uses: number } | null;
const DURATIONS = [["15m", "15 minutes"], ["1h", "1 hour"], ["6h", "6 hours"], ["24h", "24 hours"]] as const;

function TeamAccess({ data, onDone }: { data: TeamData; onDone: () => void }) {
	const [invite, setInvite] = useState<Invite>(null);
	const [link, setLink] = useState<string | null>(null);
	const [duration, setDuration] = useState<string>("1h");
	const [maxUses, setMaxUses] = useState(4);
	const [busy, setBusy] = useState(false);
	const [copied, setCopied] = useState(false);
	const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

	const refresh = useCallback(async () => {
		try { setInvite((await api<{ invite: Invite }>("/team/invite")).invite); } catch { /* shown on next action */ }
	}, []);
	useEffect(() => { void refresh(); }, [refresh]);

	const act = async (fn: () => Promise<void>) => {
		setBusy(true); setMsg(null);
		try { await fn(); } catch (err) { setMsg({ tone: "bad", text: err instanceof Error ? err.message : "Failed" }); } finally { setBusy(false); }
	};
	const generate = (e: FormEvent) => {
		e.preventDefault();
		void act(async () => {
			const r = await api<{ url: string }>("/team/invite", { method: "POST", json: { duration, maxUses } });
			setLink(r.url); setCopied(false);
			await refresh();
		});
	};
	const revoke = () => void act(async () => { await api("/team/invite", { method: "DELETE" }); setLink(null); await refresh(); setMsg({ tone: "ok", text: "Invite link revoked. Nobody new can join with it." }); });
	const signOutMembers = () => void act(async () => { await api("/team/members/signout", { method: "POST" }); onDone(); setMsg({ tone: "ok", text: "All team members were signed out. Send a new link to let them back in." }); });
	const copy = async () => { if (link) { await navigator.clipboard.writeText(link); setCopied(true); } };

	return (
		<div className="space-y-6">
			<Section title="Invite team members" subtitle="Generate a temporary link and share it privately with your team. Opening the link signs them in, no password needed. They then connect their own GitHub account.">
				{link ? (
					<div className="space-y-3">
						<label className="label" htmlFor="invite-link">Your invite link (shown only once, copy it now)</label>
						<div className="flex flex-col gap-2 sm:flex-row">
							<input id="invite-link" readOnly className="input font-mono text-xs" value={link} onFocus={(e) => e.currentTarget.select()} />
							<button type="button" className="btn-primary shrink-0" onClick={copy}>{copied ? <><CheckCircle2 size={15} /> Copied</> : <><Copy size={15} /> Copy link</>}</button>
						</div>
					</div>
				) : null}

				<div className="mt-4">
					{invite ? (
						<div className="flex flex-wrap items-center gap-2 text-sm">
							<Chip tone="ok">Link active</Chip>
							<span className="text-muted">Expires {new Date(invite.expires_at).toLocaleString()} · used {invite.uses} of {invite.max_uses}</span>
							<button type="button" className="btn-ghost ml-auto" disabled={busy} onClick={revoke}><Ban size={15} /> Revoke link</button>
						</div>
					) : <Chip tone="muted">No active invite link</Chip>}
				</div>

				<form onSubmit={generate} className="mt-5 grid max-w-xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
					<div>
						<label className="label" htmlFor="inv-dur">Link works for</label>
						<select id="inv-dur" className="input" value={duration} onChange={(e) => setDuration(e.target.value)}>
							{DURATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
						</select>
					</div>
					<div>
						<label className="label" htmlFor="inv-uses">Number of people</label>
						<input id="inv-uses" className="input" type="number" min={1} max={10} value={maxUses} onChange={(e) => setMaxUses(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} />
					</div>
					<button className="btn-primary" disabled={busy}><Link2 size={15} /> {invite ? "New link" : "Generate link"}</button>
				</form>
				<p className="mt-2 text-xs text-muted">Generating a new link turns off the old one. Members who already joined stay signed in.</p>
				{msg && <div className="mt-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
			</Section>

			<Section title="Signed-in members" subtitle="Members stay signed in for 7 days on their device.">
				<div className="flex flex-wrap items-center gap-3">
					<Stat label="Member sessions" value={String(data.team.member_sessions)} />
					<button type="button" className="btn-ghost" disabled={busy || !data.team.member_sessions} onClick={signOutMembers}><LogOut size={15} /> Sign out all members</button>
				</div>
			</Section>
		</div>
	);
}

function Results({ data }: { data: TeamData }) {
	if (!data.results) {
		return (
			<Section title="Results" subtitle="Document and judge marks appear here when the organizers publish results.">
				<div className="grid gap-4 sm:grid-cols-3">
					<Stat label="Automated" value={fmtScore(data.evaluation?.score ?? null, 40)} hint="Locked" tone="forge" />
					<Stat label="Document" value="Hidden" hint="Until published" />
					<Stat label="Judges" value="Hidden" hint="Until published" />
				</div>
			</Section>
		);
	}
	const r = data.results;
	return (
		<Section title="Results" subtitle="Published by the organizers.">
			<div className="grid gap-4 sm:grid-cols-4">
				<Stat label="Automated" value={fmtScore(r.automated, 40)} />
				<Stat label="Document" value={fmtScore(r.document, 10)} />
				<Stat label="Judges" value={fmtScore(r.judge, 50)} />
				<Stat label="Total" value={fmtScore(r.total, 100)} tone="forge" />
			</div>
		</Section>
	);
}
