import { describe, expect, it } from 'vitest';
import {
	buildRequest,
	convertValue,
	fillSelfIds,
	getPath,
	queryString,
	setPath,
} from '../nodes/shared/request';
import { field, operation, source } from './helpers';

describe('buildRequest locations', () => {
	it('puts a path parameter into the path, URL-encoded', () => {
		const op = operation({
			path: '/items/{item_id}',
			fields: [field({ name: 'itemId', type: 'string', in: 'path', key: 'item_id', required: true })],
		});

		const parts = buildRequest(op, source({ itemId: 'a b/c' }));

		expect(parts.path).toBe('/items/a%20b%2Fc');
	});

	it('puts a query parameter into the query', () => {
		const op = operation({
			fields: [field({ name: 'status', type: 'string', in: 'query', key: 'status' })],
		});

		const parts = buildRequest(op, source({ status: 'active' }));

		expect(parts.query).toEqual({ status: 'active' });
	});

	it('puts a header parameter into the headers as text', () => {
		const op = operation({
			fields: [field({ name: 'source', type: 'number', in: 'header', key: 'X-Source' })],
		});

		const parts = buildRequest(op, source({ source: 5 }));

		expect(parts.headers).toEqual({ 'X-Source': '5' });
	});

	it('puts a body parameter at its dotted path', () => {
		const op = operation({
			method: 'POST',
			fields: [
				field({ name: 'from', type: 'string', in: 'body', key: 'filter.byUpdateTime.from' }),
			],
		});

		const parts = buildRequest(op, source({ from: 'x' }));

		expect(parts.body).toEqual({ filter: { byUpdateTime: { from: 'x' } } });
	});

	it('leaves the key out for an empty optional value', () => {
		const op = operation({ fields: [field({ name: 'status', type: 'string' })] });

		const parts = buildRequest(op, source({ status: '' }));

		expect(parts.query).toEqual({});
	});

	it('reads optional fields from their collection', () => {
		const op = operation({
			fields: [field({ name: 'status', type: 'string', group: 'filters' })],
		});

		const parts = buildRequest(op, source({ filters: { status: 'old' } }));

		expect(parts.query).toEqual({ status: 'old' });
	});

	it('ignores a collection field the user did not add', () => {
		const op = operation({
			fields: [field({ name: 'status', type: 'string', group: 'filters', default: 'x' })],
		});

		const parts = buildRequest(op, source({ filters: {} }));

		expect(parts.query).toEqual({});
	});
});

describe('buildRequest body', () => {
	it('sends no body for GET without body fields', () => {
		const parts = buildRequest(operation(), source({}));

		expect(parts.body).toBeUndefined();
	});

	it('sends an empty body for POST without body fields', () => {
		const parts = buildRequest(operation({ method: 'POST' }), source({}));

		expect(parts.body).toEqual({});
	});

	it('adds the objects Avito requires even when nothing fills them', () => {
		const op = operation({ method: 'POST', objects: ['filter.byUpdateTime'] });

		const parts = buildRequest(op, source({}));

		expect(parts.body).toEqual({ filter: { byUpdateTime: {} } });
	});

	it('keeps an object that a field already filled', () => {
		const op = operation({
			method: 'POST',
			objects: ['filter'],
			fields: [field({ name: 'a', type: 'string', in: 'body', key: 'filter.a' })],
		});

		const parts = buildRequest(op, source({ a: '1' }));

		expect(parts.body).toEqual({ filter: { a: '1' } });
	});

	it('sends a body for a GET that has objects', () => {
		const op = operation({ objects: ['x'] });

		expect(buildRequest(op, source({})).body).toEqual({ x: {} });
	});
});

