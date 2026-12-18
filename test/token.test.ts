import type { IHttpRequestOptions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { fetchToken, TOKEN_URL, TokenError } from '../nodes/shared/token';

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

describe('fetchToken', () => {
	it('returns the token and the moment it expires', async () => {
		const request = vi.fn(async () => ({
			statusCode: 200,
			body: { access_token: 'abc', expires_in: 3600, token_type: 'Bearer' },
		}));

		const token = await fetchToken(request, 'cid', 'secret', NOW);

		expect(token).toEqual({ accessToken: 'abc', expiresAt: NOW + 3600 * 1000 });
	});

	it('assumes 24 hours when the answer has no lifetime', async () => {
		const request = vi.fn(async () => ({ statusCode: 200, body: { access_token: 'abc' } }));

		const token = await fetchToken(request, 'cid', 'secret', NOW);

		expect(token.expiresAt).toBe(NOW + 86_400_000);
	});

	it('posts the client credentials form to the token URL, trimmed', async () => {
		const request = vi.fn<(options: IHttpRequestOptions) => Promise<unknown>>(async () => ({
			body: { access_token: 'abc' },
		}));

		await fetchToken(request, ' cid ', ' secret ', NOW);

		const sent = request.mock.calls[0][0];
		expect(sent.method).toBe('POST');
		expect(sent.url).toBe(TOKEN_URL);
		expect(sent.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
		expect(sent.body).toBe('grant_type=client_credentials&client_id=cid&client_secret=secret');
	});

	it('reads an answer that is JSON text', async () => {
		const request = vi.fn(async () => '{"access_token":"txt","expires_in":10}');

		const token = await fetchToken(request, 'cid', 'secret', NOW);

		expect(token).toEqual({ accessToken: 'txt', expiresAt: NOW + 10_000 });
	});

	it('rejects wrong keys that Avito answers with HTTP 200 and an error', async () => {
		const request = vi.fn(async () => ({
			statusCode: 200,
			body: { error: 'unauthorized_client', error_description: 'Client not found' },
		}));

		const failure = fetchToken(request, 'cid', 'secret', NOW);

		await expect(failure).rejects.toBeInstanceOf(TokenError);
		await expect(failure).rejects.toThrow('Client ID and Client Secret');
	});

	it('rejects empty keys without sending a request', async () => {
		const request = vi.fn();

		const failure = fetchToken(request, '', '  ', NOW);

		await expect(failure).rejects.toBeInstanceOf(TokenError);
		expect(request).not.toHaveBeenCalled();
	});

	it('reports the rate limit of the token method', async () => {
		const request = vi.fn(async () => ({ statusCode: 429, body: '' }));

		await expect(fetchToken(request, 'cid', 'secret', NOW)).rejects.toThrow('rate limit');
	});

	it('reports the status when Avito answers without a token', async () => {
		const request = vi.fn(async () => ({ statusCode: 500, body: '' }));

		await expect(fetchToken(request, 'cid', 'secret', NOW)).rejects.toThrow('HTTP 500');
	});
});
