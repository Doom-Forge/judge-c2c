import { CheckCircle2, ExternalLink, FileText, Lock, Save } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PortalHeader, TokenGate } from "../components/token-gate";
import { Alert, Chip, Empty, Section, Spinner, Stat, StatusChip } from "../components/ui";
import { api, fmtBytes, fmtDate, fmtScore } from "../lib/api";

type TeamRow = { id: string; code: string; name: string; repo: string | null; pr_number: number | null; judge_score: number | null; document_score: number | null; submitted: number | null; documents: number; automated: number | null };
type Detail = {
	team: { id: string; code: string; name: string; repo: string | null };
	finalSubmission: { repo: string; pr_number: number; head_sha: string; submitted_at: string; url: string | null; title: string | null } | null;
	evaluation: { status: string; score: number | null; breakdown: unknown; error: string | null; finished_at: string | null } | null;
	automated: number | null;
	documents: { id: string; version: number; filename: string; bytes: number; uploaded_at: string }[];
	pullRequests: { number: number; title: string; url: string; state: string; author_login: string; form_ok: number }[];
	marks: { judge_score: number | null; document_score: number | null; remarks: string; submitted: number; updated_at: string } | null;
};

export function JudgePage() {
	return <TokenGate kind="judge" title="Judge portal">{(signOut) => <JudgeWorkspace signOut={signOut} />}</TokenGate>;
}

function JudgeWorkspace({ signOut }: { signOut: () => void }) {
	const [list, setList] = useState<{ judge: { name: string } | null; teams: TeamRow[] } | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const load = useCallback(() => api<{ judge: { name: string } | null; teams: TeamRow[] }>("/judge/teams").then(setList), []);
	useEffect(() => { void load(); }, [load]);

	return (
		<div className="min-h-full">
			<PortalHeader title="Judge" onLogout={signOut}><span className="hidden text-sm text-muted sm:inline">{list?.judge?.name}</span></PortalHeader>
			<div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[320px_1fr]">
				<aside className="card h-fit p-3">
					<div className="px-2 py-2 text-xs font-medium uppercase tracking-wide text-muted">Assigned teams</div>
					{!list ? <Spinner /> : list.teams.length === 0 ? <Empty>No teams assigned yet.</Empty> : (
						<ul className="space-y-1">
							{list.teams.map((t) => (
								<li key={t.id}>
									<button onClick={() => setSelected(t.id)} className={`w-full rounded-lg px-3 py-2.5 text-left transition ${selected === t.id ? "bg-forge-soft" : "hover:bg-raised"}`}>
										<div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{t.name}</span>{t.submitted ? <CheckCircle2 size={15} className="shrink-0 text-ok" /> : null}</div>
										<div className="mt-0.5 text-xs text-muted">{t.code} · {t.repo ?? "no repo"} · {t.pr_number ? `PR #${t.pr_number}` : "no final PR"}</div>
									</button>
								</li>
							))}
						</ul>
					)}
				</aside>
				<main>{selected ? <TeamReview key={selected} teamId={selected} onSaved={load} /> : <Empty>Select a team to review.</Empty>}</main>
			</div>
		</div>
	);
}

