/**
 * Validates a PR description against the DOOMFORGE PR template.
 * Each required section is located by its hidden `<!-- field:name -->` marker.
 * A field counts as filled when, after removing comments and template labels,
 * it still has real text. Every declaration checkbox must be ticked.
 */

const REQUIRED_FIELDS: Record<string, string> = {
	team_code: "Team code",
	team_name: "Team name",
	contributors: "GitHub usernames of contributors",
	summary: "Summary",
	issues: "Issues addressed",
	run_steps: "How to run",
	challenge: "Challenge checklist",
	design: "Design notes",
	tests: "Tests",
};

/** Only checked when a PR is submitted as the team's final PR. */
const FINAL_ONLY_FIELDS: Record<string, string> = {
	elevenlabs: "ElevenLabs integration",
};

export type FormResult = { ok: boolean; errors: string[]; teamCode: string | null };

const stripComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "");

/** Text belonging to a field: inline value for one-line fields, else everything up to the next heading. */
function fieldText(body: string, field: string): string | null {
	const marker = `<!-- field:${field} -->`;
	const at = body.indexOf(marker);
	if (at < 0) return null;
	const after = body.slice(at + marker.length);
	const lineEnd = after.indexOf("\n");
	const inline = (lineEnd < 0 ? after : after.slice(0, lineEnd)).trim();
	if (["team_code", "team_name", "contributors"].includes(field)) return stripComments(inline).trim();
	const next = after.search(/\n##\s/);
	return stripComments(next < 0 ? after : after.slice(0, next)).trim();
}

/** Removes the template's own labels so an untouched section reads as empty. */
function meaningful(section: string): boolean {
	const residue = section
		.split("\n")
		.map((line) =>
			line
				.replace(/^\s*[-*]\s*\[[ xX]\]\s*/, "")      // checkbox prefix
				.replace(/^\s*[-*]\s*/, "")
				.replace(/\*\*[^*]*\*\*/g, "")                 // **Label:**
				.replace(/`ELEVENLABS_API_KEY`/g, "")
				.replace(/[₹%:/×]/g, "")
				.trim(),
		)
		.join(" ")
		.trim();
	return residue.length >= 3;
}

export function validatePrForm(body: string | null | undefined, opts: { final?: boolean } = {}): FormResult {
	const text = (body ?? "").replace(/\r\n/g, "\n");
	const errors: string[] = [];
	if (!text.includes("<!-- field:team_code -->")) {
		return { ok: false, errors: ["The PR description does not use the DOOMFORGE PR form. Open the PR again so the template is pre-filled."], teamCode: null };
	}
	for (const [field, label] of Object.entries(REQUIRED_FIELDS)) {
		const value = fieldText(text, field);
		if (value === null) errors.push(`${label}: section is missing`);
		else if (!meaningful(value)) errors.push(`${label}: not filled in`);
	}
	if (opts.final) {
		for (const [field, label] of Object.entries(FINAL_ONLY_FIELDS)) {
			const value = fieldText(text, field);
			if (value === null) errors.push(`${label}: section is missing`);
			else if (!meaningful(value)) errors.push(`${label}: required for the final PR`);
		}
	}
	if (/- \[ \]/.test(text)) errors.push("Some checklist items or declarations are not ticked");
	const code = fieldText(text, "team_code");
	return { ok: errors.length === 0, errors, teamCode: code ? code.split(/\s+/)[0] || null : null };
}
