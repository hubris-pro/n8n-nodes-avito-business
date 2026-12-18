import { describe, expect, it } from 'vitest';
import {
	accessNeeds,
	describeAvitoError,
	errorHint,
	isTokenError,
	parseBody,
} from '../nodes/shared/errors';

describe('parseBody', () => {
	it('parses JSON text and buffers', () => {
		expect(parseBody('{"a":1}')).toEqual({ a: 1 });
		expect(parseBody(Buffer.from('{"a":2}'))).toEqual({ a: 2 });
	});

	it('returns text that is not JSON trimmed, and undefined for blank text', () => {
		expect(parseBody('  boom ')).toBe('boom');
		expect(parseBody('   ')).toBeUndefined();
	});

	it('returns objects as they are', () => {
		const body = { a: 1 };

		expect(parseBody(body)).toBe(body);
	});
});

describe('describeAvitoError shapes', () => {
	it('reads { result: { status: false, message } }', () => {
		const info = describeAvitoError({ result: { status: false, message: 'invalid access token' } });

		expect(info.message).toBe('invalid access token');
	});

	it('ignores a result that is not a failure', () => {
		const info = describeAvitoError({ result: { status: true, message: 'fine' } });

		expect(info.message).toBeUndefined();
	});

	it('reads { error: { code, message } } with the code', () => {
		const info = describeAvitoError({ error: { code: 403, message: 'Forbidden' } });

		expect(info).toMatchObject({ message: 'Forbidden', code: 403 });
	});

	it('reads { message, code }', () => {
		const info = describeAvitoError({ message: 'Bad request', code: 400 });

		expect(info).toMatchObject({ message: 'Bad request', code: 400, details: [] });
	});

	it('reads an errors list: the first line is the message, the rest are details', () => {
		const info = describeAvitoError({
			errors: [
				{ field: 'price', message: 'must be positive', code: 12 },
				{ field: 'title', message: 'too long' },
			],
		});

		expect(info.message).toBe('price: must be positive (12)');
		expect(info.details).toEqual(['title: too long']);
	});

	it('reads an errors object of field to message', () => {
		const info = describeAvitoError({ errors: { price: 'is required' } });

		expect(info.message).toBe('price: is required');
	});

	it('adds the errors list next to a nested error', () => {
		const info = describeAvitoError({
			error: { code: 400, message: 'Validation failed' },
			errors: [{ field: 'x', message: 'bad' }],
		});

		expect(info.message).toBe('Validation failed');
		expect(info.details).toEqual(['x: bad']);
	});

	it('reads the OAuth shape { error, error_description }', () => {
		const info = describeAvitoError({ error: 'invalid_client', error_description: 'Bad secret' });

		expect(info).toMatchObject({ message: 'Bad secret', code: 'invalid_client' });
	});

	it('reads an error text when there is no description', () => {
		expect(describeAvitoError({ error: 'unauthorized_client' }).message).toBe('unauthorized_client');
	});

	it('reads plain text', () => {
		expect(describeAvitoError('Service unavailable').message).toBe('Service unavailable');
	});

	it('reads the title of an HTML page', () => {
		const html = '<html><head><title>502 Bad Gateway</title></head><body><h1>nginx</h1></body></html>';

		expect(describeAvitoError(html).message).toBe('502 Bad Gateway');
	});

	it('strips the tags of an HTML page without a title', () => {
		expect(describeAvitoError('<p>Too  many <b>requests</b></p>').message).toBe('Too many requests');
	});

	it('reads a JSON error that came as a buffer', () => {
		const info = describeAvitoError(Buffer.from('{"message":"nope"}'));

		expect(info.message).toBe('nope');
	});

	it('returns nothing for an empty body', () => {
		expect(describeAvitoError(undefined)).toEqual({ details: [] });
		expect(describeAvitoError('')).toEqual({ details: [] });
	});
});

