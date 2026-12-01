/**
 * DOOMFORGE email templates (HTML + plain-text fallback).
 *
 * Email-client safe: table layout, inline styles only, no web fonts or scripts,
 * one hosted image (the DoomBot icon), 600px max width, readable when images are blocked.
 * Every dynamic value is HTML-escaped.
 */

export type Email = { subject: string; html: string; text: string };

const esc = (s: string) =>
	String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const C = {
	page: "#0b0f0d",
	card: "#ffffff",
	ink: "#0f1713",
	muted: "#5b6b64",
	line: "#e3e9e6",
	forge: "#12b871",
	forgeDark: "#0c8a54",
	band: "#050807",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";

function layout(o: { publicUrl: string; preheader: string; heading: string; body: string; footerNote: string }): string {
	const logo = `${o.publicUrl}/icon-192.png`;
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>${esc(o.heading)}</title></head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;">
<tr><td align="center" style="padding:24px 10px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border:1px solid ${C.line};border-radius:12px;border-collapse:separate;">
    <tr><td style="background:${C.band};border-radius:12px 12px 0 0;padding:20px 22px;border-bottom:3px solid ${C.forge};">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="padding-right:12px;"><img src="${logo}" width="40" height="40" alt="DoomBot" style="display:block;border:0;border-radius:9px;"></td>
        <td style="font-family:${FONT};">
          <div style="color:#ffffff;font-size:18px;font-weight:800;letter-spacing:3px;">DOOMFORGE</div>
          <div style="color:${C.forge};font-size:10px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;">Engineering Arena · 180DC VITC</div>
        </td>
      </tr></table>
    </td></tr>
    <tr><td style="background:${C.card};padding:28px 22px 24px;font-family:${FONT};color:${C.ink};font-size:15px;line-height:1.6;">
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:${C.ink};">${esc(o.heading)}</h1>
      ${o.body}
    </td></tr>
    <tr><td style="background:#f4f7f5;border-radius:0 0 12px 12px;padding:16px 22px;font-family:${FONT};color:${C.muted};font-size:12px;line-height:1.6;border-top:1px solid ${C.line};">
      ${o.footerNote}<br>
      DOOMFORGE · 180 Degrees Consulting, VIT Chennai · <a href="${o.publicUrl}" style="color:${C.forgeDark};text-decoration:none;">${esc(o.publicUrl.replace(/^https?:\/\//, ""))}</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 14px;">${html}</p>`;
const button = (href: string, label: string) =>
	`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0;"><tr><td style="background:${C.forge};border-radius:8px;">
  <a href="${href}" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:700;color:#04140c;text-decoration:none;">${esc(label)}</a>
</td></tr></table>`;
const steps = (items: string[]) =>
	`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px;">${items
		.map(
			(t, i) => `<tr><td valign="top" style="padding:6px 12px 6px 0;"><div style="width:24px;height:24px;border-radius:12px;background:#e7f8ef;color:${C.forgeDark};font:700 12px/24px ${FONT};text-align:center;">${i + 1}</div></td>
<td style="padding:6px 0;font-size:14px;line-height:1.55;color:${C.ink};">${t}</td></tr>`,
		)
		.join("")}</table>`;

/** 1. One-time sign-in code for a team lead. */
export function otpEmail(o: { publicUrl: string; leadName: string; teamName: string; code: string; minutes: number }): Email {
	const html = layout({
		publicUrl: o.publicUrl,
		preheader: `Your sign-in code is ${o.code}. It expires in ${o.minutes} minutes.`,
		heading: "Your sign-in code",
		body:
			p(`Hi ${esc(o.leadName)},`) +
			p(`Use this code to sign in as team lead of <b>${esc(o.teamName)}</b>:`) +
			`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 20px;"><tr><td style="background:#f1faf5;border:1px solid #bfe9d3;border-radius:10px;padding:14px 20px;">
  <div style="font-family:${MONO};font-size:30px;font-weight:700;letter-spacing:6px;color:${C.ink};white-space:nowrap;">${esc(o.code)}</div>
</td></tr></table>` +
			p(`It expires in <b>${o.minutes} minutes</b> and works once.`) +
			p(`<span style="color:${C.muted};font-size:13px;">If you didn't try to sign in, you can ignore this email. No one can sign in without the code. Never share it, not even with organizers.</span>`),
		footerNote: "You received this because someone requested a DOOMFORGE sign-in code for this address.",
	});
	const text = `Hi ${o.leadName},

Your DOOMFORGE sign-in code for team ${o.teamName} is:

    ${o.code}

It expires in ${o.minutes} minutes and works once.
If you didn't try to sign in, ignore this email. Never share this code.

DOOMFORGE, 180 Degrees Consulting VIT Chennai
${o.publicUrl}`;
	return { subject: `${o.code} is your DOOMFORGE sign-in code`, html, text };
}

/** 2. Invitation sent to a team lead when the organizers register the team. */
export function inviteEmail(o: { publicUrl: string; leadName: string; teamName: string; teamCode: string }): Email {
	const login = `${o.publicUrl}/login`;
	const html = layout({
		publicUrl: o.publicUrl,
		preheader: `Team ${o.teamName} (${o.teamCode}) is registered. Sign in to choose your battleground.`,
		heading: "You're in. The forge is open.",
		body:
			p(`Hi ${esc(o.leadName)},`) +
			p(`Your team <b>${esc(o.teamName)}</b> is registered for DOOMFORGE and you're its team lead. Your team code is <span style="font-family:${MONO};font-weight:700;background:#f1faf5;border:1px solid #bfe9d3;border-radius:5px;padding:1px 6px;">${esc(o.teamCode)}</span>.`) +
			button(login, "Sign in as team lead") +
			p(`Sign in with <b>this email address</b>. We'll email you a one-time code each time. There's no password.`) +
			`<div style="margin:22px 0 6px;font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${C.muted};">After you sign in</div>` +
			steps([
				"<b>Choose your battleground:</b> pick one of the four challenge repositories. This choice is final.",
				"<b>Connect GitHub</b> so DoomBot can track your team's pull requests.",
				"<b>Invite your team:</b> under <i>Team access</i>, generate a temporary link and share it privately with your members.",
				"<b>Build and open PRs</b> using the pre-filled PR form. Submit exactly one PR as final from the dashboard.",
			]) +
			p(`<span style="color:${C.muted};font-size:13px;">Button not working? Open <a href="${login}" style="color:${C.forgeDark};">${esc(login)}</a></span>`),
		footerNote: "You received this because your team was shortlisted for DOOMFORGE by 180 Degrees Consulting VIT Chennai.",
	});
	const text = `Hi ${o.leadName},

Your team "${o.teamName}" is registered for DOOMFORGE (team code ${o.teamCode}), and you are the team lead.

Sign in: ${login}
Use this email address. We'll email you a one-time code each time. No password.

After you sign in:
1. Choose your battleground: one of the four challenge repositories. This choice is final.
2. Connect GitHub so DoomBot can track your team's pull requests.
3. Invite your team: under Team access, generate a temporary link and share it privately.
4. Build and open PRs using the pre-filled PR form. Submit exactly one PR as final.

DOOMFORGE, 180 Degrees Consulting VIT Chennai
${o.publicUrl}`;
	return { subject: `You're in: ${o.teamName} is registered for DOOMFORGE`, html, text };
}

/** 3. SMTP test sent from Super Admin → Settings. */
export function smtpTestEmail(o: { publicUrl: string; sentAt: string }): Email {
	const html = layout({
		publicUrl: o.publicUrl,
		preheader: "SpaceMail SMTP is working. Sign-in codes and invites will be delivered.",
		heading: "SMTP is working",
		body:
			p("This is a test email from the DOOMFORGE Super Admin console.") +
			`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 20px;width:100%;"><tr><td style="background:#f1faf5;border:1px solid #bfe9d3;border-radius:10px;padding:14px 18px;font-size:14px;">
  <b style="color:${C.forgeDark};">✓ Delivered</b> through SpaceMail SMTP<br><span style="color:${C.muted};">Sent ${esc(o.sentAt)}</span>
</td></tr></table>` +
			p("Sign-in codes and team invites will be delivered the same way. Check that this message landed in the inbox, not spam."),
		footerNote: "You received this because an organizer sent a test from the DOOMFORGE Super Admin console.",
	});
	const text = `This is a test email from the DOOMFORGE Super Admin console.

Delivered through SpaceMail SMTP. Sent ${o.sentAt}.
Sign-in codes and team invites will be delivered the same way.

DOOMFORGE, 180 Degrees Consulting VIT Chennai
${o.publicUrl}`;
	return { subject: "DOOMFORGE SMTP test", html, text };
}
