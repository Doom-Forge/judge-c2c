import { CheckCircle2, ExternalLink, FileText, GitPullRequest, Lock, Play, RefreshCw, Save, UserCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PortalHeader, TokenGate } from "../components/token-gate";
import { Alert, Chip, Empty, Section, Spinner, Stat, StatusChip } from "../components/ui";
import { api, fmtBytes, fmtDate, fmtScore } from "../lib/api";

type Task = "pr" | "doc";
type Criterion = { key: "new_features" | "relevance" | "ui_ux" | "security" | "presentation"; field: "newFeatures" | "relevance" | "uiUx" | "security" | "presentation"; label: string; max: number };
type TeamRow = {
	id: string; code: string; name: string; repo: string | null; pr_number: number | null; documents: number; automated: number | null;
	pr_submitted: number | null; pr_reviews: number; pr_locked_by_me: number | null;
	doc_submitted: number | null; doc_reviews: number; doc_locked_by_me: number | null;
	owned_by_me: number | null; owned_by: string | null;
};
type PrMarks = { new_features: number | null; relevance: number | null; ui_ux: number | null; security: number | null; presentation: number | null; remarks: string; submitted: number; updated_at: string } | null;
type DocMarks = { score: number | null; remarks: string; submitted: number; updated_at: string } | null;
type Detail = {
	team: { id: string; code: string; name: string; repo: string | null };
	finalSubmission: { repo: string; pr_number: number; head_sha: string; submitted_at: string; url: string | null; title: string | null } | null;
	evaluation: { status: string; score: number | null; breakdown: unknown; error: string | null; finished_at: string | null } | null;
	automated: number | null;
	documents: { id: string; version: number; filename: string; bytes: number; uploaded_at: string }[];
	pullRequests: { number: number; title: string; url: string; state: string; author_login: string; form_ok: number }[];
	rubric: Criterion[];
	prMarks: PrMarks;
	docMarks: DocMarks;
	prLockedByMe: boolean;
	docLockedByMe: boolean;
};
type List = { judge: { name: string } | null; rubric: Criterion[]; teams: TeamRow[] };


export function JudgePage() {
	return <TokenGate kind="judge" title="Judge portal">{(signOut) => <JudgeWorkspace signOut={signOut} />}</TokenGate>;
}