describe('isTokenError', () => {
	const expired = { result: { status: false, message: 'invalid access token' } };

	it('is true for 403 with an invalid access token', () => {
		expect(isTokenError(403, expired)).toBe(true);
	});

	it('is true for 401 unauthorized', () => {
		expect(isTokenError(401, { message: 'Unauthorized' })).toBe(true);
	});

	it('is false for other statuses', () => {
		expect(isTokenError(404, expired)).toBe(false);
		expect(isTokenError(200, expired)).toBe(false);
	});

	it('is false for a 403 about access to the method', () => {
		expect(isTokenError(403, { message: 'Access denied for this tariff' })).toBe(false);
	});
});

describe('errorHint', () => {
	it('tells to check the credential when the token is refused', () => {
		const hint = errorHint({ statusCode: 403, message: 'invalid access token' });

		expect(hint).toContain('even after getting a new one');
	});

	it('names the tariff, access and scopes for a 403', () => {
		const hint = errorHint({
			statusCode: 403,
			message: 'Forbidden',
			tariff: 'Maximum tariff',
			access: 'an Avito Jobs employer account',
			scopes: ['messenger:read', 'messenger:write'],
		});

		expect(hint).toContain('the Maximum tariff');
		expect(hint).toContain('an Avito Jobs employer account');
		expect(hint).toContain('the scope messenger:read or messenger:write');
	});

	it('adds no needs sentence for a 403 when nothing is required', () => {
		expect(accessNeeds({})).toBe('');
		expect(errorHint({ statusCode: 403 })).not.toContain('needs');
	});

	it('explains an invalid client', () => {
		const hint = errorHint({ statusCode: 400, message: 'invalid_client' });

		expect(hint).toContain('Client ID and Client Secret');
	});

	it('explains 404', () => {
		expect(errorHint({ statusCode: 404 })).toContain('Not found');
	});

	it('explains 400 and 422 as a rejected request', () => {
		expect(errorHint({ statusCode: 400 })).toContain('rejected the request');
		expect(errorHint({ statusCode: 422 })).toContain('rejected the request');
	});

	it('explains 402 as a payment need', () => {
		expect(errorHint({ statusCode: 402 })).toContain('wallet');
	});

	it('gives no advice for other statuses', () => {
		expect(errorHint({ statusCode: 500 })).toBeUndefined();
	});
});

describe('describeAvitoError field errors', () => {
	it('lists the per-field errors of { error: { fieldErrors } }', () => {
		const info = describeAvitoError({
			error: { fieldErrors: { items: 'campaign requires items', startTime: "can't parse time" }, message: 'bad request' },
		});

		expect(info.message).toBe('bad request');
		expect(info.details).toEqual(['items: campaign requires items', "startTime: can't parse time"]);
	});

	it('lists the per-field errors of { error: { fields } }', () => {
		const info = describeAvitoError({ error: { code: 422, fields: { category: 'invalid item category' }, message: 'Validation error' } });

		expect(info.details).toContain('category: invalid item category');
	});
});

describe('errorHint special answers', () => {
	it('explains that Avito Advertising needs a key of the advertising account', () => {
		const hint = errorHint({ statusCode: 400, message: 'Invalid x-projectid' });

		expect(hint).toMatch(/key created in the Avito Advertising account/);
	});

	it('treats a 401 without a token problem as missing access and names what the method needs', () => {
		const hint = errorHint({ statusCode: 401, message: 'authorization required', tariff: 'Autoload tariff' });

		expect(hint).toMatch(/refused access/);
		expect(hint).toMatch(/Autoload tariff/);
	});
});

describe('errorHint 402', () => {
	it('names the subscription the method needs', () => {
		const hint = errorHint({ statusCode: 402, message: 'Перейдите на подписку с API мессенджера', tariff: 'Messenger API subscription' });

		expect(hint).toMatch(/Messenger API subscription/);
	});
});
