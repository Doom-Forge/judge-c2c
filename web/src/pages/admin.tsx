import { Download, RefreshCw, Send, Unlock, Upload, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { PortalHeader, TokenGate } from "../components/token-gate";
import { Alert, Chip, Empty, Section, Spinner, Stat, StatusChip } from "../components/ui";
import { Github } from "../components/ui";
import { api, fmtDate, fmtScore } from "../lib/api";

type Score = { automated: number | null; automatedOverridden: boolean; document: number | null; documentOverridden: boolean; judge: number | null; judgeOverridden: boolean; judgeCount: number; total: number | null };
type Team = { id: string; code: string; name: string; lead_name: string; lead_email: string; repo: string | null; github_members: number; prs: number; documents: number; final_pr: number | null; final_sha: string | null; eval_status: string | null; score: Score };
type Judge = { id: string; name: string; revoked: number; created_at: string };
type ReviewOwner = { team_id: string; judge_id: string; judge: string; claimed_at: number; pr_done: number; doc_done: number };
type Overview = { repos: string[]; settings: Record<string, boolean>; teams: Team[]; judges: Judge[]; reviewOwners: ReviewOwner[] };

const TABS = ["Leaderboard", "Teams", "Judges", "Team leads", "Settings", "GitHub App"] as const;

export function AdminPage() {
	return <TokenGate kind="admin" title="Super admin">{(signOut) => <Console signOut={signOut} />}</TokenGate>;
}

function Console({ signOut }: { signOut: () => void }) {
	const [tab, setTab] = useState<(typeof TABS)[number]>("Teams");
	const [data, setData] = useState<Overview | null>(null);
	const load = useCallback(() => api<Overview>("/admin/overview").then(setData), []);
	useEffect(() => { void load(); }, [load]);

	return (
		<div className="min-h-full">
			<PortalHeader title="Super admin" onLogout={signOut}>
				<a className="btn-ghost" href="/api/admin/export.csv" download><Download size={15} /> Download scores</a>
				<a className="btn-ghost" href="/api/admin/teams.csv" download><Download size={15} /> Download team details</a>
			</PortalHeader>
			<div className="mx-auto max-w-7xl px-4 py-6 sm:px-8">
				<nav className="mb-6 flex flex-wrap gap-1 border-b border-line" aria-label="Admin sections">
					{TABS.map((t) => (
						<button key={t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition ${tab === t ? "border-forge text-text" : "border-transparent text-muted hover:text-text"}`}>{t}</button>
					))}
				</nav>
				{!data ? <Spinner /> : (
					<>
						{tab === "Teams" && <Teams data={data} reload={load} />}
						{tab === "Judges" && <Judges data={data} reload={load} />}
						{tab === "Leaderboard" && <Leaderboard data={data} reload={load} />}
						{tab === "Team leads" && <Import reload={load} />}
						{tab === "Settings" && <div className="space-y-6"><Settings data={data} reload={load} /><MailTest /></div>}
						{tab === "GitHub App" && <GitHubHealth />}
					</>
				)}
			</div>
		</div>
	);
}

type RankBy = "total" | "automated";

/** Live ranking. Before judging finishes, rank by the automated /40 score; afterwards by the total /100. */
function Leaderboard({ data, reload }: { data: Overview; reload: () => void }) {
	const hasTotals = data.teams.some((t) => t.score.total !== null);
	// Automated scores arrive first; switch to Total once judging is done.
	const [by, setBy] = useState<RankBy>("automated");
	const [repo, setRepo] = useState<string>("all");
	useEffect(() => {
		const id = setInterval(reload, 30_000);
		return () => clearInterval(id);
	}, [reload]);

	const max = by === "total" ? 100 : 40;
	const value = (t: Team) => (by === "total" ? t.score.total : t.score.automated);
	const pool = data.teams.filter((t) => repo === "all" || t.repo === repo);
	const scored = pool.filter((t) => value(t) !== null).sort((a, b) => value(b)! - value(a)! || a.code.localeCompare(b.code, undefined, { numeric: true }));
	const unscored = pool.filter((t) => value(t) === null).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
	// Competition ranking: equal scores share a rank (1, 2, 2, 4).
	const ranks: number[] = [];
	scored.forEach((t, i) => ranks.push(i > 0 && value(t) === value(scored[i - 1]!) ? ranks[i - 1]! : i + 1));
	const medal = (r: number) => (r === 1 ? "border-l-[#f5c542]" : r === 2 ? "border-l-[#c9d1d9]" : r === 3 ? "border-l-[#cd8a4f]" : "border-l-transparent");
	const pct = (v: number) => `${Math.max(2, Math.min(100, (v / max) * 100))}%`;

	return (
		<div className="space-y-6">
			<div className="grid gap-4 sm:grid-cols-4">
				<Stat label="Ranked" value={scored.length} tone="forge" />
				<Stat label="Waiting for a score" value={unscored.length} />
				<Stat label="Top score" value={scored[0] ? `${value(scored[0])} / ${max}` : "-"} />
				<Stat label="Average" value={scored.length ? `${(scored.reduce((s, t) => s + value(t)!, 0) / scored.length).toFixed(1)} / ${max}` : "-"} />
			</div>

			<div className="flex flex-wrap items-center gap-3">
				<div className="flex gap-1 rounded-sm border border-line bg-panel p-1" role="tablist" aria-label="Rank by">
					{([["automated", "Automated /40"], ["total", "Total /100"]] as const).map(([k, label]) => (
						<button key={k} role="tab" aria-selected={by === k} onClick={() => setBy(k)}
							className={`display rounded-sm px-3 py-1.5 text-xs transition ${by === k ? "bg-forge-soft text-forge ring-1 ring-inset ring-forge/40" : "text-muted hover:text-text"}`}>{label}</button>
					))}
				</div>
				<select className="input w-auto" value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Filter by repository">
					<option value="all">All repositories</option>
					{data.repos.map((r) => <option key={r} value={r}>{r}</option>)}
				</select>
				<span className="ml-auto text-xs text-muted">Updates every 30 s{by === "total" && !hasTotals ? " · No totals yet: totals need document and judge marks" : ""}</span>
			</div>

			<div className="card overflow-x-auto">
				<table className="w-full min-w-[760px] text-sm">
					<thead className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
						<tr>{["Rank", "Team", "Repo", by === "total" ? "Total /100" : "Automated /40", "Auto", "Doc", "Judge"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
					</thead>
					<tbody className="divide-y divide-line">
						{scored.map((t, i) => (
							<tr key={t.id} className={`border-l-4 ${medal(ranks[i]!)}`}>
								<td className="px-4 py-3 font-mono text-lg font-semibold">{ranks[i]}</td>
								<td className="px-4 py-3"><div className="font-medium">{t.name}</div><div className="text-xs text-muted">{t.code}</div></td>
								<td className="px-4 py-3 font-mono text-xs">{t.repo ?? "-"}</td>
								<td className="px-4 py-3">
									<div className="flex items-center gap-3">
										<span className="w-14 font-mono font-semibold text-forge">{value(t)}</span>
										<div className="h-1.5 w-32 rounded-full bg-raised"><div className="h-1.5 rounded-full bg-forge" style={{ width: pct(value(t)!) }} /></div>
									</div>
								</td>
								<ScoreCell v={t.score.automated} o={t.score.automatedOverridden} />
								<ScoreCell v={t.score.document} o={t.score.documentOverridden} />
								<ScoreCell v={t.score.judge} o={t.score.judgeOverridden} n={t.score.judgeCount} />
							</tr>
						))}
						{unscored.map((t) => (
							<tr key={t.id} className="text-muted">
								<td className="px-4 py-3 font-mono">-</td>
								<td className="px-4 py-3"><div>{t.name}</div><div className="text-xs">{t.code}</div></td>
								<td className="px-4 py-3 font-mono text-xs">{t.repo ?? "-"}</td>
								<td className="px-4 py-3" colSpan={4}>
									{by === "total" && t.score.automated !== null
										? `Automated ${t.score.automated} / 40 · waiting for document and judge marks`
										: t.final_pr ? <StatusChip status={t.eval_status} /> : "No final PR yet"}
								</td>
							</tr>
						))}
					</tbody>
				</table>
				{pool.length === 0 && <div className="p-6"><Empty>No teams{repo !== "all" ? " on this repository" : ""} yet.</Empty></div>}
			</div>
		</div>
	);
}

function Teams({ data, reload }: { data: Overview; reload: () => void }) {
	const [q, setQ] = useState("");
	const [open, setOpen] = useState<Team | null>(null);
	const teams = useMemo(() => data.teams.filter((t) => `${t.code} ${t.name} ${t.lead_email} ${t.repo}`.toLowerCase().includes(q.toLowerCase())), [data.teams, q]);
	const finals = data.teams.filter((t) => t.final_pr).length;
	const scored = data.teams.filter((t) => t.score.total !== null).length;
	const ranked = [...data.teams].filter((t) => t.score.total !== null).sort((a, b) => b.score.total! - a.score.total!);
	const rank = new Map(ranked.map((t, i) => [t.id, i + 1]));

	return (
		<div className="space-y-6">
			<div className="grid gap-4 sm:grid-cols-4">
				<Stat label="Teams" value={data.teams.length} />
				<Stat label="Repo chosen" value={data.teams.filter((t) => t.repo).length} />
				<Stat label="Final PRs" value={finals} />
				<Stat label="Fully scored" value={scored} tone="ok" />
			</div>
			<input className="input max-w-sm" placeholder="Search teams…" value={q} onChange={(e) => setQ(e.target.value)} />
			<div className="card overflow-x-auto">
				<table className="w-full min-w-[900px] text-sm">
					<thead className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
						<tr>{["#", "Team", "Repo", "GitHub", "Final PR", "Container", "Auto /40", "Doc /10", "Judge /50", "Total"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
					</thead>
					<tbody className="divide-y divide-line">
						{teams.map((t) => (
							<tr key={t.id} className="cursor-pointer hover:bg-raised" onClick={() => setOpen(t)}>
								<td className="px-4 py-3 font-mono text-muted">{rank.get(t.id) ?? "-"}</td>
								<td className="px-4 py-3"><div className="font-medium">{t.name}</div><div className="text-xs text-muted">{t.code} · {t.lead_email}</div></td>
								<td className="px-4 py-3 font-mono text-xs">{t.repo ?? <span className="text-muted">-</span>}</td>
								<td className="px-4 py-3">{t.github_members}</td>
								<td className="px-4 py-3">{t.final_pr ? `#${t.final_pr}` : "-"}</td>
								<td className="px-4 py-3"><StatusChip status={t.eval_status} /></td>
								<ScoreCell v={t.score.automated} o={t.score.automatedOverridden} />
								<ScoreCell v={t.score.document} o={t.score.documentOverridden} />
								<ScoreCell v={t.score.judge} o={t.score.judgeOverridden} n={t.score.judgeCount} />
								<td className="px-4 py-3 font-mono font-semibold text-forge">{t.score.total ?? "-"}</td>
							</tr>
						))}
					</tbody>
				</table>
				{teams.length === 0 && <div className="p-6"><Empty>No teams. Import the shortlist CSV first.</Empty></div>}
			</div>
			{open && <TeamDrawer team={open} repos={data.repos} onClose={() => setOpen(null)} reload={reload} />}
		</div>
	);
}

function ScoreCell({ v, o, n }: { v: number | null; o: boolean; n?: number }) {
	return <td className="px-4 py-3 font-mono">{v ?? "-"}{o && <span className="ml-1 text-warn" title="Overridden by super admin">*</span>}{n ? <span className="ml-1 text-xs text-muted">({n})</span> : null}</td>;
}

type TeamDetail = {
	members: { login: string; role: string }[];
	pullRequests: { number: number; title: string; url: string; state: string; author_login: string; form_ok: number }[];
	evaluations: { id: string; attempt: number; head_sha: string; status: string; score: number | null; breakdown: unknown; error: string | null; created_at: string }[];
	marks: { task: "pr" | "doc"; judge: string; judge_id: string; new_features: number | null; relevance: number | null; ui_ux: number | null; security: number | null; presentation: number | null; total: number | null; score: number | null; remarks: string; submitted: number }[];
	documents: { id: string; version: number; filename: string }[];
	overrides: { part: string; value: number; reason: string; at: string }[];
	activity: { repo: string; actor_login: string; summary: string; at: string }[];
	score: Score;
};

function TeamDrawer({ team, repos, onClose, reload }: { team: Team; repos: string[]; onClose: () => void; reload: () => void }) {
	const [d, setD] = useState<TeamDetail | null>(null);
	const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
	const [part, setPart] = useState<"automated" | "document" | "judge">("automated");
	const [value, setValue] = useState("");
	const [reason, setReason] = useState("");
	const load = useCallback(() => api<TeamDetail>(`/admin/teams/${team.id}`).then(setD), [team.id]);
	useEffect(() => { void load(); }, [load]);

	const act = async (fn: () => Promise<unknown>, ok: string) => {
		setMsg(null);
		try { await fn(); setMsg({ tone: "ok", text: ok }); await load(); reload(); } catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "Failed" }); }
	};
	const override = (e: FormEvent) => { e.preventDefault(); void act(() => api("/admin/overrides", { method: "POST", json: { teamId: team.id, part, value: Number(value), reason } }), "Override saved."); };

	return (
		<div className="fixed inset-0 z-40 flex justify-end bg-black/60" onClick={onClose}>
			<div className="h-full w-full max-w-2xl overflow-y-auto border-l border-line bg-ink p-6" onClick={(e) => e.stopPropagation()}>
				<div className="flex items-start justify-between">
					<div><p className="text-sm text-muted">{team.code} · {team.lead_name} · {team.lead_email}</p><h2 className="text-xl font-semibold">{team.name}</h2></div>
					<button onClick={onClose} aria-label="Close"><X size={20} /></button>
				</div>
				{msg && <div className="mt-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
				{!d ? <Spinner /> : (
					<div className="mt-6 space-y-5">
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
							<Stat label="Auto" value={fmtScore(d.score.automated, 40)} />
							<Stat label="Doc" value={fmtScore(d.score.document, 10)} />
							<Stat label="Judge" value={fmtScore(d.score.judge, 50)} />
							<Stat label="Total" value={d.score.total ?? "-"} tone="forge" />
						</div>

						<Section title="Override a mark" subtitle="Replaces the computed value. Logged with your reason.">
							<form onSubmit={override} className="grid gap-3 sm:grid-cols-[1fr_100px]">
								<select className="input" value={part} onChange={(e) => setPart(e.target.value as typeof part)}>
									<option value="automated">Automated (max 40)</option><option value="document">Document (max 10)</option><option value="judge">Judge (max 50)</option>
								</select>
								<input className="input font-mono" type="number" step="0.5" min={0} required value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" />
								<input className="input sm:col-span-2" required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" />
								<button className="btn-primary w-fit">Save override</button>
							</form>
							{d.overrides.length > 0 && <ul className="mt-3 space-y-1 text-xs text-muted">{d.overrides.map((o, i) => <li key={i}>{fmtDate(o.at)} · {o.part} → {o.value} · {o.reason}</li>)}</ul>}
						</Section>

						<Section title="Repository & final submission">
							<div className="flex flex-wrap items-center gap-2">
								<select className="input max-w-xs" value={team.repo ?? ""} onChange={(e) => act(() => api(`/admin/teams/${team.id}`, { method: "PATCH", json: { repo: e.target.value || null } }), "Repository updated.")}>
									<option value="">Not chosen</option>{repos.map((r) => <option key={r}>{r}</option>)}
								</select>
								{team.final_pr && <button className="btn-ghost" onClick={() => act(() => api(`/admin/teams/${team.id}/rerun`, { method: "POST" }), "Evaluation re-queued.")}><RefreshCw size={14} /> Rerun container</button>}
								{team.final_pr && <button className="btn-danger" onClick={() => { const r = window.prompt("Reason for unlocking the final submission?"); if (r) void act(() => api(`/admin/teams/${team.id}/final`, { method: "DELETE", json: { reason: r } }), "Final submission unlocked."); }}><Unlock size={14} /> Unlock final</button>}
							</div>
							<ul className="mt-3 space-y-1.5 text-sm">
								{d.evaluations.map((e) => (
									<li key={e.id} className="rounded-lg border border-line p-2.5">
										<div className="flex items-center justify-between"><span>Attempt {e.attempt} · <span className="font-mono text-xs">{e.head_sha.slice(0, 10)}</span></span><span className="flex items-center gap-2"><StatusChip status={e.status} /> <span className="font-mono">{e.score ?? ""}</span></span></div>
										{e.error && <div className="mt-1 text-xs text-bad">{e.error}</div>}
										{e.breakdown != null && <details className="mt-1"><summary className="cursor-pointer text-xs text-muted">Breakdown</summary><pre className="mt-2 overflow-x-auto text-xs text-muted">{JSON.stringify(e.breakdown, null, 2)}</pre></details>}
									</li>
								))}
							</ul>
						</Section>

						<Section title="PR evaluations (out of 50)">
							{d.marks.some((m) => m.task === "pr") ? (
								<ul className="space-y-2 text-sm">
									{d.marks.filter((m) => m.task === "pr").map((m) => (
										<li key={`pr-${m.judge_id}`} className="rounded-lg border border-line p-3">
											<div className="flex items-center justify-between"><span className="font-medium">{m.judge}</span><span className="font-mono">{m.total ?? "-"}/50 {m.submitted ? <Chip tone="ok">submitted</Chip> : <Chip tone="muted">draft</Chip>}</span></div>
											<div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted sm:grid-cols-5">
												<span>New features <b className="text-text">{m.new_features ?? "-"}</b>/25</span>
												<span>Relevance & scalability <b className="text-text">{m.relevance ?? "-"}</b>/5</span>
												<span>UI & UX <b className="text-text">{m.ui_ux ?? "-"}</b>/10</span>
												<span>Security <b className="text-text">{m.security ?? "-"}</b>/5</span>
												<span>Presentation <b className="text-text">{m.presentation ?? "-"}</b>/5</span>
											</div>
											{m.remarks && <p className="mt-2 whitespace-pre-wrap text-xs text-muted">{m.remarks}</p>}
											{m.submitted ? <button className="mt-2 text-xs text-forge hover:underline" onClick={() => act(() => api("/admin/marks/reopen", { method: "POST", json: { judgeId: m.judge_id, teamId: team.id, task: "pr" } }), "PR evaluation reopened for the judge.")}>Reopen for editing</button> : null}
										</li>
									))}
								</ul>
							) : <Empty>No PR evaluations yet.</Empty>}
						</Section>

						<Section title="Document reviews (out of 10)">
							{d.marks.some((m) => m.task === "doc") ? (
								<ul className="space-y-2 text-sm">
									{d.marks.filter((m) => m.task === "doc").map((m) => (
										<li key={`doc-${m.judge_id}`} className="rounded-lg border border-line p-3">
											<div className="flex items-center justify-between"><span className="font-medium">{m.judge}</span><span className="font-mono">{m.score ?? "-"}/10 {m.submitted ? <Chip tone="ok">submitted</Chip> : <Chip tone="muted">draft</Chip>}</span></div>
											{m.remarks && <p className="mt-1 whitespace-pre-wrap text-xs text-muted">{m.remarks}</p>}
											{m.submitted ? <button className="mt-2 text-xs text-forge hover:underline" onClick={() => act(() => api("/admin/marks/reopen", { method: "POST", json: { judgeId: m.judge_id, teamId: team.id, task: "doc" } }), "Document review reopened for the judge.")}>Reopen for editing</button> : null}
										</li>
									))}
								</ul>
							) : <Empty>No document reviews yet.</Empty>}
						</Section>

						<Section title="Pull requests & GitHub">
							<p className="mb-2 text-xs text-muted">Linked: {d.members.map((m) => m.login).join(", ") || "none"}</p>
							<ul className="space-y-1 text-sm">{d.pullRequests.map((p) => <li key={p.number}><a className="hover:text-forge" href={p.url} target="_blank" rel="noreferrer">#{p.number} {p.title}</a> <span className="text-xs text-muted">· {p.author_login} · {p.state} · form {p.form_ok ? "ok" : "incomplete"}</span></li>)}</ul>
							{d.documents.length > 0 && <p className="mt-3 text-sm">Document: <a className="text-forge hover:underline" href={`/api/admin/documents/${d.documents[0]!.id}`}>v{d.documents[0]!.version} {d.documents[0]!.filename}</a></p>}
						</Section>

						<Section title="Activity log" subtitle="Every tracked action in the challenge repos.">
							{d.activity.length ? <ul className="max-h-64 space-y-1 overflow-y-auto font-mono text-xs text-muted">{d.activity.map((a, i) => <li key={i}>{fmtDate(a.at)} · {a.actor_login} · {a.summary}</li>)}</ul> : <Empty>No activity yet.</Empty>}
						</Section>
					</div>
				)}
			</div>
		</div>
	);
}

function Judges({ data, reload }: { data: Overview; reload: () => void }) {
	const [name, setName] = useState("");
	const [issued, setIssued] = useState<{ name: string; token: string } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const teamName = (id: string) => data.teams.find((t) => t.id === id);
	const inProgress = data.reviewOwners.filter((owner) => !(owner.pr_done && owner.doc_done));

	const create = async (e: FormEvent) => {
		e.preventDefault(); setError(null);
		try { const r = await api<{ name: string; token: string }>("/admin/judges", { method: "POST", json: { name } }); setIssued(r); setName(""); reload(); } catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
	};
	const release = async (teamId: string) => {
		setError(null);
		try { await api(`/admin/locks/${teamId}/release`, { method: "POST" }); reload(); } catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
	};

	return (
		<div className="grid gap-6 lg:grid-cols-[360px_1fr]">
			<div className="space-y-6">
				<Section title="Add judge" subtitle="A one-time access token is generated. Share it privately.">
					<form onSubmit={create} className="flex gap-2"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Judge name" /><button className="btn-primary"><UserPlus size={15} /></button></form>
					{issued && <div className="mt-3"><Alert tone="warn">Token for <b>{issued.name}</b> (shown once):<code className="mt-2 block break-all rounded bg-ink p-2 font-mono text-xs text-text">{issued.token}</code></Alert></div>}
				</Section>
				<Section title="Judges">
					{data.judges.length ? (
						<ul className="divide-y divide-line text-sm">
							{data.judges.map((j) => {
							const held = inProgress.filter((owner) => owner.judge_id === j.id);
								return (
									<li key={j.id} className="flex items-center justify-between gap-2 py-2.5">
									<span>{j.name} <span className="text-xs text-muted">· {held.length ? held.map((owner) => teamName(owner.team_id)?.code ?? "a team").join(", ") : "idle"}</span></span>
										{j.revoked ? <Chip tone="bad">revoked</Chip> : <button className="text-xs text-bad hover:underline" onClick={async () => { await api(`/admin/judges/${j.id}/revoke`, { method: "POST" }); reload(); }}>Revoke</button>}
									</li>
								);
							})}
						</ul>
					) : <Empty>No judges yet.</Empty>}
				</Section>
			</div>
			<Section title="Teams under review" subtitle="One judge owns both reviews. You can release the team before either review is submitted. Drafts are kept.">
				{error && <div className="mb-3"><Alert>{error}</Alert></div>}
				{inProgress.length ? (
					<ul className="divide-y divide-line text-sm">
						{inProgress.map((owner) => {
							const t = teamName(owner.team_id);
							return (
								<li key={owner.team_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
									<span><b>{t?.code}</b> {t?.name} <span className="text-muted">→ {owner.judge}</span> <span className="text-xs text-muted">since {new Date(owner.claimed_at).toLocaleString()}</span></span>
									{owner.pr_done || owner.doc_done ? <Chip tone="ok">{owner.pr_done ? "PR submitted" : "Document submitted"}</Chip> :
										<button className="btn-ghost text-xs" onClick={() => release(owner.team_id)}><Unlock size={13} /> Release team</button>}
								</li>
							);
						})}
					</ul>
				) : <Empty>No team is being reviewed right now.</Empty>}
			</Section>
		</div>
	);
}

type Invites = { sent: number; failed: string[] } | null;
type Msg = { tone: "ok" | "bad" | "warn"; text: string; details?: string[] } | null;

const inviteMsg = (base: string, inv: Invites): Msg =>
	!inv ? { tone: "ok", text: base } : inv.failed.length ? { tone: "warn", text: `${base} Invites sent: ${inv.sent}, failed: ${inv.failed.length}.`, details: inv.failed } : { tone: "ok", text: `${base} Invite emails sent: ${inv.sent}.` };

function MsgBox({ msg }: { msg: Msg }) {
	if (!msg) return null;
	return <Alert tone={msg.tone}>{msg.text}{msg.details && <ul className="mt-1 list-inside list-disc text-xs">{msg.details.map((d) => <li key={d}>{d}</li>)}</ul>}</Alert>;
}

function Import({ reload }: { reload: () => void }) {
	const [f, setF] = useState({ code: "", name: "", leadName: "", leadEmail: "" });
	const [invite, setInvite] = useState(true);
	const [one, setOne] = useState<Msg>(null);
	const [csv, setCsv] = useState("");
	const [fileName, setFileName] = useState("");
	const [csvInvite, setCsvInvite] = useState(false);
	const [msg, setMsg] = useState<Msg>(null);
	const [busy, setBusy] = useState(false);

	const addOne = async (e: FormEvent) => {
		e.preventDefault();
		setOne(null); setBusy(true);
		try {
			const r = await api<{ code: string; invites: Invites }>("/admin/teams", { method: "POST", json: { ...f, code: f.code || undefined, invite } });
			setOne(inviteMsg(`Saved ${f.name} as ${r.code}.`, r.invites));
			setF({ code: "", name: "", leadName: "", leadEmail: "" });
			reload();
		} catch (err) { setOne({ tone: "bad", text: err instanceof Error ? err.message : "Failed" }); } finally { setBusy(false); }
	};
	const submit = async () => {
		setMsg(null); setBusy(true);
		try {
			const r = await api<{ imported: number; invites: Invites }>(`/admin/teams/import${csvInvite ? "?invite=1" : ""}`, { method: "POST", body: csv, headers: { "content-type": "text/csv" } });
			setMsg(inviteMsg(`Imported ${r.imported} teams.`, r.invites));
			reload();
		} catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "Failed", details: (e as { details?: string[] }).details }); } finally { setBusy(false); }
	};
	const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

	return (
		<div className="grid gap-6 lg:grid-cols-2">
			<Section title="Add a team lead" subtitle="Registers one team. The lead signs in with this email and gets a one-time code from SpaceMail.">
				<form onSubmit={addOne} className="grid gap-3">
					<div className="grid gap-3 sm:grid-cols-2">
						<div><label className="label" htmlFor="t-name">Team name</label><input id="t-name" className="input" required value={f.name} onChange={set("name")} /></div>
						<div><label className="label" htmlFor="t-code">Team code (optional)</label><input id="t-code" className="input font-mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Auto: DF-NN" value={f.code} onChange={set("code")} /></div>
					</div>
					<div><label className="label" htmlFor="t-lead">Lead name</label><input id="t-lead" className="input" required value={f.leadName} onChange={set("leadName")} /></div>
					<div><label className="label" htmlFor="t-email">Lead email</label><input id="t-email" type="email" className="input" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={f.leadEmail} onChange={set("leadEmail")} /></div>
					<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} className="accent-[var(--color-forge)]" /> Email the lead a sign-in invitation</label>
					<MsgBox msg={one} />
					<button className="btn-primary w-fit" disabled={busy}><UserPlus size={15} /> Add team lead</button>
				</form>
			</Section>

			<Section title="Upload a CSV" subtitle="Header row with team_name, lead_name, lead_email. team_code is optional; missing codes become DF-NN. Unstop headers like “Team Leader Email” also work. Re-uploading updates teams.">
				<label className="btn-ghost mb-3 cursor-pointer"><Upload size={15} /> {fileName || "Choose CSV file"}<input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => { const file = e.target.files?.[0]; setFileName(file?.name ?? ""); setCsv(await file?.text() ?? ""); }} /></label>
				<textarea className="input font-mono text-xs" autoCapitalize="none" autoCorrect="off" spellCheck={false} rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"team_name,lead_name,lead_email\nNight Owls,Asha R,asha@gmail.com"} />
				<label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={csvInvite} onChange={(e) => setCsvInvite(e.target.checked)} className="accent-[var(--color-forge)]" /> Email every lead a sign-in invitation</label>
				{msg && <div className="mt-3"><MsgBox msg={msg} /></div>}
				<button className="btn-primary mt-3" disabled={!csv.trim() || busy} onClick={submit}><Upload size={15} /> Import</button>
			</Section>
		</div>
	);
}

