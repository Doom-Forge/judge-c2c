import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validatePrForm } from "../worker/src/lib/pr-form";

const repos = ["borrowed_audiences", "godavri_freights", "mazhai-cover", "pricingpulse"];
const template = (r: string) => readFileSync(`pr-templates/${r}/.github/pull_request_template.md`, "utf8");

function fill(t: string) {
	return t
		.replace("<!-- field:team_code --> ", "<!-- field:team_code --> DF-07")
		.replace("<!-- field:team_name --> ", "<!-- field:team_name --> Night Owls")
		.replace("<!-- field:contributors --> ", "<!-- field:contributors --> @alice @bob")
		.replace(/(<!-- field:(summary|issues|run_steps|design|tests) -->\n<!--[\s\S]*?-->)/g, "$1\nReal content written by the team here.")
		.replace(/(\*\*[^*]+\*\*) ?(\n|$)/g, "$1 42$2")
		.replace(/- \[ \]/g, "- [x]");
}

describe("PR form", () => {
	for (const r of repos) {
		it(`${r}: untouched template is rejected`, () => {
			const res = validatePrForm(template(r));
			expect(res.ok).toBe(false);
			expect(res.errors.length).toBeGreaterThan(5);
		});
		it(`${r}: filled template is accepted`, () => {
			const res = validatePrForm(fill(template(r)));
			expect(res.errors).toEqual([]);
			expect(res.teamCode).toBe("DF-07");
		});
	}
	it("ElevenLabs is optional on working PRs but required for the final PR", () => {
		const noEleven = fill(template("mazhai-cover")).replace(/(<!-- field:elevenlabs -->)[\s\S]*?(\n## )/, "$1\n$2");
		expect(validatePrForm(noEleven).ok).toBe(true);
		const final = validatePrForm(noEleven, { final: true });
		expect(final.ok).toBe(false);
		expect(final.errors).toEqual(["ElevenLabs integration: required for the final PR"]);
		expect(validatePrForm(fill(template("mazhai-cover")), { final: true }).ok).toBe(true);
	});
	it("rejects a PR without the form", () => {
		expect(validatePrForm("fixed stuff").ok).toBe(false);
	});
	it("rejects unticked declarations", () => {
		const t = fill(template("pricingpulse")).replace("- [x] No API keys", "- [ ] No API keys");
		expect(validatePrForm(t).errors).toContain("Some checklist items or declarations are not ticked");
	});
});
