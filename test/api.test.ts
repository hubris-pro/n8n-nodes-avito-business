import type { NodeApiError } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	avitoBody,
	avitoRequest,
	clearAccountIds,
	clearOwnTokens,
	RATE_LIMIT_BACKOFF_S,
	retryAfterSeconds,
	selfAccountId,
	embeddedError,
} from '../nodes/shared/api';
import { TokenError } from '../nodes/shared/token';
import { EXPIRED, fakeContext, type FakeOptions, type FakeResponse } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

beforeEach(() => {
	vi.mocked(sleep).mockClear();
	clearAccountIds();
	clearOwnTokens();
});

afterEach(() => {
	vi.useRealTimers();
});

/** Answers one scripted response per request, the last one repeats. */
function scripted(responses: FakeResponse[], options: FakeOptions = {}) {
	let n = 0;
	return fakeContext({}, () => responses[Math.min(n++, responses.length - 1)], options);
}

const ok = (body: unknown = { ok: true }): FakeResponse => ({ statusCode: 200, body });
const tooMany = (headers: Record<string, string> = {}): FakeResponse => ({
	statusCode: 429,
	headers,
	body: { message: 'Too many requests' },
});

const fail = async (promise: Promise<unknown>): Promise<NodeApiError> => {
	try {
		await promise;
	} catch (error) {
		return error as NodeApiError;
	}
	throw new Error('expected the request to fail');
};

const sleeps = () => vi.mocked(sleep).mock.calls.map((c) => c[0]);

describe('avitoRequest success', () => {
	it('sends a JSON POST through the credential and parses the answer', async () => {
		const { ctx, calls } = scripted([{ statusCode: 200, body: '{"result":[1]}' }]);

		const response = await avitoRequest(ctx, { method: 'POST', path: '/v1/x', body: { a: 1 } });

		expect(response.body).toEqual({ result: [1] });
		expect(calls[0]).toMatchObject({
			via: 'credential',
			credential: 'avitoApi',
			method: 'POST',
			url: 'https://api.avito.ru/v1/x',
			body: { a: 1 },
		});
		expect(calls[0].headers).toMatchObject({ 'Content-Type': 'application/json' });
	});

	it('appends the query to the URL and repeats the key of a list', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { path: '/v1/x', query: { a: 1, ids: [5, 6] } });

		expect(calls[0].url).toBe('https://api.avito.ru/v1/x?a=1&ids=5&ids=6');
		expect(calls[0].query).toEqual({ a: '1', ids: ['5', '6'] });
	});

	it('sends the JSON body of a GET when the method has one, as some Avito methods do', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { path: '/v1/x', body: { a: 1 } });

		expect(calls[0].body).toEqual({ a: 1 });
	});

	it('sends the JSON content type even without a body, as some Avito gateways require it', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { method: 'DELETE', path: '/v1/x' });

		expect(calls[0].options.body).toBeUndefined();
		expect(calls[0].headers).toHaveProperty('Content-Type', 'application/json');
	});

	it('sends an empty JSON object as text, so n8n does not drop it', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { method: 'POST', path: '/v1/x', body: {} });

		expect(calls[0].options.body).toBe('{}');
	});

	it('sends no JSON content type for a multipart body', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { method: 'POST', path: '/v1/x', body: new FormData() });

		expect(calls[0].headers).not.toHaveProperty('Content-Type');
		expect(calls[0].options.json).toBe(false);
	});

	it('adds the headers of the request', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { path: '/v1/x', headers: { 'X-Source': 'n8n' } });

		expect(calls[0].headers).toMatchObject({ 'X-Source': 'n8n', Accept: 'application/json' });
	});

	it('asks for a buffer and any type for a file answer, and returns the body as it is', async () => {
		const bytes = Buffer.from('%PDF');
		const { ctx, calls } = scripted([{ body: bytes }]);

		const response = await avitoRequest(ctx, { path: '/v1/file', binary: true });

		expect(response.body).toBe(bytes);
		expect(calls[0].options.encoding).toBe('arraybuffer');
		expect(calls[0].headers).toMatchObject({ Accept: '*/*' });
	});

	it('avitoBody returns only the body', async () => {
		const { ctx } = scripted([ok({ a: 1 })]);

		expect(await avitoBody(ctx, { path: '/v1/x' })).toEqual({ a: 1 });
	});

	it('does not touch the node token while the credential works', async () => {
		const { ctx, helpers, tokenCalls } = scripted([ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(helpers.httpRequest).not.toHaveBeenCalled();
		expect(tokenCalls).toEqual([]);
	});
});

