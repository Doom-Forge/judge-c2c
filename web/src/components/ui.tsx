import { Flame, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

export function Brand({ small = false }: { small?: boolean }) {
	return (
		<div className="flex items-center gap-2.5">
			<div className={`grid place-items-center rounded-lg bg-forge text-white ${small ? "h-8 w-8" : "h-10 w-10"}`}>
				<Flame size={small ? 18 : 22} />
			</div>
			<div className="leading-tight">
				<div className={`font-bold tracking-tight ${small ? "text-sm" : "text-lg"}`}>DOOMFORGE</div>
				<div className="text-[11px] uppercase tracking-[0.18em] text-muted">Engineering Arena</div>
			</div>
		</div>
	);
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
	return (
		<div className="flex items-center justify-center gap-2 p-10 text-sm text-muted" role="status">
			<Loader2 className="animate-spin" size={16} /> {label}
		</div>
	);
}

export function Alert({ tone = "bad", children }: { tone?: "bad" | "ok" | "warn" | "info"; children: ReactNode }) {
	const styles = {
		bad: "border-bad/40 bg-bad/10 text-bad",
		ok: "border-ok/40 bg-ok/10 text-ok",
		warn: "border-warn/40 bg-warn/10 text-warn",
		info: "border-line bg-raised text-text",
	}[tone];
	return <div role={tone === "bad" ? "alert" : "status"} className={`rounded-lg border px-3.5 py-2.5 text-sm ${styles}`}>{children}</div>;
}

export function Section({ title, subtitle, action, children }: { title: string; subtitle?: ReactNode; action?: ReactNode; children: ReactNode }) {
	return (
		<section className="card p-5 sm:p-6">
			<div className="mb-4 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 className="text-base font-semibold">{title}</h2>
					{subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
				</div>
				{action}
			</div>
			{children}
		</section>
	);
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "forge" | "ok" }) {
	return (
		<div className="card p-4">
			<div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
			<div className={`mt-2 font-mono text-2xl font-medium ${tone === "forge" ? "text-forge" : tone === "ok" ? "text-ok" : ""}`}>{value}</div>
			{hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
		</div>
	);
}

export function Chip({ tone, children }: { tone: "ok" | "warn" | "bad" | "muted" | "forge"; children: ReactNode }) {
	const s = { ok: "bg-ok/15 text-ok", warn: "bg-warn/15 text-warn", bad: "bg-bad/15 text-bad", muted: "bg-raised text-muted", forge: "bg-forge-soft text-forge" }[tone];
	return <span className={`chip ${s}`}>{children}</span>;
}

export function StatusChip({ status }: { status: string | null | undefined }) {
	if (!status) return <Chip tone="muted">Not submitted</Chip>;
	const map: Record<string, ["ok" | "warn" | "bad" | "muted" | "forge", string]> = {
		queued: ["warn", "Queued"],
		running: ["forge", "Running in container"],
		scored: ["ok", "Scored · locked"],
		error: ["bad", "Evaluation error"],
	};
	const [tone, label] = map[status] ?? ["muted", status];
	return <Chip tone={tone}>{label}</Chip>;
}

export function Empty({ children }: { children: ReactNode }) {
	return <div className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}

export function Github({ size = 16, className = "" }: { size?: number; className?: string }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
			<path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
		</svg>
	);
}
