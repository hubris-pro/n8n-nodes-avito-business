import type { IDataObject } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccountIds, clearOwnTokens } from '../nodes/shared/api';
import type { Catalog, CatalogOperation } from '../nodes/shared/catalog/types';
import {
	answerItems,
	executeCatalog,
	fileNameFromHeaders,
	runOperation,
	type OperationHandler,
} from '../nodes/shared/execute';
import { callsTo, caught, fakeContext, field, ok, operation, routes, type FakeOptions, type Responder } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

beforeEach(() => {
	vi.mocked(sleep).mockClear();
	clearAccountIds();
	clearOwnTokens();
});

const catalogOf = (...operations: CatalogOperation[]): Catalog => ({
	node: 'avito',
	source: 'test',
	resources: [{ value: 'thing', name: 'Thing' }],
	operations,
});

function exec(params: IDataObject, respond: Responder, options: FakeOptions = {}) {
	const made = fakeContext(params, respond, options);
	return { ...made, run: (op: CatalogOperation, index = 0) => runOperation(made.ctx, index, op) };
}

describe('answerItems', () => {
	it('returns the elements of the list the operation names', () => {
		const op = operation({ list: 'items' });

		expect(answerItems(op, { items: [{ id: 1 }, { id: 2 }] })).toEqual([{ id: 1 }, { id: 2 }]);
	});

	it('returns the answer object as one item', () => {
		expect(answerItems(operation(), { a: 1 })).toEqual([{ a: 1 }]);
	});

	it('returns the unwrapped field instead of the whole answer', () => {
		const op = operation({ unwrap: 'result' });

		expect(answerItems(op, { result: { id: 5 }, other: 1 })).toEqual([{ id: 5 }]);
	});

	it('splits an unwrapped array into items and wraps scalars', () => {
		const op = operation({ unwrap: 'ids' });

		expect(answerItems(op, { ids: [1, { a: 2 }] })).toEqual([{ value: 1 }, { a: 2 }]);
	});

	it('answers success for an empty answer', () => {
		expect(answerItems(operation(), undefined)).toEqual([{ success: true }]);
		expect(answerItems(operation(), '')).toEqual([{ success: true }]);
	});

	it('wraps a scalar answer as a result', () => {
		expect(answerItems(operation({ unwrap: 'n' }), { n: 7 })).toEqual([{ result: 7 }]);
	});
});

describe('runOperation', () => {
	it('sends the request built from the parameters and pairs the output with the input item', async () => {
		const op = operation({
			method: 'GET',
			path: '/v1/things/{id}',
			fields: [field({ name: 'id', type: 'number', in: 'path', key: 'id', required: true })],
		});
		const { run, calls } = exec({ id: 5 }, () => ok({ a: 1 }));

		const out = await run(op, 3);

		expect(calls[0].url).toBe('https://api.avito.ru/v1/things/5');
		expect(out).toEqual([{ json: { a: 1 }, pairedItem: { item: 3 } }]);
	});

	it('fills an empty account ID through /core/v1/accounts/self', async () => {
		const op = operation({
			path: '/core/v1/accounts/{user_id}/balance/',
			fields: [field({ name: 'userId', type: 'number', in: 'path', key: 'user_id', selfId: true, default: 0 })],
		});
		const { run, calls } = exec(
			{ userId: '' },
			routes({
				'GET /core/v1/accounts/self': ok({ id: 77 }),
				'GET /core/v1/accounts/77/balance/': ok({ real: 100 }),
			}),
		);

		const out = await run(op);

		expect(calls.map((c) => c.path)).toEqual(['/core/v1/accounts/self', '/core/v1/accounts/77/balance/']);
		expect(out[0].json).toEqual({ real: 100 });
	});

	it('does not look the account up when the ID is given', async () => {
		const op = operation({
			path: '/core/v1/accounts/{user_id}/balance/',
			fields: [field({ name: 'userId', type: 'number', in: 'path', key: 'user_id', selfId: true, default: 0 })],
		});
		const { run, calls } = exec({ userId: 12 }, () => ok({}));

		await run(op);

		expect(callsTo(calls, '/core/v1/accounts/self')).toEqual([]);
		expect(calls[0].path).toBe('/core/v1/accounts/12/balance/');
	});

	it('looks the account up once for several items', async () => {
		const op = operation({
			path: '/core/v1/accounts/{user_id}/balance/',
			fields: [field({ name: 'userId', type: 'number', in: 'path', key: 'user_id', selfId: true, default: 0 })],
		});
		const { run, calls } = exec(
			{ userId: '' },
			routes({
				'GET /core/v1/accounts/self': ok({ id: 77 }),
				'GET /core/v1/accounts/77/balance/': ok({}),
			}),
		);

		await run(op, 0);
		await run(op, 1);

		expect(callsTo(calls, '/core/v1/accounts/self')).toHaveLength(1);
	});

	it('does not repeat a write after a server error but repeats a read', async () => {
		const read = exec({}, () => ({ statusCode: 500, body: '' }));
		const write = exec({}, () => ({ statusCode: 500, body: '' }));

		await expect(read.run(operation({ write: false }))).rejects.toThrow();
		await expect(write.run(operation({ method: 'POST', write: true }))).rejects.toThrow();

		expect(read.calls).toHaveLength(3);
		expect(write.calls).toHaveLength(1);
	});

	it('passes the tariff and scopes of the operation into error advice', async () => {
		const op = operation({ tariff: 'Maximum tariff' });
		const { run } = exec({}, () => ({ statusCode: 403, body: { message: 'Forbidden' } }));

		await expect(run(op)).rejects.toMatchObject({ description: expect.stringContaining('the Maximum tariff') });
	});
});

