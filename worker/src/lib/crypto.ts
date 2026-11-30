const enc = new TextEncoder();

export const hex = (buf: ArrayBuffer | Uint8Array) =>
	Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256(value: string): Promise<string> {
	return hex(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}

export function randomToken(bytes = 32): string {
	return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function randomDigits(length: number): string {
	const out: string[] = [];
	const buf = new Uint32Array(length);
	crypto.getRandomValues(buf);
	for (const n of buf) out.push(String(n % 10));
	return out.join("");
}

export function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

const PBKDF2_ITERATIONS = 100_000;

/** Password hash in the form pbkdf2$<iterations>$<salt-hex>$<hash-hex>. */
export async function hashPassword(password: string): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const bits = await derive(password, salt, PBKDF2_ITERATIONS);
	return `pbkdf2$${PBKDF2_ITERATIONS}$${hex(salt)}$${hex(bits)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	const [scheme, iter, saltHex, hashHex] = stored.split("$");
	if (scheme !== "pbkdf2" || !iter || !saltHex || !hashHex) return false;
	const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
	const bits = await derive(password, salt, Number(iter));
	return timingSafeEqual(hex(bits), hashHex);
}

async function derive(password: string, salt: Uint8Array, iterations: number) {
	const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
	return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
	const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	return hex(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}