function TeamReview({ teamId, onSaved }: { teamId: string; onSaved: () => void }) {
	const [d, setD] = useState<Detail | null>(null);
	const [judgeScore, setJudgeScore] = useState("");
	const [docScore, setDocScore] = useState("");
	const [remarks, setRemarks] = useState("");
	const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
	const load = useCallback(async () => {
		const detail = await api<Detail>(`/judge/teams/${teamId}`);
		setD(detail);
		setJudgeScore(detail.marks?.judge_score?.toString() ?? "");
		setDocScore(detail.marks?.document_score?.toString() ?? "");
		setRemarks(detail.marks?.remarks ?? "");
	}, [teamId]);
	useEffect(() => { void load(); }, [load]);
	if (!d) return <Spinner />;
	const locked = Boolean(d.marks?.submitted);

	const save = async (submit: boolean) => {
		setMsg(null);
		const num = (v: string) => (v.trim() === "" ? null : Number(v));
		try {
			await api(`/judge/teams/${teamId}/marks`, { method: "PUT", json: { judgeScore: num(judgeScore), documentScore: num(docScore), remarks, submit } });
			setMsg({ tone: "ok", text: submit ? "Marks submitted and locked." : "Draft saved." });
			await load(); onSaved();
		} catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "Failed" }); }
	};

	return (
		<div className="space-y-6">
			<div><p className="text-sm text-muted">{d.team.code} · <span className="font-mono">{d.team.repo}</span></p><h1 className="text-2xl font-semibold tracking-tight">{d.team.name}</h1></div>

			<div className="grid gap-4 sm:grid-cols-3">
				<Stat label="Automated (locked)" value={fmtScore(d.automated, 40)} hint={<StatusChip status={d.evaluation?.status} />} tone="forge" />
				<Stat label="Document" value={d.documents[0] ? `v${d.documents[0].version}` : "—"} hint={d.documents[0] ? fmtDate(d.documents[0].uploaded_at) : "Not uploaded"} />
				<Stat label="Final PR" value={d.finalSubmission ? `#${d.finalSubmission.pr_number}` : "—"} hint={d.finalSubmission ? d.finalSubmission.head_sha.slice(0, 10) : "Not submitted"} />
			</div>

			<Section title="Final pull request">
				{d.finalSubmission ? (
					<a href={d.finalSubmission.url ?? "#"} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-medium hover:text-forge">
						#{d.finalSubmission.pr_number} {d.finalSubmission.title} <ExternalLink size={13} />
					</a>
				) : <Empty>The team has not submitted a final PR.</Empty>}
				{d.evaluation?.breakdown != null && (
					<details className="mt-4 rounded-lg border border-line bg-raised p-3 text-sm">
						<summary className="cursor-pointer font-medium">Automated test breakdown (judges only)</summary>
						<pre className="mt-3 overflow-x-auto font-mono text-xs text-muted">{JSON.stringify(d.evaluation.breakdown, null, 2)}</pre>
					</details>
				)}
				{d.pullRequests.length > 0 && <p className="mt-4 text-xs text-muted">All team PRs: {d.pullRequests.map((p) => <a key={p.number} className="mr-2 hover:text-forge" href={p.url} target="_blank" rel="noreferrer">#{p.number}</a>)}</p>}
			</Section>

			<Section title="Analysis document">
				{d.documents.length ? (
					<ul className="divide-y divide-line text-sm">
						{d.documents.map((doc, i) => (
							<li key={doc.id} className="flex items-center justify-between py-2.5">
								<span className="flex items-center gap-2"><FileText size={15} className="text-muted" /> v{doc.version} · {doc.filename} <span className="text-xs text-muted">{fmtBytes(doc.bytes)}</span> {i === 0 && <Chip tone="forge">Current</Chip>}</span>
								<a className="text-forge hover:underline" href={`/api/judge/documents/${doc.id}`}>Download</a>
							</li>
						))}
					</ul>
				) : <Empty>No document uploaded.</Empty>}
			</Section>

			<Section title="Your marks" subtitle="Judge evaluation out of 50 and document out of 10. Submitting locks your marks; the super admin can reopen them." action={locked ? <Chip tone="ok"><Lock size={11} /> Submitted</Chip> : null}>
				<div className="grid gap-4 sm:grid-cols-2">
					<div><label className="label" htmlFor="js">Judge marks (0–50)</label><input id="js" type="number" min={0} max={50} step={0.5} className="input font-mono" disabled={locked} value={judgeScore} onChange={(e) => setJudgeScore(e.target.value)} /></div>
					<div><label className="label" htmlFor="ds">Document marks (0–10)</label><input id="ds" type="number" min={0} max={10} step={0.5} className="input font-mono" disabled={locked} value={docScore} onChange={(e) => setDocScore(e.target.value)} /></div>
				</div>
				<div className="mt-4"><label className="label" htmlFor="rm">Remarks</label><textarea id="rm" rows={5} className="input" disabled={locked} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Strengths, weaknesses, reasons for the marks…" /></div>
				{msg && <div className="mt-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
				{!locked && (
					<div className="mt-4 flex flex-wrap gap-2">
						<button className="btn-ghost" onClick={() => save(false)}><Save size={15} /> Save draft</button>
						<button className="btn-primary" onClick={() => save(true)}><Lock size={15} /> Submit marks</button>
					</div>
				)}
			</Section>
		</div>
	);
}
