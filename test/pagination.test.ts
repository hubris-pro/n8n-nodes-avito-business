import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import type { CatalogPage } from '../nodes/shared/catalog/types';
import { DEFAULT_PAGE_SIZE, listOf, paginate } from '../nodes/shared/pagination';
import type { RequestParts } from '../nodes/shared/request';
import { operation } from './helpers';

const base = (extra: Partial<RequestParts> = {}): RequestParts => ({
	path: '/v1/list',
	query: {},
	headers: {},
	selfIds: [],
	...extra,
});

const items = (count: number, from = 1): IDataObject[] =>
	Array.from({ length: count }, (_, i) => ({ id: from + i }));

/** Fetcher that answers the scripted answers in order and records the requests. */
function fetcher(answers: unknown[]) {
	const requests: RequestParts[] = [];
	let n = 0;
	const fetchPage = async (parts: RequestParts) => {
		requests.push(parts);
		if (n >= answers.length) throw new Error('read past the last scripted page');
		return answers[n++];
	};
	return { fetchPage, requests };
}

function run(
	page: CatalogPage,
	answers: unknown[],
	{ returnAll = true, limit = 50, parts = base(), list = 'items' } = {},
) {
	const op = operation({ page, list });
	const { fetchPage, requests } = fetcher(answers);
	return { result: paginate(op, parts, fetchPage, returnAll, limit), requests };
}

describe('listOf', () => {
	it('reads the list at the path', () => {
		expect(listOf({ a: { b: [{ id: 1 }] } }, { list: 'a.b' })).toEqual([{ id: 1 }]);
	});

	it('reads an answer that is the list when the path is empty', () => {
		expect(listOf([{ id: 1 }], { list: '' })).toEqual([{ id: 1 }]);
	});

	it('turns a single object into a list of one and a missing list into nothing', () => {
		expect(listOf({ a: { id: 1 } }, { list: 'a' })).toEqual([{ id: 1 }]);
		expect(listOf({}, { list: 'a' })).toEqual([]);
	});

	it('wraps scalar elements under the list key, "value" by default', () => {
		expect(listOf({ a: [1, 2] }, { list: 'a', listKey: 'itemId' })).toEqual([
			{ itemId: 1 },
			{ itemId: 2 },
		]);
		expect(listOf({ a: ['x'] }, { list: 'a' })).toEqual([{ value: 'x' }]);
	});
});

describe('paginate page numbers', () => {
	const page: CatalogPage = {
		kind: 'page',
		in: 'query',
		key: 'page',
		sizeKey: 'per_page',
		max: 25,
		pageCount: 'meta.pages',
	};

	it('starts at the first page and uses the largest size when returning all', async () => {
		const { result, requests } = run(page, [{ items: items(3), meta: { pages: 1 } }]);

		await result;

		expect(requests[0].query).toEqual({ per_page: 25, page: 1 });
	});

	it('starts at page 0 when Avito numbers pages from 0', async () => {
		const { result, requests } = run({ ...page, firstPage: 0 }, [{ items: items(1), meta: { pages: 1 } }]);

		await result;

		expect(requests[0].query.page).toBe(0);
	});

	it('goes on until the page count is reached', async () => {
		const answer = (from: number) => ({ items: items(25, from), meta: { pages: 3 } });
		const { result, requests } = run(page, [answer(1), answer(26), answer(51)]);

		const all = await result;

		expect(all).toHaveLength(75);
		expect(requests.map((r) => r.query.page)).toEqual([1, 2, 3]);
	});

	it('counts the page count from the first page number', async () => {
		const answer = (from: number) => ({ items: items(25, from), meta: { pages: 2 } });
		const { result, requests } = run({ ...page, firstPage: 0 }, [answer(1), answer(26)]);

		await result;

		expect(requests.map((r) => r.query.page)).toEqual([0, 1]);
	});

	it('stops when the total is reached', async () => {
		const answer = (from: number) => ({ items: items(25, from), total: 50 });
		const { result, requests } = run({ ...page, pageCount: undefined, total: 'total' }, [
			answer(1),
			answer(26),
		]);

		expect(await result).toHaveLength(50);
		expect(requests).toHaveLength(2);
	});

	it('stops at a page shorter than asked when nothing says more', async () => {
		const { result, requests } = run({ ...page, pageCount: undefined }, [
			{ items: items(25) },
			{ items: items(10, 26) },
		]);

		expect(await result).toHaveLength(35);
		expect(requests).toHaveLength(2);
	});

	it('stops on an empty page', async () => {
		const { result } = run({ ...page, pageCount: undefined, sizeKey: undefined }, [
			{ items: items(2) },
			{ items: [] },
		]);

		expect(await result).toHaveLength(2);
	});

	it('stops when the answer says there is no next page', async () => {
		const { result, requests } = run({ ...page, pageCount: undefined, hasNext: 'more' }, [
			{ items: items(25), more: false },
		]);

		await result;

		expect(requests).toHaveLength(1);
	});

	it('keeps one page size for every page when a limit is set', async () => {
		const { result, requests } = run(page, [{ items: items(10) }, { items: items(10, 11) }, { items: items(10, 21) }], {
			returnAll: false,
			limit: 25,
			parts: base({ query: { per_page: 10 } }),
		});

		const got = await result;

		expect(got).toHaveLength(25);
		expect(requests.map((r) => [r.query.per_page, r.query.page])).toEqual([
			[10, 1],
			[10, 2],
			[10, 3],
		]);
	});

	it('uses the size asked in the request when it is below the maximum', async () => {
		const { result, requests } = run(page, [{ items: items(5), meta: { pages: 1 } }], { parts: base({ query: { per_page: 5 } }) });

		await result;

		expect(requests[0].query.per_page).toBe(5);
	});

	it('puts the paging parameters into the body when the operation pages there', async () => {
		const { result, requests } = run({ ...page, in: 'body', key: 'page', sizeKey: 'perPage', pageCount: undefined }, [
			{ items: items(1) },
		], { parts: base({ body: { filter: { x: 1 } } }) });

		await result;

		expect(requests[0].body).toEqual({ filter: { x: 1 }, perPage: 25, page: 1 });
		expect(requests[0].query).toEqual({});
	});
});