function MailTest() {
	const [to, setTo] = useState("");
	const [msg, setMsg] = useState<Msg>(null);
	const [busy, setBusy] = useState(false);
	const send = async (e: FormEvent) => {
		e.preventDefault(); setBusy(true); setMsg(null);
		try { await api("/admin/mail/test", { method: "POST", json: { to } }); setMsg({ tone: "ok", text: `Test email sent to ${to}. Check the inbox (and spam).` }); }
		catch (err) { setMsg({ tone: "bad", text: err instanceof Error ? err.message : "Failed" }); } finally { setBusy(false); }
	};
	const check = async () => {
		setBusy(true); setMsg(null);
		try { await api("/admin/mail/check", { method: "POST" }); setMsg({ tone: "ok", text: "SpaceMail accepted the login. OTP emails can be sent." }); }
		catch (err) { setMsg({ tone: "bad", text: err instanceof Error ? err.message : "Failed" }); } finally { setBusy(false); }
	};
	return (
		<Section title="SpaceMail SMTP" action={<button type="button" className="btn-ghost" disabled={busy} onClick={check}>Check login</button>} subtitle="OTP and invite emails go out from technical@180dcvitc.org. Send a test to confirm the password is set correctly.">
			<form onSubmit={send} className="flex flex-wrap items-end gap-3">
				<div className="min-w-64 flex-1"><label className="label" htmlFor="mt-to">Send test to</label><input id="mt-to" type="email" required className="input" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={to} onChange={(e) => setTo(e.target.value)} /></div>
				<button className="btn-primary" disabled={busy}><Send size={15} /> {busy ? "Sending…" : "Send test"}</button>
			</form>
			{msg && <div className="mt-3"><MsgBox msg={msg} /></div>}
		</Section>
	);
}