describe('runOperation paging', () => {
	const op = operation({
		path: '/v1/list',
		list: 'items',
		page: { kind: 'offset', in: 'query', key: 'offset', sizeKey: 'limit', max: 100, total: 'total' },
	});
	const answer = (count: number, from = 1) => ({
		items: Array.from({ length: count }, (_, i) => ({ id: from + i })),
		total: 120,
	});

	it('returns all pages when Return All is on', async () => {
		let n = 0;
		const { run, calls } = exec({ returnAll: true }, () => ok(n++ === 0 ? answer(100) : answer(20, 101)));

		const out = await run(op);

		expect(out).toHaveLength(120);
		expect(calls.map((c) => c.query.offset)).toEqual(['0', '100']);
	});

	it('returns up to the limit and pairs every item with the input item', async () => {
		const { run, calls } = exec({ returnAll: false, limit: 5 }, () => ok(answer(5)));

		const out = await run(op, 2);

		expect(out).toHaveLength(5);
		expect(out[0]).toEqual({ json: { id: 1 }, pairedItem: { item: 2 } });
		expect(calls[0].query).toEqual({ limit: '5', offset: '0' });
	});

	it('uses a limit of 50 when none is set', async () => {
		const { run, calls } = exec({}, () => ok(answer(100)));

		const out = await run(op);

		expect(out).toHaveLength(50);
		expect(calls[0].query.limit).toBe('50');
	});
});

describe('runOperation file output', () => {
	const op = operation({
		path: '/v1/label',
		output: { kind: 'binary', mime: 'application/pdf', fileName: 'label.pdf' },
	});
	const bytes = Buffer.from('%PDF-1.4');

	it('puts the file into the chosen binary field with the name and type of the answer', async () => {
		const { run, helpers, calls } = exec({ binaryPropertyName: 'doc' }, () => ({
			body: bytes,
			headers: {
				'Content-Disposition': 'attachment; filename="order-7.pdf"',
				'Content-Type': 'application/pdf; charset=binary',
			},
		}));

		const [item] = await run(op, 1);

		expect(helpers.prepareBinaryData).toHaveBeenCalledWith(bytes, 'order-7.pdf', 'application/pdf');
		expect(item.json).toEqual({ fileName: 'order-7.pdf', mimeType: 'application/pdf', fileSize: bytes.length });
		expect(Object.keys(item.binary ?? {})).toEqual(['doc']);
		expect(item.pairedItem).toEqual({ item: 1 });
		expect(calls[0].options.encoding).toBe('arraybuffer');
	});

	it('falls back to the name and type of the operation', async () => {
		const { run, helpers } = exec({}, () => ({
			body: bytes,
			headers: { 'content-type': 'application/octet-stream' },
		}));

		const [item] = await run(op);

		expect(helpers.prepareBinaryData).toHaveBeenCalledWith(bytes, 'label.pdf', 'application/pdf');
		expect(Object.keys(item.binary ?? {})).toEqual(['data']);
	});

	it('falls back to "file" and octet-stream when nothing names them', async () => {
		const { run, helpers } = exec({}, () => ({ body: bytes }));

		await run(operation({ output: { kind: 'binary' } as never }));

		expect(helpers.prepareBinaryData).toHaveBeenCalledWith(bytes, 'file', 'application/octet-stream');
	});
});

describe('fileNameFromHeaders', () => {
	it('reads a quoted and a plain file name', () => {
		expect(fileNameFromHeaders({ 'Content-Disposition': 'attachment; filename="a b.pdf"' })).toBe('a b.pdf');
		expect(fileNameFromHeaders({ 'content-disposition': 'attachment; filename=a.pdf' })).toBe('a.pdf');
	});

	it('prefers the encoded file name', () => {
		const header = "attachment; filename=\"fallback.pdf\"; filename*=UTF-8''%D1%84%D0%B0%D0%B9%D0%BB.pdf";

		expect(fileNameFromHeaders({ 'Content-Disposition': header })).toBe('файл.pdf');
	});

	it('is undefined without the header', () => {
		expect(fileNameFromHeaders({})).toBeUndefined();
		expect(fileNameFromHeaders(undefined)).toBeUndefined();
	});
});

