import type { IDataObject, IHttpRequestOptions } from 'n8n-workflow';

export const TOKEN_URL = 'https://api.avito.ru/token';
/** Avito access tokens live 24 hours; used when the answer does not say. */
const DEFAULT_LIFETIME_S = 86_400;

export interface MintedToken {
	accessToken: string;
	/** Epoch milliseconds when the token expires. */
	expiresAt: number;
}

export type HttpRequest = (options: IHttpRequestOptions) => Promise<unknown>;

/** Thrown when Avito refuses to issue a token; the message is safe to show. */
export class TokenError extends Error {}

function answerOf(raw: unknown): IDataObject {
	if (raw && typeof raw === 'object' && 'body' in (raw as IDataObject)) {
		return answerOf((raw as IDataObject).body);
	}
	if (typeof raw === 'string') {
		try {
			return JSON.parse(raw) as IDataObject;
		} catch {
			return { error: raw.slice(0, 200) };
		}
	}
	return (raw ?? {}) as IDataObject;
}

/**
 * An access token for the account of a Client ID and Client Secret (client credentials grant).
 * Avito answers wrong keys with HTTP 200 and `{ error, error_description }`, so the answer is
 * checked, not the status.
 */
export async function fetchToken(
	request: HttpRequest,
	clientId: string,
	clientSecret: string,
	now = Date.now(),
): Promise<MintedToken> {
	const id = String(clientId ?? '').trim();
	const secret = String(clientSecret ?? '').trim();
	if (!id || !secret) throw new TokenError('Enter the Client ID and Client Secret of the Avito account.');
	const raw = await request({
		method: 'POST',
		url: TOKEN_URL,
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'client_credentials',
			client_id: id,
			client_secret: secret,
		}).toString(),
		json: false,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		timeout: 30_000,
	});
	const status = Number((raw as IDataObject | undefined)?.statusCode ?? 200);
	const answer = answerOf(raw);
	const token = typeof answer.access_token === 'string' ? answer.access_token : '';
	if (!token) {
		if (answer.error || status === 400 || status === 401 || status === 403) {
			throw new TokenError(
				'Avito does not accept this Client ID and Client Secret. Copy them again from Avito → Integrations and API (avito.ru/professionals/api).',
			);
		}
		if (status === 429) throw new TokenError('Avito rate limit reached while getting an access token. Retry in a minute.');
		throw new TokenError(`Avito did not issue an access token (HTTP ${status}).`);
	}
	const lifetime = Number(answer.expires_in);
	const seconds = Number.isFinite(lifetime) && lifetime > 0 ? lifetime : DEFAULT_LIFETIME_S;
	return { accessToken: token, expiresAt: now + seconds * 1000 };
}