describe('buildRequest account ID', () => {
	const op = operation({
		path: '/core/v1/accounts/{user_id}/balance/',
		fields: [
			field({ name: 'userId', type: 'number', in: 'path', key: 'user_id', selfId: true, default: 0 }),
		],
	});

	it('leaves an empty account ID in the path and lists it as a self ID', () => {
		const parts = buildRequest(op, source({ userId: '' }));

		expect(parts.path).toBe('/core/v1/accounts/{user_id}/balance/');
		expect(parts.selfIds).toEqual(['user_id']);
	});

	it('treats the default 0 as the account of the credential', () => {
		const parts = buildRequest(op, source({ userId: 0 }));

		expect(parts.path).toBe('/core/v1/accounts/{user_id}/balance/');
		expect(parts.selfIds).toEqual(['user_id']);
	});

	it('treats an untouched field (its default) as the account of the credential', () => {
		const parts = buildRequest(op, source({}));

		expect(parts.selfIds).toEqual(['user_id']);
	});

	it('fills the path with a given account ID and lists nothing', () => {
		const parts = buildRequest(op, source({ userId: 77 }));

		expect(parts.path).toBe('/core/v1/accounts/77/balance/');
		expect(parts.selfIds).toEqual([]);
	});

	it('fillSelfIds puts the account of the credential into the path', () => {
		const parts = buildRequest(op, source({ userId: '' }));

		const filled = fillSelfIds(parts, 12345);

		expect(filled.path).toBe('/core/v1/accounts/12345/balance/');
		expect(filled.selfIds).toEqual([]);
	});
});

describe('buildRequest lists', () => {
	it('joins a csv list into one value', () => {
		const op = operation({
			fields: [field({ name: 'ids', type: 'numberList', key: 'item_ids', csv: true })],
		});

		const parts = buildRequest(op, source({ ids: '1, 2;3' }));

		expect(parts.query).toEqual({ item_ids: '1,2,3' });
	});

	it('joins a csv list of strings into one comma-separated query value', () => {
		const op = operation({
			fields: [field({ name: 'statuses', type: 'multiOptions', key: 'statuses', csv: true })],
		});

		const parts = buildRequest(op, source({ statuses: ['paid', 'created'] }));

		expect(parts.query).toEqual({ statuses: 'paid,created' });
		expect(queryString(parts.query)).toBe('?statuses=paid%2Ccreated');
	});

	it('keeps a non-csv list as a list, which the query string repeats', () => {
		const op = operation({
			fields: [field({ name: 'ids', type: 'numberList', key: 'ids' })],
		});

		const parts = buildRequest(op, source({ ids: '1,2' }));

		expect(parts.query).toEqual({ ids: [1, 2] });
		expect(queryString(parts.query)).toBe('?ids=1&ids=2');
	});

	it('splits a string list by commas, semicolons and new lines', () => {
		const op = operation({
			method: 'POST',
			fields: [field({ name: 'tags', type: 'stringList', in: 'body', key: 'tags' })],
		});

		const parts = buildRequest(op, source({ tags: 'a, b;c\nd' }));

		expect(parts.body).toEqual({ tags: ['a', 'b', 'c', 'd'] });
	});
});

describe('buildRequest required fields', () => {
	it('fails with the field name when a required value is empty', () => {
		const op = operation({
			fields: [field({ name: 'status', displayName: 'Status', type: 'string', required: true })],
		});

		expect(() => buildRequest(op, source({ status: '' }))).toThrow('"Status" is required.');
	});

	it('does not fail for a required boolean that is false', () => {
		const op = operation({
			fields: [field({ name: 'flag', type: 'boolean', required: true, default: false })],
		});

		expect(buildRequest(op, source({ flag: false })).query).toEqual({ flag: false });
	});

	it('fails for a number that is not a number', () => {
		const op = operation({ fields: [field({ name: 'n', displayName: 'N', type: 'number' })] });

		expect(() => buildRequest(op, source({ n: 'abc' }))).toThrow('"N" must be a number');
	});

	it('fails for JSON that does not parse', () => {
		const op = operation({
			method: 'POST',
			fields: [field({ name: 'j', displayName: 'J', type: 'json', in: 'body', key: 'j' })],
		});

		expect(() => buildRequest(op, source({ j: '{bad' }))).toThrow('"J" is not valid JSON.');
	});
});