describe('runOperation multipart upload', () => {
	const op = operation({
		method: 'POST',
		path: '/v1/upload',
		write: true,
		contentType: 'multipart',
		fields: [
			field({ name: 'caption', type: 'string', in: 'body', key: 'caption' }),
			field({ name: 'file', type: 'binary', in: 'body', key: 'image', required: true, default: 'data' }),
		],
	});

	it('sends a form with the body fields and the input file', async () => {
		const { run, calls, helpers } = exec({ caption: 'hi', file: 'data' }, () => ok({ done: 1 }));

		await run(op);

		const form = calls[0].options.body as FormData;
		expect(form).toBeInstanceOf(FormData);
		expect(form.get('caption')).toBe('hi');
		expect((form.get('image') as File).name).toBe('data.jpg');
		expect(helpers.assertBinaryData).toHaveBeenCalledWith(0, 'data');
		expect(calls[0].headers).not.toHaveProperty('Content-Type');
	});

	it('fails when a required file is not named', async () => {
		const { run } = exec({ caption: 'hi', file: '' }, () => ok({}));

		await expect(run(op)).rejects.toThrow('"file" is required.');
	});
});

describe('executeCatalog', () => {
	const read = operation({ resource: 'thing', value: 'get', path: '/v1/thing' });

	it('runs the chosen operation for every input item', async () => {
		const { ctx, calls } = fakeContext({ resource: 'thing', operation: 'get' }, () => ok({ a: 1 }), {
			input: [{}, {}],
		});

		const [out] = await executeCatalog(ctx, catalogOf(read));

		expect(calls).toHaveLength(2);
		expect(out.map((o) => o.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
	});

	it('fails for an operation the catalog does not have', async () => {
		const { ctx } = fakeContext({ resource: 'thing', operation: 'nope' }, () => ok({}));

		await expect(executeCatalog(ctx, catalogOf(read))).rejects.toThrow('Unsupported operation: thing.nope');
	});

	it('uses a hand-written handler found by the custom name before the generic code', async () => {
		const handler: OperationHandler = async () => [{ json: { custom: true } }];
		const { ctx, calls } = fakeContext({ resource: 'thing', operation: 'get' }, () => ok({}));

		const [out] = await executeCatalog(ctx, catalogOf({ ...read, custom: 'mine' }), { mine: handler });

		expect(out).toEqual([{ json: { custom: true } }]);
		expect(calls).toEqual([]);
	});

	it('finds a handler by "resource.operation"', async () => {
		const handler: OperationHandler = async () => [{ json: { byKey: true } }];
		const { ctx } = fakeContext({ resource: 'thing', operation: 'get' }, () => ok({}));

		const [out] = await executeCatalog(ctx, catalogOf(read), { 'thing.get': handler });

		expect(out).toEqual([{ json: { byKey: true } }]);
	});

	it('reports the error with the index of the item that failed', async () => {
		let n = 0;
		const { ctx } = fakeContext({ resource: 'thing', operation: 'get' }, () =>
			n++ === 0 ? ok({}) : { statusCode: 404, body: { message: 'gone' } },
		{ input: [{}, {}] });

		const failure = await caught(executeCatalog(ctx, catalogOf(read)));

		expect(failure.message).toContain('gone');
		expect(failure.context.itemIndex).toBe(1);
	});

	it('wraps a plain error into a node error', async () => {
		const handler: OperationHandler = async () => {
			throw new Error('plain');
		};
		const { ctx } = fakeContext({ resource: 'thing', operation: 'get' }, () => ok({}));

		const failure = await caught(executeCatalog(ctx, catalogOf(read), { 'thing.get': handler }));

		expect(failure.name).toBe('NodeOperationError');
		expect(failure.message).toBe('plain');
	});

	it('continues with an error item when continue on fail is on', async () => {
		let n = 0;
		const { ctx } = fakeContext(
			{ resource: 'thing', operation: 'get' },
			() => (n++ === 0 ? { statusCode: 404, body: { message: 'gone' } } : ok({ fine: 1 })),
			{ input: [{}, {}], continueOnFail: true },
		);

		const [out] = await executeCatalog(ctx, catalogOf(read));

		expect(out).toHaveLength(2);
		expect(out[0].json.error).toContain('gone');
		expect(out[0].pairedItem).toEqual({ item: 0 });
		expect(out[1].json).toEqual({ fine: 1 });
	});
});
