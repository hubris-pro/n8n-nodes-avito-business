import { constants, createHmac, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import type { IDataObject, IWebhookFunctions } from 'n8n-workflow';
import { avitoBody } from '../../shared/api';

export const newSecret = () => randomBytes(24).toString('hex');

export function headerValue(headers: IDataObject | undefined, name: string): string | undefined {
	const key = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === name);
	const value = key === undefined ? undefined : (headers as IDataObject)[key];
	if (value === undefined || value === null) return undefined;
	return Array.isArray(value) ? String(value[0]) : String(value);
}

/** Constant-time comparison of a received secret with the kept one. */
export function sameSecret(received: string | undefined, kept: string): boolean {
	if (received === undefined) return false;
	const a = Buffer.from(received);
	const b = Buffer.from(kept);
	return a.length === b.length && timingSafeEqual(a, b);
}

/** The bytes Avito signed: n8n keeps them as `rawBody`; the parsed body is the last resort. */
export function rawBodyOf(req: unknown, body: unknown): Buffer {
	const raw = (req as { rawBody?: unknown }).rawBody;
	if (Buffer.isBuffer(raw)) return raw;
	if (typeof raw === 'string') return Buffer.from(raw);
	return Buffer.from(JSON.stringify(body ?? {}));
}

/** Safe Deal: hex HMAC-SHA256 of the body with the secret Avito gave at subscription. */
export function hmacSignatureValid(raw: Buffer, secret: string, signature: string | undefined): boolean {
	if (!signature || !/^[0-9a-f]+$/i.test(signature)) return false;
	const expected = createHmac('sha256', Buffer.from(secret, 'utf8')).update(raw).digest('hex');
	return sameSecret(signature.toLowerCase(), expected);
}

/** RSA-PSS (SHA-256, MGF1 SHA-256, salt 32) signature of the body, Base64 in the header. */
export function rsaPssValid(raw: Buffer, publicKey: string, signature: string | undefined): boolean {
	if (!signature) return false;
	try {
		return verify(
			'sha256',
			raw,
			{ key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
			Buffer.from(signature, 'base64'),
		);
	} catch {
		return false;
	}
}

interface CachedKey {
	key: string;
	expiresAt: number;
	fetchedAt: number;
}

/** Public keys of car service webhooks, by node, kept as long as Avito allows (`ttl`). */
const carServiceKeys = new Map<string, CachedKey>();
/** A refused signature renews the key at most this often, so forged requests cannot flood Avito. */
const MIN_RENEW_MS = 60_000;

export function clearCarServiceKeys(): void {
	carServiceKeys.clear();
}

async function fetchKey(ctx: IWebhookFunctions, cacheKey: string): Promise<string | undefined> {
	const answer = await avitoBody<IDataObject>(ctx, {
		method: 'GET',
		path: '/carservice/v1/bookings/sub/cert',
		retry: false,
	});
	const key = typeof answer.public_key === 'string' ? answer.public_key : undefined;
	const ttl = Number(answer.ttl);
	const now = Date.now();
	if (key && Number.isFinite(ttl) && ttl > 0) {
		carServiceKeys.set(cacheKey, { key, expiresAt: now + ttl * 1000, fetchedAt: now });
	} else {
		carServiceKeys.delete(cacheKey);
	}
	return key;
}

/**
 * Checks a car service notification with Avito's public key; a refused signature renews the key
 * once and checks again, as Avito advises.
 */
export async function carServiceSignatureValid(
	ctx: IWebhookFunctions,
	raw: Buffer,
	signature: string | undefined,
): Promise<boolean> {
	if (!signature) return false;
	const cacheKey = `${ctx.getWorkflow().id}:${ctx.getNode().id}`;
	const cached = carServiceKeys.get(cacheKey);
	const now = Date.now();
	if (cached && cached.expiresAt > now && rsaPssValid(raw, cached.key, signature)) return true;
	if (cached && cached.expiresAt > now && now - cached.fetchedAt < MIN_RENEW_MS) return false;
	try {
		const key = await fetchKey(ctx, cacheKey);
		return !!key && rsaPssValid(raw, key, signature);
	} catch {
		// Without the key the notification cannot be trusted: Avito delivers it again later.
		return false;
	}
}