function Settings({ data, reload }: { data: Overview; reload: () => void }) {
	const set = async (key: string, value: boolean) => { await api("/admin/settings", { method: "POST", json: { [key]: value } }); reload(); };
	const rows: [string, string, string][] = [
		["submissions_open", "Final submissions open", "When off, teams can no longer submit a final PR."],
		["results_published", "Results published", "When on, teams see their document, judge and total marks."],
	];
	return (
		<Section title="Competition controls">
			<ul className="divide-y divide-line">
				{rows.map(([key, label, hint]) => (
					<li key={key} className="flex items-center justify-between gap-4 py-4">
						<div><div className="font-medium">{label}</div><div className="text-sm text-muted">{hint}</div></div>
						<button role="switch" aria-checked={!!data.settings[key]} onClick={() => set(key, !data.settings[key])}
							className={`relative h-6 w-11 rounded-full transition ${data.settings[key] ? "bg-forge" : "bg-line"}`}>
							<span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${data.settings[key] ? "left-5" : "left-0.5"}`} />
						</button>
					</li>
				))}
			</ul>
		</Section>
	);
}

function GitHubHealth() {
	const [h, setH] = useState<{ configured: boolean; installed: boolean; repositories: string[]; missing: string[]; extra: string[]; error: string | null } | null>(null);
	const load = () => { setH(null); void api<NonNullable<typeof h>>("/admin/github").then(setH); };
	useEffect(load, []);
	if (!h) return <Spinner label="Checking GitHub App…" />;
	const healthy = h.installed && !h.missing.length && !h.extra.length;
	return (
		<Section title="DoomBot GitHub App" subtitle="Must be installed on exactly the four challenge repositories." action={<button className="btn-ghost" onClick={load}><RefreshCw size={14} /> Recheck</button>}>
			<Alert tone={healthy ? "ok" : "bad"}>{healthy ? "Healthy: the app can see exactly the four challenge repositories." : h.error ?? "The app's repository access does not match."}</Alert>
			<ul className="mt-4 space-y-1.5 text-sm">
				{h.repositories.map((r) => <li key={r} className="flex items-center gap-2"><Github size={14} /> {r} {h.extra.includes(r) && <Chip tone="bad">should not have access</Chip>}</li>)}
				{h.missing.map((r) => <li key={r} className="flex items-center gap-2 text-bad"><Github size={14} /> {r} <Chip tone="bad">missing</Chip></li>)}
			</ul>
		</Section>
	);
}
