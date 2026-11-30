import { connect } from "cloudflare:sockets";
import type { Env } from "../env";

/** Minimal SpaceMail SMTP client (implicit TLS on 465, AUTH LOGIN). */

const STEP_TIMEOUT_MS = 8_000;

const b64 = (value: string) => {
	let binary = "";
	for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
	return btoa(binary);
};

const withTimeout = <T>(p: Promise<T>, ms = STEP_TIMEOUT_MS) => {
	let t: ReturnType<typeof setTimeout> | null = null;
	return Promise.race([p, new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error("SMTP timeout")), ms)))]).finally(() => { if (t !== null) clearTimeout(t); });
};

export class MailError extends Error {}

export async function sendMail(env: Env, to: string, subject: string, body: string): Promise<void> {
	if (!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(to)) throw new MailError("Invalid recipient");
	if (/[\r\n]/.test(subject)) throw new MailError("Invalid subject");
	const user = env.SMTP_USER ?? env.MAIL_FROM;
	if (!env.SMTP_PASSWORD) throw new MailError("SMTP_PASSWORD is not configured");

	const socket = connect({ hostname: env.SMTP_HOST, port: Number(env.SMTP_PORT) }, { secureTransport: "on", allowHalfOpen: false });
	const reader = socket.readable.getReader();
	const writer = socket.writable.getWriter();
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	let buffered = "";

	const reply = async (): Promise<number> => {
		while (true) {
			const end = buffered.indexOf("\n");
			if (end < 0) {
				const part = await withTimeout(reader.read());
				if (part.done) throw new MailError("SMTP disconnected");
				buffered += decoder.decode(part.value, { stream: true });
				continue;
			}
			const line = buffered.slice(0, end).replace(/\r$/, "");
			buffered = buffered.slice(end + 1);
			const m = /^(\d{3})([ -])/.exec(line);
			if (!m) throw new MailError("Bad SMTP reply");
			if (m[2] === " ") return Number(m[1]);
		}
	};
	const cmd = async (line: string, ok: number[]) => {
		await withTimeout(writer.write(encoder.encode(line + "\r\n")));
		const code = await reply();
		if (!ok.includes(code)) throw new MailError(`SMTP rejected (${code})`);
	};

	try {
		await withTimeout(socket.opened);
		if ((await reply()) !== 220) throw new MailError("SMTP greeting failed");
		await cmd("EHLO doomforge.180dcvitc.org", [250]);
		await cmd("AUTH LOGIN", [334]);
		await cmd(b64(user), [334]);
		await cmd(b64(env.SMTP_PASSWORD), [235]);
		await cmd(`MAIL FROM:<${env.MAIL_FROM}>`, [250]);
		await cmd(`RCPT TO:<${to}>`, [250, 251]);
		await cmd("DATA", [354]);
		const encodedSubject = /^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${b64(subject)}?=`;
		const message = [
			`From: DOOMFORGE <${env.MAIL_FROM}>`,
			`To: <${to}>`,
			`Subject: ${encodedSubject}`,
			`Date: ${new Date().toUTCString()}`,
			"MIME-Version: 1.0",
			"Content-Type: text/plain; charset=UTF-8",
			"Content-Transfer-Encoding: 8bit",
			"",
			body.replace(/\r?\n/g, "\r\n").replace(/^\./gm, ".."),
			".",
		].join("\r\n");
		await cmd(message, [250]);
		await cmd("QUIT", [221]).catch(() => undefined);
	} finally {
		await reader.cancel().catch(() => undefined);
		await writer.close().catch(() => undefined);
		socket.close().catch(() => undefined);
	}
}
