import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IPollFunctions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';
import { describeAvitoError, errorHint, isObj, isTokenError, parseBody } from './errors';
import type { QueryValue } from './request';
import { queryString } from './request';
import { fetchToken } from './token';

export type AvitoContext =
	| IExecuteFunctions
	| IPollFunctions
	| IHookFunctions
	| ILoadOptionsFunctions
	| IWebhookFunctions;

export const CREDENTIAL = 'avitoApi';
export const BASE_URL = 'https://api.avito.ru';
const REQUEST_TIMEOUT_MS = 120_000;

/** Longest wait a 429 answer may ask for before the node gives up and reports it. */
export const MAX_RATE_LIMIT_WAIT_S = 60;
/** Pauses before the retries of a 429, growing to a minute: some limits count per minute. */
export const RATE_LIMIT_BACKOFF_S = [1, 2, 4, 8, 15, 30, 60];
/** Pauses before the retries of a request that only reads and failed with 5xx. */
export const SERVER_ERROR_DELAYS_MS = [1000, 3000];

export interface AvitoRequest {
	method?: IHttpRequestMethods;
	/** Path with every parameter filled in, e.g. "/core/v1/accounts/123/balance/". */
	path: string;
	query?: Record<string, QueryValue>;
	headers?: Record<string, string>;
	body?: IDataObject | IDataObject[] | FormData;
	/** The request changes data: never repeated after a server error. */
	write?: boolean;
	/** The answer is a file: the body comes back as a Buffer. */
	binary?: boolean;
	/** False in triggers: no waiting on 429 (a short repeat after a server error still happens). */
	retry?: boolean;
	/** OAuth scopes that open the method, used in error texts. */
	scopes?: string[];
	/** Tariff or subscription the method needs, used in error texts. */
	tariff?: string;
	/** Other access the method needs, used in error texts. */
	access?: string;
	/** Text added to rate-limit errors, e.g. advice about the poll interval. */
	rateLimitHint?: string;
	itemIndex?: number;
}

export interface AvitoResponse<T = unknown> {
	statusCode: number;
	headers: IDataObject;
	body: T;
}

interface FullResponse {
	statusCode: number;
	headers?: IDataObject;
	body: unknown;
}

export function header(headers: IDataObject | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
	const value = key === undefined ? undefined : headers[key];
	if (value === undefined || value === null) return undefined;
	return Array.isArray(value) ? String(value[0]) : String(value);
}

/** Seconds from `Retry-After` (number of seconds or an HTTP date). */
export function retryAfterSeconds(
	headers: IDataObject | undefined,
	now = Date.now(),
): number | undefined {
	const raw = header(headers, 'retry-after');
	if (raw === undefined) return undefined;
	const seconds = Number(raw);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds;
	const date = Date.parse(raw);
	return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000));
}

function toJson(body: unknown): JsonObject {
	const parsed = parseBody(body);
	if (isObj(parsed)) return parsed as JsonObject;
	return { body: parsed === undefined ? '' : String(parsed) } as JsonObject;
}

const routeOf = (request: Pick<AvitoRequest, 'method' | 'path'>) =>
	`${request.method ?? 'GET'} ${request.path}`;

export function apiError(
	ctx: AvitoContext,
	request: Pick<
		AvitoRequest,
		'method' | 'path' | 'scopes' | 'tariff' | 'access' | 'itemIndex'
	>,
	statusCode: number,
	body: unknown,
): NodeApiError {
	const info = describeAvitoError(body);
	const message = info.message
		? `Avito (${routeOf(request)}): ${info.message}`
		: `Avito (${routeOf(request)}) answered with HTTP ${statusCode}`;
	const description = [
		...info.details,
		errorHint({
			statusCode,
			message: info.message,
			scopes: request.scopes,
			tariff: request.tariff,
			access: request.access,
		}),
	]
		.filter(Boolean)
		.join('\n');
	return new NodeApiError(ctx.getNode(), toJson(body), {
		message,
		// Without a description n8n repeats Avito's message under the title.
		description: description || `Avito answered with HTTP ${statusCode}.`,
		httpCode: String(statusCode),
		itemIndex: request.itemIndex,
	});
}

function rateLimitError(
	ctx: AvitoContext,
	request: AvitoRequest,
	response: FullResponse,
): NodeApiError {
	const wait = retryAfterSeconds(response.headers);
	const when =
		wait === undefined
			? 'Retry later.'
			: `Retry in ${Math.ceil(wait)} s${wait >= 60 ? ` (≈ ${Math.ceil(wait / 60)} min)` : ''}.`;
	const info = describeAvitoError(response.body);
	const description = [
		info.message,
		...info.details,
		'Avito limits the number of requests per minute for each method and each account.',
		request.rateLimitHint,
	]
		.filter(Boolean)
		.join('\n');
	return new NodeApiError(ctx.getNode(), toJson(response.body), {
		message: `Avito rate limit reached for ${routeOf(request)}. ${when}`,
		description,
		httpCode: '429',
		itemIndex: request.itemIndex,
	});
}