function JudgeWorkspace({ signOut }: { signOut: () => void }) {
	const [list, setList] = useState<List | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [claimVersion, setClaimVersion] = useState(0);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const panelRef = useRef<HTMLElement>(null);
	const pendingReveal = useRef(false);
	// After the judge picks a team, bring its review panel into view once its details have rendered
	// (a long list on desktop, or the stacked layout on mobile, can leave it off-screen).
	const revealPanel = useCallback(() => {
		if (!pendingReveal.current) return;
		pendingReveal.current = false;
		const el = panelRef.current;
		if (!el) return;
		const top = el.getBoundingClientRect().top;
		if (top < 0 || top > window.innerHeight * 0.4) el.scrollIntoView({ block: "start" });
	}, []);
	const open = (teamId: string) => { pendingReveal.current = true; if (teamId === selected) revealPanel(); else setSelected(teamId); };
	const [listError, setListError] = useState<string | null>(null);
	// Failures never throw out of here: the panel shows the error with a Retry button, and the 20 s refresh keeps trying.
	const load = useCallback(async () => {
		try {
			setList(await api<List>("/judge/teams"));
			setListError(null);
		} catch (e) {
			setListError(e instanceof Error ? e.message : "Could not load the team list.");
		}
	}, []);
	useEffect(() => {
		void load();
		const t = setInterval(() => void load(), 20_000); // keep lock status fresh
		return () => clearInterval(t);
	}, [load]);

	const myPr = list?.teams.find((t) => t.pr_locked_by_me);
	const myDoc = list?.teams.find((t) => t.doc_locked_by_me);
	useEffect(() => { if (!selected && (myPr || myDoc)) setSelected((myPr ?? myDoc)!.id); }, [myPr, myDoc, selected]);

	const claim = async (t: TeamRow, task: Task) => {
		setError(null); setBusy(`${t.id}:${task}`);
		try {
			await api(`/judge/teams/${t.id}/claim`, { method: "POST", json: { task } });
			open(t.id);
			setClaimVersion((version) => version + 1);
			await load();
		}
		catch (e) { setError(e instanceof Error ? e.message : "Could not start this."); await load(); }
		finally { setBusy(null); }
	};

	const taskState = (t: TeamRow, task: Task) => {
		const p = task === "pr" ? { sub: t.pr_submitted, me: t.pr_locked_by_me, available: Boolean(t.pr_number), holding: Boolean(myPr) }
			: { sub: t.doc_submitted, me: t.doc_locked_by_me, available: t.documents > 0, holding: Boolean(myDoc) };
		if (t.owned_by) return { chip: <Chip tone="warn"><Lock size={11} /> {t.owned_by}</Chip>, canClaim: false };
		if (p.sub) return { chip: <Chip tone="ok"><CheckCircle2 size={11} /> Marked</Chip>, canClaim: false };
		if (p.me) return { chip: <Chip tone="forge"><UserCheck size={11} /> You</Chip>, canClaim: false };
		if (!p.available) return { chip: <Chip tone="muted">{task === "pr" ? "No final PR" : "No document"}</Chip>, canClaim: false };
		return { chip: <Chip tone="muted">Open</Chip>, canClaim: !p.holding };
	};

	return (
		<div className="min-h-full">
			<PortalHeader title="Judge" onLogout={signOut}><span className="hidden text-sm text-muted sm:inline">{list?.judge?.name}</span></PortalHeader>
			<div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[380px_1fr]">
				<aside className="card h-fit p-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
					<div className="px-2 py-2 text-xs font-medium uppercase tracking-wide text-muted">Teams</div>
					<p className="px-2 pb-3 text-xs text-muted">Claim either review to take both reviews for the team. Submit PR and document marks separately.</p>
					{error && <div className="px-2 pb-3"><Alert>{error}</Alert></div>}
					{listError && (
						<div className="space-y-2 px-2 pb-3">
							<Alert>{list ? `Could not refresh the list: ${listError}` : listError}</Alert>
							<button className="btn-ghost text-xs" onClick={() => void load()}><RefreshCw size={13} /> Retry</button>
						</div>
					)}
					{!list ? (listError ? null : <Spinner />) : list.teams.length === 0 ? <Empty>No team has a final PR or a document yet.</Empty> : (
						<ul className="space-y-1">
							{list.teams.map((t) => {
								const pr = taskState(t, "pr");
								const doc = taskState(t, "doc");
								const canOpen = Boolean(t.owned_by_me);
								return (
									<li key={t.id} className={`rounded-lg px-3 py-2.5 transition ${selected === t.id ? "bg-forge-soft" : "hover:bg-raised"}`}>
										<button disabled={!canOpen} onClick={() => open(t.id)} className="w-full min-w-0 text-left disabled:cursor-default">
											<span className="block truncate font-medium">{t.name}</span>
											<span className="mt-0.5 block text-xs text-muted">{t.code} · {t.repo ?? "no repo"}{t.pr_number ? ` · PR #${t.pr_number}` : ""}</span>
										</button>
										<div className="mt-2 grid grid-cols-2 gap-2 text-xs">
											<TaskCell label="PR" reviews={t.pr_reviews} chip={pr.chip}>
												{pr.canClaim && <button className="btn-ghost w-full justify-center py-1 text-[11px]" disabled={busy === `${t.id}:pr`} onClick={() => claim(t, "pr")}><Play size={11} /> Evaluate PR</button>}
											</TaskCell>
											<TaskCell label="Document" reviews={t.doc_reviews} chip={doc.chip}>
												{doc.canClaim && <button className="btn-ghost w-full justify-center py-1 text-[11px]" disabled={busy === `${t.id}:doc`} onClick={() => claim(t, "doc")}><Play size={11} /> Review document</button>}
											</TaskCell>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</aside>
				<main ref={panelRef} className="min-w-0 scroll-mt-20">{selected ? <TeamReview key={selected} teamId={selected} claimVersion={claimVersion} onSaved={load} onReady={revealPanel} /> : <Empty>Start a PR evaluation or a document review from the list.</Empty>}</main>
			</div>
		</div>
	);
}

function TaskCell({ label, reviews, chip, children }: { label: string; reviews: number; chip: ReactNode; children?: ReactNode }) {
	return (
		<div className="rounded-md border border-line p-2">
			<div className="mb-1 flex items-center justify-between gap-1 text-muted"><span>{label}</span><span>{reviews} done</span></div>
			<div className="mb-1">{chip}</div>
			{children}
		</div>
	);
}

const num = (v: string) => (v.trim() === "" ? null : Number(v));

function TeamReview({ teamId, claimVersion, onSaved, onReady }: { teamId: string; claimVersion: number; onSaved: () => void; onReady: () => void }) {
	const [d, setD] = useState<Detail | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const seq = useRef(0);
	// Only the newest request may update the panel, so a slow older response can't hide a form that a claim just unlocked.
	const load = useCallback(async () => {
		const mine = ++seq.current;
		setLoadError(null);
		try {
			const next = await api<Detail>(`/judge/teams/${teamId}`);
			if (mine === seq.current) setD(next);
		} catch (e) {
			if (mine === seq.current) setLoadError(e instanceof Error ? e.message : "Could not load this team.");
		}
	}, [teamId]);
	useEffect(() => { void load(); }, [load, claimVersion]);
	useEffect(() => { if (d || loadError) onReady(); }, [d, loadError, onReady]);
	const retry = (
		<div className="card space-y-3 p-5">
			<Alert>{loadError}</Alert>
			<button className="btn-ghost" onClick={() => void load()}><RefreshCw size={15} /> Retry</button>
		</div>
	);
	if (!d) return loadError ? retry : <Spinner />;
	const refresh = async () => { await load(); onSaved(); };

	return (
		<div className="space-y-6">
			{loadError && retry}
			<div><p className="text-sm text-muted">{d.team.code} · <span className="font-mono">{d.team.repo}</span></p><h1 className="text-2xl font-semibold tracking-tight">{d.team.name}</h1></div>

			<div className="grid gap-4 sm:grid-cols-3">
				<Stat label="Automated (locked)" value={fmtScore(d.automated, 40)} hint={<StatusChip status={d.evaluation?.status} />} tone="forge" />
				<Stat label="Document" value={d.documents[0] ? `v${d.documents[0].version}` : "-"} hint={d.documents[0] ? fmtDate(d.documents[0].uploaded_at) : "Not uploaded"} />
				<Stat label="Final PR" value={d.finalSubmission ? `#${d.finalSubmission.pr_number}` : "-"} hint={d.finalSubmission ? d.finalSubmission.head_sha.slice(0, 10) : "Not submitted"} />
			</div>

			{(d.prLockedByMe || d.prMarks) && <PrEvaluation d={d} teamId={teamId} onDone={refresh} />}
			{(d.docLockedByMe || d.docMarks) && <DocumentReview d={d} teamId={teamId} onDone={refresh} />}
		</div>
	);
}

function PrEvaluation({ d, teamId, onDone }: { d: Detail; teamId: string; onDone: () => Promise<void> }) {
	const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(d.rubric.map((r) => [r.field, d.prMarks?.[r.key]?.toString() ?? ""])));
	const [remarks, setRemarks] = useState(d.prMarks?.remarks ?? "");
	const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
	const locked = Boolean(d.prMarks?.submitted) || !d.prLockedByMe;
	const total = d.rubric.reduce((s, r) => s + (Number(vals[r.field]) || 0), 0);

	const save = async (submit: boolean) => {
		setMsg(null);
		try {
			await api(`/judge/teams/${teamId}/pr-marks`, { method: "PUT", json: { ...Object.fromEntries(d.rubric.map((r) => [r.field, num(vals[r.field] ?? "")])), remarks, submit } });
			setMsg({ tone: "ok", text: submit ? "PR evaluation submitted." : "Draft saved." });
			await onDone();
		} catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "Failed" }); }
	};

	return (
		<Section title="PR evaluation"
			action={d.prMarks?.submitted ? <Chip tone="ok"><Lock size={11} /> Submitted</Chip> : d.prLockedByMe ? <Chip tone="forge"><UserCheck size={11} /> Locked to you</Chip> : null}>
			{d.finalSubmission ? (
				<a href={d.finalSubmission.url ?? "#"} target="_blank" rel="noreferrer" className="mb-4 flex items-center gap-2 font-medium hover:text-forge">
					<GitPullRequest size={15} /> #{d.finalSubmission.pr_number} {d.finalSubmission.title} <ExternalLink size={13} />
				</a>
			) : null}
			{d.evaluation?.breakdown != null && (
				<details className="mb-4 rounded-lg border border-line bg-raised p-3 text-sm">
					<summary className="cursor-pointer font-medium">Automated test breakdown (judges only)</summary>
					<pre className="mt-3 overflow-x-auto font-mono text-xs text-muted">{JSON.stringify(d.evaluation.breakdown, null, 2)}</pre>
				</details>
			)}
			<div className="grid gap-3">
				{d.rubric.map((r) => (
					<div key={r.field} className="grid items-center gap-2 sm:grid-cols-[1fr_120px]">
						<label className="text-sm" htmlFor={`pr-${r.field}`}>{r.label} <span className="text-muted">(0-{r.max})</span></label>
						<input id={`pr-${r.field}`} type="number" min={0} max={r.max} step={0.5} className="input font-mono" disabled={locked}
							value={vals[r.field] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [r.field]: e.target.value }))} />
					</div>
				))}
				<div className="flex items-center justify-between border-t border-line pt-3 text-sm"><span className="font-medium">Total</span><span className="font-mono text-lg font-semibold text-forge">{total} / 50</span></div>
			</div>
			<div className="mt-4"><label className="label" htmlFor="pr-remarks">Remarks</label><textarea id="pr-remarks" rows={4} className="input" disabled={locked} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Strengths, weaknesses, reasons for the marks…" /></div>
			{msg && <div className="mt-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
			{!locked && (
				<div className="mt-4 flex flex-wrap gap-2">
					<button className="btn-ghost" onClick={() => save(false)}><Save size={15} /> Save draft</button>
					<button className="btn-primary" onClick={() => save(true)}><Lock size={15} /> Submit PR evaluation</button>
				</div>
			)}
		</Section>
	);
}

