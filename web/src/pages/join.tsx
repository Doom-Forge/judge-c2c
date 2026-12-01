import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Alert, Brand, Spinner } from "../components/ui";
import { api } from "../lib/api";

/** Landing page for a team-member invite link: /join#<token>. */
export function JoinPage() {
	const navigate = useNavigate();
	const [error, setError] = useState<string | null>(null);
	const started = useRef(false);

	useEffect(() => {
		if (started.current) return;
		started.current = true;
		const token = window.location.hash.replace(/^#/, "");
		// Drop the token from the address bar and history straight away.
		window.history.replaceState(null, "", "/join");
		if (!/^[a-f0-9]{64}$/.test(token)) {
			setError("This invite link is incomplete. Copy the whole link from your team lead and try again.");
			return;
		}
		api("/auth/join", { method: "POST", json: { token } })
			.then(() => navigate("/dashboard", { replace: true }))
			.catch((e) => setError(e instanceof Error ? e.message : "Could not join your team."));
	}, [navigate]);

	return (
		<main className="flex min-h-full items-center justify-center px-4 py-12">
			<div className="w-full max-w-sm space-y-6">
				<Brand />
				<div>
					<div className="font-mono text-[11px] uppercase tracking-[0.3em] text-forge">Team invite</div>
					<h1 className="display mt-2 text-4xl font-bold">Joining your team</h1>
				</div>
				{error ? (
					<>
						<Alert>{error}</Alert>
						<Link to="/login" className="btn-ghost w-fit">Back to sign in</Link>
					</>
				) : (
					<Spinner label="Checking your invite link…" />
				)}
			</div>
		</main>
	);
}
