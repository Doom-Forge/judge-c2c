import { describe, expect, it } from "vitest";
import { inviteEmail, otpEmail, smtpTestEmail } from "../worker/src/lib/email-templates";

const u = "https://doombot.180dcvitc.org";
const all = [
	otpEmail({ publicUrl: u, leadName: "Priya", teamName: "Night Owls", code: "482913", minutes: 10 }),
	inviteEmail({ publicUrl: u, leadName: "Priya", teamName: "Night Owls", teamCode: "DF-07" }),
	smtpTestEmail({ publicUrl: u, sentAt: "1 Dec 2026" }),
];

describe("email templates", () => {
	it("have subject, html and text, with no em dashes", () => {
		for (const m of all) {
			expect(m.subject && m.html && m.text).toBeTruthy();
			expect(m.subject + m.html + m.text).not.toContain("—");
		}
	});
	it("escape names so team data cannot inject HTML", () => {
		const m = inviteEmail({ publicUrl: u, leadName: "<script>x</script>", teamName: 'A"><img src=x>', teamCode: "DF-01" });
		expect(m.html).not.toContain("<script>x</script>");
		expect(m.html).not.toContain('"><img src=x>');
	});
	it("put the code in the OTP subject and body", () => {
		expect(all[0]!.subject).toContain("482913");
		expect(all[0]!.html).toContain("482913");
		expect(all[0]!.text).toContain("482913");
	});
});