function httpOptions(request: AvitoRequest): IHttpRequestOptions {
	const method = request.method ?? 'GET';
	const isForm = typeof FormData !== 'undefined' && request.body instanceof FormData;
	// A body only when the method has one; a few Avito GET methods take a JSON body too.
	const hasBody = request.body !== undefined;
	return {
		method,
		url: `${BASE_URL}${request.path}${queryString(request.query ?? {})}`,
		headers: {
			Accept: request.binary ? '*/*' : 'application/json',
			// Some Avito gateways refuse a request without it, even a GET without a body.
			...(isForm ? {} : { 'Content-Type': 'application/json' }),
			...(request.headers ?? {}),
		},
		json: !request.binary && !isForm,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		timeout: REQUEST_TIMEOUT_MS,
		// JSON goes as text: n8n drops an empty object body, and Avito answers "EOF" without one.
		...(hasBody ? { body: isForm ? request.body : JSON.stringify(request.body) } : {}),
		...(request.binary ? { encoding: 'arraybuffer' as const } : {}),
	};
}

/**
 * Credential fields the node reads. The access token is the one n8n stored with the credential;
 * the node gets its own when n8n cannot renew the stored one.
 */
interface AvitoCredentials {
	clientId: string;
	clientSecret: string;
	accessToken?: string;
}

/** Access tokens the node got itself, by Client ID, for n8n versions that do not renew on 403. */
const ownTokens = new Map<string, { token: string; expiresAt: number; stale?: string }>();

/** Forget the tokens the node got itself (tests). */
export function clearOwnTokens(): void {
	ownTokens.clear();
}