function DocumentReview({ d, teamId, onDone }: { d: Detail; teamId: string; onDone: () => Promise<void> }) {
	const [score, setScore] = useState(d.docMarks?.score?.toString() ?? "");
	const [remarks, setRemarks] = useState(d.docMarks?.remarks ?? "");
	const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
	const locked = Boolean(d.docMarks?.submitted) || !d.docLockedByMe;

	const save = async (submit: boolean) => {
		setMsg(null);
		try {
			await api(`/judge/teams/${teamId}/doc-marks`, { method: "PUT", json: { score: num(score), remarks, submit } });
			setMsg({ tone: "ok", text: submit ? "Document review submitted." : "Draft saved." });
			await onDone();
		} catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "Failed" }); }
	};

	return (
		<Section title="Document review" subtitle="Analysis document, out of 10. Separate from the PR evaluation."
			action={d.docMarks?.submitted ? <Chip tone="ok"><Lock size={11} /> Submitted</Chip> : d.docLockedByMe ? <Chip tone="forge"><UserCheck size={11} /> Locked to you</Chip> : null}>
			{d.documents.length ? (
				<ul className="mb-4 divide-y divide-line text-sm">
					{d.documents.map((doc, i) => (
						<li key={doc.id} className="flex items-center justify-between py-2.5">
							<span className="flex items-center gap-2"><FileText size={15} className="text-muted" /> v{doc.version} · {doc.filename} <span className="text-xs text-muted">{fmtBytes(doc.bytes)}</span> {i === 0 && <Chip tone="forge">Current</Chip>}</span>
							<a className="text-forge hover:underline" href={`/api/judge/documents/${doc.id}`}>Download</a>
						</li>
					))}
				</ul>
			) : <Empty>No document uploaded.</Empty>}
			<div className="max-w-xs"><label className="label" htmlFor="doc-score">Document marks (0-10)</label><input id="doc-score" type="number" min={0} max={10} step={0.5} className="input font-mono" disabled={locked} value={score} onChange={(e) => setScore(e.target.value)} /></div>
			<div className="mt-4"><label className="label" htmlFor="doc-remarks">Remarks</label><textarea id="doc-remarks" rows={4} className="input" disabled={locked} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Clarity, analysis, evidence…" /></div>
			{msg && <div className="mt-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
			{!locked && (
				<div className="mt-4 flex flex-wrap gap-2">
					<button className="btn-ghost" onClick={() => save(false)}><Save size={15} /> Save draft</button>
					<button className="btn-primary" onClick={() => save(true)}><Lock size={15} /> Submit document review</button>
				</div>
			)}
		</Section>
	);
}