describe('convertValue', () => {
	it('wraps a single JSON object into a list for an array field', () => {
		const f = field({ name: 'j', type: 'json', jsonKind: 'array' });

		expect(convertValue(f, '{"a":1}', source({}))).toEqual([{ a: 1 }]);
	});

	it('drops an empty JSON object and an empty array', () => {
		const f = field({ name: 'j', type: 'json' });

		expect(convertValue(f, '{}', source({}))).toBeUndefined();
		expect(convertValue(f, '[]', source({}))).toBeUndefined();
	});

	it('converts a date by the format of the field', () => {
		const date = field({ name: 'd', type: 'dateTime', dateFormat: 'date' });
		const unix = field({ name: 'u', type: 'dateTime', dateFormat: 'unix' });
		const iso = field({ name: 'i', type: 'dateTime', dateFormat: 'dateTime' });
		const s = source({}, 'Europe/Moscow');

		expect(convertValue(date, '2026-12-01T10:00:00', s)).toBe('2026-12-01');
		expect(convertValue(unix, '2026-12-01T10:00:00', s)).toBe(Date.UTC(2026, 11, 1, 7) / 1000);
		expect(convertValue(iso, '2026-12-01T10:00:00', s)).toBe('2026-12-01T07:00:00.000Z');
	});

	it('fails for a date that is not a date', () => {
		const f = field({ name: 'd', displayName: 'D', type: 'dateTime', dateFormat: 'date' });

		expect(() => convertValue(f, 'tomorrow-ish', source({}))).toThrow('"D" is not a date');
	});

	it('turns a boolean text into a boolean', () => {
		const f = field({ name: 'b', type: 'boolean' });

		expect(convertValue(f, 'true', source({}))).toBe(true);
		expect(convertValue(f, 'no', source({}))).toBe(false);
	});
});

describe('fixedCollection rows', () => {
	const children = [
		field({ name: 'itemId', type: 'number', key: 'item_id', itemRequired: true, default: 0 }),
		field({ name: 'note', type: 'string', key: 'meta.note', default: '' }),
		field({ name: 'kind', type: 'options', key: 'kind', default: 'a' }),
	];
	const rows = field({ name: 'rows', type: 'fixedCollection', children, default: {} });

	it('skips untouched optional children that equal their default', () => {
		const value = { items: [{ itemId: 5, note: '', kind: 'a' }] };

		expect(convertValue(rows, value, source({}))).toEqual([{ item_id: 5 }]);
	});

	it('keeps a child the user changed, at its dotted key', () => {
		const value = { items: [{ itemId: 5, note: 'hi', kind: 'b' }] };

		expect(convertValue(rows, value, source({}))).toEqual([
			{ item_id: 5, meta: { note: 'hi' }, kind: 'b' },
		]);
	});

	it('drops a row that stays empty and returns nothing for no rows', () => {
		const optional = field({
			name: 'rows',
			type: 'fixedCollection',
			children: children.slice(1),
			default: {},
		});

		expect(convertValue(optional, { items: [{ note: '', kind: 'a' }] }, source({}))).toBeUndefined();
		expect(convertValue(optional, {}, source({}))).toBeUndefined();
	});
});

describe('paths and query string', () => {
	it('setPath creates the objects on the way and replaces non-objects', () => {
		const target: Record<string, unknown> = { a: 1 };

		setPath(target as never, 'a.b.c', 2);

		expect(target).toEqual({ a: { b: { c: 2 } } });
	});

	it('getPath reads a dotted path; an empty path is the answer itself', () => {
		const answer = { a: { b: [1] } };

		expect(getPath(answer, 'a.b')).toEqual([1]);
		expect(getPath(answer, '')).toBe(answer);
		expect(getPath(answer, 'a.x.y')).toBeUndefined();
	});

	it('queryString keeps the order, repeats the key for lists and is empty for no query', () => {
		expect(queryString({ b: 1, a: ['x', 'y'], c: true })).toBe('?b=1&a=x&a=y&c=true');
		expect(queryString({})).toBe('');
	});

	it('queryString encodes special characters', () => {
		expect(queryString({ q: 'a b&c' })).toBe('?q=a+b%26c');
	});
});