async function ownToken(ctx: AvitoContext, credentials: AvitoCredentials, renew: boolean) {
	const cached = ownTokens.get(credentials.clientId);
	if (!renew && cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
	const minted = await fetchToken(
		async (options) => await ctx.helpers.httpRequest(options),
		credentials.clientId,
		credentials.clientSecret,
	);
	ownTokens.set(credentials.clientId, {
		token: minted.accessToken,
		expiresAt: minted.expiresAt,
		stale: credentials.accessToken,
	});
	return minted.accessToken;
}

async function sendWithCredential(
	ctx: AvitoContext,
	request: AvitoRequest,
	forceRenewOn403: boolean,
): Promise<FullResponse> {
	try {
		return (await ctx.helpers.httpRequestWithAuthentication.call(
			ctx,
			CREDENTIAL,
			httpOptions(request),
			{
				// Avito answers 403 "invalid access token" when the token expired (it lives 24 hours).
				preAuthenticationRetryStatusCode: [401, 403],
				skipPreAuthenticationRetryWhileTokenIsFresh: !forceRenewOn403,
			},
		)) as FullResponse;
	} catch (error) {
		throw new NodeApiError(ctx.getNode(), error as JsonObject, { itemIndex: request.itemIndex });
	}
}

async function sendWithToken(
	ctx: AvitoContext,
	request: AvitoRequest,
	token: string,
): Promise<FullResponse> {
	const options = httpOptions(request);
	options.headers = { ...options.headers, Authorization: `Bearer ${token}` };
	try {
		return (await ctx.helpers.httpRequest(options)) as FullResponse;
	} catch (error) {
		throw new NodeApiError(ctx.getNode(), error as JsonObject, { itemIndex: request.itemIndex });
	}
}

/**
 * One attempt of a request with a working access token. The token n8n stored with the credential
 * is used first; Avito answers 403 when it expired, and n8n renews it on 403 only since late 2026,
 * so on older versions the node gets a token itself and keeps it in memory.
 */
async function send(ctx: AvitoContext, request: AvitoRequest): Promise<FullResponse> {
	const credentials = (await ctx.getCredentials(CREDENTIAL)) as unknown as AvitoCredentials;
	const own = ownTokens.get(credentials.clientId);
	if (own && own.stale === credentials.accessToken && own.expiresAt > Date.now() + 60_000) {
		// This n8n keeps an expired token: go on with the node's own.
		const response = await sendWithToken(ctx, request, own.token);
		if (!isTokenError(response.statusCode, response.body)) return response;
		return await sendWithToken(ctx, request, await ownToken(ctx, credentials, true));
	}
	let response = await sendWithCredential(ctx, request, false);
	if (!isTokenError(response.statusCode, response.body)) return response;
	// The token was revoked before its time, or n8n does not know the 403 option: renew it.
	response = await sendWithCredential(ctx, request, true);
	if (!isTokenError(response.statusCode, response.body)) return response;
	return await sendWithToken(ctx, request, await ownToken(ctx, credentials, true));
}

/**
 * Call an Avito API method:
 * - 429: waits and repeats with growing pauses up to a minute (Retry-After when Avito sends it);
 *   fails at once when Avito asks to wait longer than a minute;
 * - 5xx: repeated twice (after 1 and 3 s) for requests that only read, also in triggers;
 * - an expired access token: renewed and the request sent again;
 * - other errors: a NodeApiError with Avito's text and advice on what to do.
 */
export async function avitoRequest<T = unknown>(
	ctx: AvitoContext,
	request: AvitoRequest,
): Promise<AvitoResponse<T>> {
	const retry = request.retry !== false;
	let rateLimitRetries = 0;
	let serverRetries = 0;
	for (;;) {
		const response = await send(ctx, request);
		const status = response.statusCode;
		if (status === 429) {
			const asked = retryAfterSeconds(response.headers);
			if (
				retry &&
				(asked === undefined || asked <= MAX_RATE_LIMIT_WAIT_S) &&
				rateLimitRetries < RATE_LIMIT_BACKOFF_S.length
			) {
				const backoff = RATE_LIMIT_BACKOFF_S[rateLimitRetries];
				rateLimitRetries++;
				await sleep(Math.max(asked ?? 0, backoff) * 1000);
				continue;
			}
			throw rateLimitError(ctx, request, response);
		}
		if (status >= 500) {
			// Avito's gateways answer 502/504 now and then; a read is repeated after 1 and 3 s, also in triggers.
			if (!request.write && serverRetries < SERVER_ERROR_DELAYS_MS.length) {
				await sleep(SERVER_ERROR_DELAYS_MS[serverRetries]);
				serverRetries++;
				continue;
			}
			throw apiError(ctx, request, status, response.body);
		}
		if (status >= 400) throw apiError(ctx, request, status, response.body);
		const embedded = request.binary ? undefined : embeddedError(parseBody(response.body));
		if (embedded) throw apiError(ctx, request, embedded, response.body);
		return {
			statusCode: status,
			headers: response.headers ?? {},
			body: (request.binary ? response.body : parseBody(response.body)) as T,
		};
	}
}

/**
 * Avito answers some refusals with HTTP 200 and `{ error: { code, message } }` (or the same inside
 * `result` with `success: false`). Such an answer is an error: the status to report, or undefined.
 * Code 0 means no error; per-item results inside lists stay data.
 */
export function embeddedError(body: unknown): number | undefined {
	if (!isObj(body)) return undefined;
	const holder = isObj(body.result) && body.result.success === false ? body.result : body;
	const error = holder.error;
	if (!isObj(error)) return undefined;
	const message = typeof error.message === 'string' ? error.message.trim() : '';
	const code = Number(error.code);
	if (!message || code === 0) return undefined;
	// Only an answer that carries nothing but the error (and an empty result flag).
	const others = Object.keys(body).filter((k) => k !== 'error' && k !== 'result');
	if (others.length) return undefined;
	if (code >= 400 && code < 600) return code;
	return /не найден|not found/i.test(message) ? 404 : 400;
}

/** Shortcut for the body of a successful answer. */
export async function avitoBody<T = IDataObject>(
	ctx: AvitoContext,
	request: AvitoRequest,
): Promise<T> {
	return (await avitoRequest<T>(ctx, request)).body;
}

/** IDs of the accounts the credentials belong to, by Client ID: one lookup per process. */
const accountIds = new Map<string, number>();

/** The ID of the Avito account of the credential (GET /core/v1/accounts/self). */
export async function selfAccountId(ctx: AvitoContext, itemIndex?: number): Promise<number> {
	const credentials = (await ctx.getCredentials(CREDENTIAL)) as unknown as AvitoCredentials;
	const known = accountIds.get(credentials.clientId);
	if (known !== undefined) return known;
	const self = await avitoBody<IDataObject>(ctx, {
		method: 'GET',
		path: '/core/v1/accounts/self',
		itemIndex,
	});
	const id = Number(self.id);
	if (!Number.isFinite(id) || id <= 0) {
		throw apiError(ctx, { method: 'GET', path: '/core/v1/accounts/self', itemIndex }, 200, {
			message: 'Avito returned no account ID',
		});
	}
	accountIds.set(credentials.clientId, id);
	return id;
}

/** Forget the account IDs (tests). */
export function clearAccountIds(): void {
	accountIds.clear();
}

export { describeAvitoError };
