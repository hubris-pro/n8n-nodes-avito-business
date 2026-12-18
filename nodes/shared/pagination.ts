import type { IDataObject } from 'n8n-workflow';
import type { CatalogOperation, CatalogPage } from './catalog/types';
import type { RequestParts } from './request';
import { getPath, setPath } from './request';

/** Page size when Avito does not document a maximum. */
export const DEFAULT_PAGE_SIZE = 50;
/** Guard against an API that keeps answering with the same page. */
export const MAX_PAGES = 2000;

export type FetchPage = (parts: RequestParts) => Promise<unknown>;

/** Elements of the list in an answer; a single object becomes a list of one. */
export function listOf(
	answer: unknown,
	op: Pick<CatalogOperation, 'list' | 'listKey'>,
): IDataObject[] {
	const raw = getPath(answer, op.list);
	const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
	return list.map((element) =>
		element !== null && typeof element === 'object'
			? (element as IDataObject)
			: ({ [op.listKey ?? 'value']: element } as IDataObject),
	);
}

const nonEmpty = (value: unknown) => value !== undefined && value !== null && value !== '';

/** The request with one paging parameter set, in the query or the body. */
function withParam(parts: RequestParts, page: CatalogPage, key: string, value: unknown): RequestParts {
	if (page.in === 'query') {
		return { ...parts, query: { ...parts.query, [key]: value as string | number } };
	}
	const body: IDataObject = JSON.parse(JSON.stringify(parts.body ?? {}));
	setPath(body, key, value);
	return { ...parts, body };
}

/** The page size the user asked for in the request, if any (it caps the size of every page). */
function askedSize(parts: RequestParts, page: CatalogPage): number | undefined {
	if (!page.sizeKey) return undefined;
	const raw = page.in === 'query' ? parts.query[page.sizeKey] : getPath(parts.body, page.sizeKey);
	const n = Number(raw);
	return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Collects the elements of a paginated Avito list. `limit` is ignored when `returnAll` is set.
 * Stops when Avito says there is no next page, the next cursor is missing or repeats, the total
 * or the page count is reached, the largest offset Avito accepts is passed, or a page comes back
 * shorter than asked.
 */
export async function paginate(
	op: CatalogOperation,
	base: RequestParts,
	fetchPage: FetchPage,
	returnAll: boolean,
	limit: number,
): Promise<IDataObject[]> {
	const page = op.page;
	if (!page) throw new Error(`${op.path} has no pagination`);
	const maxSize = page.max && page.max > 0 ? page.max : DEFAULT_PAGE_SIZE;
	const cap = Math.min(maxSize, askedSize(base, page) ?? maxSize);
	// Page numbers address fixed-size pages: changing the size between pages would repeat elements.
	const fixedSize = page.kind === 'page' ? (returnAll ? cap : Math.max(Math.min(cap, limit), page.min ?? 1)) : undefined;
	const results: IDataObject[] = [];
	let cursor: unknown;
	let offset = 0;
	let pageNumber = page.firstPage ?? 1;
	const seen = new Set<string>();

	for (let i = 0; i < MAX_PAGES; i++) {
		const remaining = returnAll ? cap : Math.min(cap, limit - results.length);
		if (remaining <= 0) break;
		const wanted = fixedSize ?? Math.max(remaining, page.min ?? 1);
		let parts = base;
		if (page.sizeKey) parts = withParam(parts, page, page.sizeKey, wanted);
		if (page.kind === 'offset') parts = withParam(parts, page, page.key, offset);
		if (page.kind === 'page') parts = withParam(parts, page, page.key, pageNumber);
		if (page.kind === 'cursor' && nonEmpty(cursor)) parts = withParam(parts, page, page.key, cursor);

		const answer = await fetchPage(parts);
		const elements = listOf(answer, op);
		results.push(...elements);
		if (!returnAll && results.length >= limit) break;
		if (elements.length === 0) break;

		const hasNext = page.hasNext ? getPath(answer, page.hasNext) : undefined;
		if (hasNext === false) break;
		const total = page.total ? Number(getPath(answer, page.total)) : NaN;
		const short = !!page.sizeKey && elements.length < wanted;

		if (page.kind === 'offset') {
			offset += elements.length;
			if (Number.isFinite(total) && offset >= total) break;
			if (page.maxOffset !== undefined && offset > page.maxOffset) break;
			if (hasNext === undefined && short) break;
			continue;
		}
		if (page.kind === 'page') {
			const count = page.pageCount ? Number(getPath(answer, page.pageCount)) : NaN;
			if (Number.isFinite(count) && pageNumber - (page.firstPage ?? 1) + 1 >= count) break;
			if (Number.isFinite(total) && results.length >= total) break;
			if (hasNext === undefined && !Number.isFinite(count) && short) break;
			pageNumber++;
			continue;
		}
		let next = page.next ? getPath(answer, page.next) : undefined;
		if (!nonEmpty(next) && page.nextFrom) next = elements[elements.length - 1]?.[page.nextFrom];
		if (!nonEmpty(next)) break;
		const key = String(next);
		if (seen.has(key)) break;
		seen.add(key);
		if (hasNext === undefined && short) break;
		cursor = next;
	}
	return returnAll ? results : results.slice(0, limit);
}