describe('paginate offset', () => {
	const page: CatalogPage = {
		kind: 'offset',
		in: 'query',
		key: 'offset',
		sizeKey: 'limit',
		max: 100,
		total: 'total',
	};

	it('advances the offset by the elements received', async () => {
		const { result, requests } = run(page, [
			{ items: items(100), total: 250 },
			{ items: items(100, 101), total: 250 },
			{ items: items(50, 201), total: 250 },
		]);

		expect(await result).toHaveLength(250);
		expect(requests.map((r) => r.query.offset)).toEqual([0, 100, 200]);
	});

	it('stops when the offset reaches the total', async () => {
		const { result, requests } = run(page, [{ items: items(100), total: 100 }]);

		await result;

		expect(requests).toHaveLength(1);
	});

	it('stops after the largest offset Avito accepts', async () => {
		const full = { items: items(100) };
		const { result, requests } = run({ ...page, total: undefined, maxOffset: 200 }, [full, full, full, full]);

		await result;

		expect(requests.map((r) => r.query.offset)).toEqual([0, 100, 200]);
	});

	it('stops at a short page when nothing says more', async () => {
		const { result, requests } = run({ ...page, total: undefined }, [{ items: items(100) }, { items: items(7) }]);

		expect(await result).toHaveLength(107);
		expect(requests).toHaveLength(2);
	});

	it('asks only for what is left under a limit', async () => {
		const { result, requests } = run(page, [{ items: items(100) }, { items: items(50, 101) }], {
			returnAll: false,
			limit: 150,
		});

		expect(await result).toHaveLength(150);
		expect(requests.map((r) => [r.query.limit, r.query.offset])).toEqual([
			[100, 0],
			[50, 100],
		]);
	});

	it('cuts the result to the limit and stops reading', async () => {
		const { result, requests } = run(page, [{ items: items(100) }], { returnAll: false, limit: 20 });

		expect(await result).toHaveLength(20);
		expect(requests).toHaveLength(1);
		expect(requests[0].query.limit).toBe(20);
	});

	it('never asks for fewer than the minimum page size', async () => {
		const { result, requests } = run({ ...page, min: 10 }, [{ items: items(10) }], { returnAll: false, limit: 3 });

		expect(await result).toHaveLength(3);
		expect(requests[0].query.limit).toBe(10);
	});

	it('uses the default page size when Avito documents no maximum', async () => {
		const { result, requests } = run({ ...page, max: undefined, total: undefined }, [{ items: items(1) }]);

		await result;

		expect(requests[0].query.limit).toBe(DEFAULT_PAGE_SIZE);
	});

	it('places the offset in the body for body paging', async () => {
		const { result, requests } = run({ ...page, in: 'body', sizeKey: 'limit' }, [{ items: items(1), total: 1 }]);

		await result;

		expect(requests[0].body).toEqual({ limit: 100, offset: 0 });
	});

	it('does not change the request it was given', async () => {
		const parts = base({ body: { a: 1 } });
		const { result } = run({ ...page, in: 'body' }, [{ items: items(1), total: 1 }], { parts });

		await result;

		expect(parts.body).toEqual({ a: 1 });
	});
});

describe('paginate cursor', () => {
	const page: CatalogPage = { kind: 'cursor', in: 'query', key: 'cursor', next: 'meta.next' };

	it('follows the next cursor of the answer', async () => {
		const { result, requests } = run(page, [
			{ items: items(2), meta: { next: 'c2' } },
			{ items: items(2, 3), meta: { next: 'c3' } },
			{ items: items(1, 5), meta: {} },
		]);

		expect(await result).toHaveLength(5);
		expect(requests.map((r) => r.query.cursor)).toEqual([undefined, 'c2', 'c3']);
	});

	it('takes the cursor from the last element when the answer has none', async () => {
		const { result, requests } = run({ ...page, next: undefined, nextFrom: 'id' }, [
			{ items: items(2) },
			{ items: items(2, 3) },
			{ items: [] },
		]);

		await result;

		expect(requests.map((r) => r.query.cursor)).toEqual([undefined, 2, 4]);
	});

	it('stops when the cursor repeats', async () => {
		const answer = { items: items(1), meta: { next: 'same' } };
		const { result, requests } = run(page, [answer, answer, answer]);

		await result;

		expect(requests).toHaveLength(2);
	});

	it('stops when there is no next cursor', async () => {
		const { result, requests } = run(page, [{ items: items(2), meta: {} }]);

		await result;

		expect(requests).toHaveLength(1);
	});

	it('honours a limit', async () => {
		const { result } = run(page, [{ items: items(5), meta: { next: 'c2' } }], { returnAll: false, limit: 3 });

		expect(await result).toHaveLength(3);
	});
});

describe('paginate without paging', () => {
	it('throws for an operation that has no pagination', async () => {
		const op = operation();

		await expect(paginate(op, base(), async () => ({}), true, 0)).rejects.toThrow('has no pagination');
	});
});