describe('avitoRequest rate limit', () => {
	it('waits the backoff and tries again on 429', async () => {
		const { ctx, calls } = scripted([tooMany(), ok({ ok: 1 })]);

		const response = await avitoRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ ok: 1 });
		expect(calls).toHaveLength(2);
		expect(sleeps()).toEqual([1000]);
	});

	it('grows the pauses along the backoff table', async () => {
		const { ctx } = scripted([tooMany(), tooMany(), tooMany(), tooMany(), ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(sleeps()).toEqual([1000, 2000, 4000, 8000]);
	});

	it('waits for a Retry-After that is longer than the backoff step', async () => {
		const { ctx } = scripted([tooMany({ 'Retry-After': '5' }), ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(sleeps()).toEqual([5000]);
	});

	it('keeps the backoff step when Retry-After is shorter', async () => {
		const { ctx } = scripted([tooMany(), tooMany({ 'retry-after': '1' }), ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(sleeps()).toEqual([1000, 2000]);
	});

	it('fails at once when Avito asks to wait more than a minute', async () => {
		const { ctx, calls } = scripted([tooMany({ 'Retry-After': '90' })]);

		const error = await fail(avitoRequest(ctx, { path: '/v1/x' }));

		expect(calls).toHaveLength(1);
		expect(sleeps()).toEqual([]);
		expect(error.httpCode).toBe('429');
		expect(error.message).toContain('Retry in 90 s');
	});

	it('waits for a Retry-After of exactly a minute', async () => {
		const { ctx } = scripted([tooMany({ 'Retry-After': '60' }), ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(sleeps()).toEqual([60_000]);
	});

	it('gives up after the last backoff step', async () => {
		const { ctx, calls } = scripted([tooMany()]);

		const error = await fail(avitoRequest(ctx, { path: '/v1/x' }));

		expect(calls).toHaveLength(RATE_LIMIT_BACKOFF_S.length + 1);
		expect(sleeps()).toEqual(RATE_LIMIT_BACKOFF_S.map((s) => s * 1000));
		expect(error.httpCode).toBe('429');
	});

	it('does not wait and fails at once when retry is off', async () => {
		const { ctx, calls } = scripted([tooMany()]);

		const error = await fail(avitoRequest(ctx, { path: '/v1/x', retry: false, rateLimitHint: 'Poll less.' }));

		expect(calls).toHaveLength(1);
		expect(sleeps()).toEqual([]);
		expect(error.description).toContain('Poll less.');
	});
});

describe('avitoRequest server errors', () => {
	it('repeats a read twice after 1 and 3 seconds', async () => {
		const { ctx, calls } = scripted([{ statusCode: 502, body: 'bad gateway' }, { statusCode: 503, body: '' }, ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(calls).toHaveLength(3);
		expect(sleeps()).toEqual([1000, 3000]);
	});

	it('reports the error after two repeats of a read', async () => {
		const { ctx, calls } = scripted([{ statusCode: 500, body: { message: 'boom' } }]);

		const error = await fail(avitoRequest(ctx, { path: '/v1/x' }));

		expect(calls).toHaveLength(3);
		expect(error.message).toBe('Avito (GET /v1/x): boom');
		expect(error.httpCode).toBe('500');
	});

	it('does not repeat a write', async () => {
		const { ctx, calls } = scripted([{ statusCode: 500, body: { message: 'boom' } }]);

		await fail(avitoRequest(ctx, { method: 'POST', path: '/v1/x', body: {}, write: true }));

		expect(calls).toHaveLength(1);
		expect(sleeps()).toEqual([]);
	});

	it('repeats a read after a server error also when waiting on 429 is off (triggers)', async () => {
		const { ctx, calls } = scripted([{ statusCode: 504, body: '' }, ok()]);

		await avitoRequest(ctx, { path: '/v1/x', retry: false });

		expect(calls).toHaveLength(2);
	});
});

describe('avitoRequest errors', () => {
	it('turns a 4xx answer into an error with Avito text and advice', async () => {
		const { ctx, calls } = scripted([{ statusCode: 404, body: { error: { code: 404, message: 'Item not found' } } }]);

		const error = await fail(avitoRequest(ctx, { path: '/v1/items/1' }));

		expect(calls).toHaveLength(1);
		expect(error.message).toBe('Avito (GET /v1/items/1): Item not found');
		expect(error.httpCode).toBe('404');
		expect(error.description).toContain('Not found');
	});

	it('names the tariff and the scope in the advice for a 403', async () => {
		const { ctx } = scripted([{ statusCode: 403, body: { message: 'Forbidden' } }]);

		const error = await fail(
			avitoRequest(ctx, { path: '/v1/x', tariff: 'Maximum tariff', scopes: ['items:info'] }),
		);

		expect(error.description).toContain('the Maximum tariff');
		expect(error.description).toContain('the scope items:info');
	});

	it('reports the HTTP status when the answer has no text', async () => {
		const { ctx } = scripted([{ statusCode: 400, body: '' }]);

		const error = await fail(avitoRequest(ctx, { method: 'POST', path: '/v1/x' }));

		expect(error.message).toBe('Avito (POST /v1/x) answered with HTTP 400');
	});

	it('wraps an error thrown by the HTTP helper', async () => {
		const { ctx } = fakeContext({}, () => {
			throw new Error('socket hang up');
		});

		const error = await fail(avitoRequest(ctx, { path: '/v1/x' }));

		expect(error.name).toBe('NodeApiError');
	});
});

describe('avitoRequest token renewal', () => {
	it('asks n8n to retry 401 and 403 only while the stored token is not fresh', async () => {
		const { ctx, calls } = scripted([ok()]);

		await avitoRequest(ctx, { path: '/v1/x' });

		expect(calls[0].additional).toEqual({
			preAuthenticationRetryStatusCode: [401, 403],
			skipPreAuthenticationRetryWhileTokenIsFresh: true,
		});
	});

	it('repeats once with forced renewal when Avito answers 403 invalid access token', async () => {
		const { ctx, calls, tokenCalls } = scripted([EXPIRED, ok({ done: 1 })]);

		const response = await avitoRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ done: 1 });
		expect(calls.map((c) => c.additional?.skipPreAuthenticationRetryWhileTokenIsFresh)).toEqual([
			true,
			false,
		]);
		expect(tokenCalls).toEqual([]);
	});

	it('mints its own token and resends with it when n8n cannot renew', async () => {
		const { ctx, calls, tokenCalls } = scripted([EXPIRED, EXPIRED, ok({ done: 1 })]);

		const response = await avitoRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ done: 1 });
		expect(tokenCalls).toHaveLength(1);
		expect(tokenCalls[0]).toMatchObject({ method: 'POST', url: 'https://api.avito.ru/token' });
		expect(tokenCalls[0].options.body).toBe(
			'grant_type=client_credentials&client_id=cid&client_secret=secret',
		);
		expect(calls[2]).toMatchObject({ via: 'http', url: 'https://api.avito.ru/v1/x' });
		expect(calls[2].headers).toMatchObject({ Authorization: 'Bearer own-token' });
	});

	it('goes straight to its own token while the stored one is still the stale one', async () => {
		const { ctx, calls, tokenCalls } = scripted([EXPIRED, EXPIRED, ok(), ok()]);
		await avitoRequest(ctx, { path: '/v1/first' });

		await avitoRequest(ctx, { path: '/v1/second' });

		expect(calls).toHaveLength(4);
		expect(calls[3]).toMatchObject({ via: 'http' });
		expect(calls[3].headers).toMatchObject({ Authorization: 'Bearer own-token' });
		expect(tokenCalls).toHaveLength(1);
	});

	it('goes back to the credential when n8n stored a new token', async () => {
		let stored = 'stored';
		let n = 0;
		const script = [EXPIRED, EXPIRED, ok(), ok()];
		const { ctx, calls } = fakeContext({}, () => script[n++]);
		const original = ctx.getCredentials.bind(ctx);
		ctx.getCredentials = (async (name: string) => ({
			...(await original(name)),
			accessToken: stored,
		})) as typeof ctx.getCredentials;
		await avitoRequest(ctx, { path: '/v1/first' });
		stored = 'renewed-by-n8n';

		await avitoRequest(ctx, { path: '/v1/second' });

		expect(calls[3].via).toBe('credential');
	});

	it('mints a new token when its own token is refused too', async () => {
		const { ctx, calls, tokenCalls } = scripted([EXPIRED, EXPIRED, ok(), EXPIRED, ok({ again: 1 })]);
		await avitoRequest(ctx, { path: '/v1/first' });

		const response = await avitoRequest(ctx, { path: '/v1/second' });

		expect(response.body).toEqual({ again: 1 });
		expect(tokenCalls).toHaveLength(2);
		expect(calls.at(-1)?.via).toBe('http');
	});

	it('goes back to the credential when its own token is about to expire', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-18T10:00:00Z'));
		const { ctx, calls } = scripted([EXPIRED, EXPIRED, ok(), ok()]);
		await avitoRequest(ctx, { path: '/v1/first' });
		vi.setSystemTime(new Date('2026-12-19T09:59:30Z'));

		await avitoRequest(ctx, { path: '/v1/second' });

		expect(calls[3].via).toBe('credential');
	});

	it('does not mint a token for a 403 that is not about the token', async () => {
		const { ctx, tokenCalls } = scripted([{ statusCode: 403, body: { message: 'Forbidden' } }]);

		const error = await fail(avitoRequest(ctx, { path: '/v1/x' }));

		expect(error.httpCode).toBe('403');
		expect(tokenCalls).toEqual([]);
	});

	it('reports wrong keys when Avito refuses to issue a token', async () => {
		const { ctx } = scripted([EXPIRED], {
			token: () => ({ statusCode: 200, body: { error: 'unauthorized_client' } }),
		});

		const failure = avitoRequest(ctx, { path: '/v1/x' });

		await expect(failure).rejects.toBeInstanceOf(TokenError);
		await expect(failure).rejects.toThrow('Client ID and Client Secret');
	});

	it('handles a 429 that comes after the token was renewed', async () => {
		const { ctx } = scripted([EXPIRED, EXPIRED, tooMany(), ok()]);

		const response = await avitoRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ ok: true });
		expect(sleeps()).toEqual([1000]);
	});
});

describe('selfAccountId', () => {
	it('reads the account from /core/v1/accounts/self and asks once', async () => {
		const { ctx, calls } = scripted([ok({ id: 42, name: 'Shop' })]);

		const first = await selfAccountId(ctx);
		const second = await selfAccountId(ctx);

		expect(first).toBe(42);
		expect(second).toBe(42);
		expect(calls).toHaveLength(1);
		expect(calls[0].path).toBe('/core/v1/accounts/self');
	});

	it('keeps the account of each Client ID apart', async () => {
		const a = scripted([ok({ id: 1 })], { credentials: { clientId: 'a' } });
		const b = scripted([ok({ id: 2 })], { credentials: { clientId: 'b' } });

		expect(await selfAccountId(a.ctx)).toBe(1);
		expect(await selfAccountId(b.ctx)).toBe(2);
	});

	it('fails when Avito returns no account ID', async () => {
		const { ctx } = scripted([ok({ name: 'Shop' })]);

		const error = await fail(selfAccountId(ctx));

		expect(error.message).toContain('Avito returned no account ID');
	});

	it('does not remember a failed lookup', async () => {
		const { ctx, calls } = scripted([ok({}), ok({ id: 9 })]);
		await fail(selfAccountId(ctx));

		const id = await selfAccountId(ctx);

		expect(id).toBe(9);
		expect(calls).toHaveLength(2);
	});
});

describe('retryAfterSeconds', () => {
	it('reads a number of seconds, any header case', () => {
		expect(retryAfterSeconds({ 'Retry-After': '12' })).toBe(12);
		expect(retryAfterSeconds({ 'retry-after': 3 })).toBe(3);
	});

	it('reads an HTTP date relative to now', () => {
		const now = Date.parse('2026-12-18T10:00:00Z');

		expect(retryAfterSeconds({ 'retry-after': 'Fri, 18 Dec 2026 10:00:30 GMT' }, now)).toBe(30);
	});

	it('is zero for a date in the past', () => {
		const now = Date.parse('2026-12-18T10:00:00Z');

		expect(retryAfterSeconds({ 'retry-after': 'Fri, 18 Dec 2026 09:00:00 GMT' }, now)).toBe(0);
	});

	it('is undefined for a missing or unreadable header', () => {
		expect(retryAfterSeconds({})).toBeUndefined();
		expect(retryAfterSeconds(undefined)).toBeUndefined();
		expect(retryAfterSeconds({ 'retry-after': 'soon' })).toBeUndefined();
	});
});

describe('embeddedError', () => {
	it('finds an error Avito sends with HTTP 200 and nothing else', () => {
		expect(embeddedError({ error: { code: 1004, message: 'действие не найдено' } })).toBe(404);
	});

	it('finds an error inside a result with success false', () => {
		expect(embeddedError({ result: { success: false, error: { code: 1004, message: 'звонок не найден' } } })).toBe(404);
	});

	it('uses an HTTP-like code as it is', () => {
		expect(embeddedError({ error: { code: 403, message: 'forbidden' } })).toBe(403);
	});

	it('ignores code 0, which means no error', () => {
		expect(embeddedError({ calls: [], error: { code: 0, message: '' } })).toBeUndefined();
	});

	it('ignores an error next to data', () => {
		expect(embeddedError({ calls: [{ id: 1 }], error: { code: 1000, message: 'partial' } })).toBeUndefined();
	});

	it('makes avitoRequest fail with Avito’s text', async () => {
		const { ctx } = scripted([ok({ error: { code: 1004, message: 'действие не найдено' } })]);

		const error = await fail(avitoRequest(ctx, { method: 'POST', path: '/cpa/v1/x', body: {} }));

		expect(error.message).toMatch(/действие не найдено/);
		expect(error.httpCode).toBe('404');
	});
});
