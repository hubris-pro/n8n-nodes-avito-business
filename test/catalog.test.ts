import { describe, expect, it } from 'vitest';
import catalogJson from '../nodes/shared/catalog/avito.json';
import type { Catalog, CatalogField, CatalogOperation } from '../nodes/shared/catalog/types';

const catalog = catalogJson as unknown as Catalog;
const label = (op: CatalogOperation) => `${op.resource}.${op.value}`;

const everyField = (op: CatalogOperation): CatalogField[] =>
	op.fields.flatMap((f) => [f, ...(f.children ?? [])]);

function pathPlaceholderViolations(): string[] {
	const found: string[] = [];
	for (const op of catalog.operations) {
		for (const match of op.path.matchAll(/\{([^}]+)\}/g)) {
			const hasField = op.fields.some((f) => f.in === 'path' && f.key === match[1]);
			if (!hasField) found.push(`${label(op)}:${match[1]}`);
		}
	}
	return found;
}

function chargesViolations(): string[] {
	return catalog.operations.filter((op) => op.charges && !op.write).map(label);
}

describe('catalog structure', () => {
	it('has operations and resources', () => {
		expect(catalog.operations.length).toBeGreaterThan(100);
		expect(catalog.resources.length).toBeGreaterThan(10);
	});

	it('has the car service and Safe Deal resources', () => {
		const values = catalog.resources.map((r) => r.value);

		expect(values).toEqual(expect.arrayContaining(['carServiceBooking', 'safeDeal']));
	});

	it('sends the list filters of digital goods orders as comma-separated query values', () => {
		const list = catalog.operations.find((op) => op.path === '/digital-goods/v1/orders' && op.method === 'GET');

		const csv = (list?.fields ?? []).filter((f) => f.csv).map((f) => f.key);

		expect(csv.sort()).toEqual(['buyer_ids', 'item_ids', 'statuses']);
	});

	it('gives every operation a resource that exists', () => {
		const resources = new Set(catalog.resources.map((r) => r.value));

		const orphans = catalog.operations.filter((op) => !resources.has(op.resource)).map(label);

		expect(orphans).toEqual([]);
	});

	it('gives every resource at least one operation', () => {
		const used = new Set(catalog.operations.map((op) => op.resource));

		const empty = catalog.resources.filter((r) => !used.has(r.value)).map((r) => r.value);

		expect(empty).toEqual([]);
	});

	it('keeps (resource, operation) unique', () => {
		const keys = catalog.operations.map(label);

		const duplicates = keys.filter((key, i) => keys.indexOf(key) !== i);

		expect(duplicates).toEqual([]);
	});

	it('keeps resource values unique', () => {
		const values = catalog.resources.map((r) => r.value);

		expect(new Set(values).size).toBe(values.length);
	});

	it('has no Cyrillic anywhere', () => {
		const text = JSON.stringify(catalog);

		expect(text.match(/[А-Яа-яЁё]+/g)).toBeNull();
	});

	it('gives every operation a name, an action and a description', () => {
		const incomplete = catalog.operations
			.filter((op) => !op.name?.trim() || !op.action?.trim() || !op.description?.trim())
			.map(label);

		expect(incomplete).toEqual([]);
	});

	it('gives every deprecated operation a non-empty note', () => {
		const bad = catalog.operations
			.filter((op) => op.deprecated !== undefined && !String(op.deprecated).trim())
			.map(label);

		expect(bad).toEqual([]);
	});

	it('uses only known HTTP methods', () => {
		const bad = catalog.operations.filter((op) => !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(op.method));

		expect(bad.map(label)).toEqual([]);
	});

	it('marks reads after GET only: a GET is not a write unless it charges', () => {
		const writes = catalog.operations.filter((op) => op.method === 'GET' && op.write && !op.charges);

		expect(writes.map(label)).toEqual([]);
	});
});

describe('catalog fields', () => {
	it('gives one field name one signature across the whole node', () => {
		const signatures = new Map<string, string>();
		const clashes: string[] = [];
		for (const op of catalog.operations) {
			for (const f of op.fields) {
				const signature = JSON.stringify({
					type: f.type,
					options: (f.options ?? []).map((o) => o.value).sort(),
					jsonKind: f.jsonKind ?? null,
					children: (f.children ?? []).map((c) => [c.name, c.type, c.key]),
				});
				const known = signatures.get(f.name);
				if (known === undefined) signatures.set(f.name, signature);
				else if (known !== signature) clashes.push(`${label(op)}:${f.name}`);
			}
		}

		expect(clashes).toEqual([]);
	});

	it('gives every path placeholder a path field with that key', () => {
		expect(pathPlaceholderViolations()).toEqual([]);
	});

	it('does not offer the page size or the paging key as fields', () => {
		const clashes: string[] = [];
		for (const op of catalog.operations) {
			if (!op.page) continue;
			for (const key of [op.page.sizeKey, op.page.key]) {
				if (key && op.fields.some((f) => f.in === op.page?.in && f.key === key)) {
					clashes.push(`${label(op)}:${key}`);
				}
			}
		}

		expect(clashes).toEqual([]);
	});

	it('keeps the names of options sorted in every list', () => {
		const unsorted: string[] = [];
		for (const op of catalog.operations) {
			for (const f of everyField(op)) {
				const names = (f.options ?? []).map((o) => o.name);
				const sorted = [...names].sort((a, b) => a.localeCompare(b));
				if (JSON.stringify(names) !== JSON.stringify(sorted)) unsorted.push(`${label(op)}:${f.name}`);
			}
		}

		expect(unsorted).toEqual([]);
	});

	it('gives every field a group that the operation declares', () => {
		const bad: string[] = [];
		for (const op of catalog.operations) {
			const groups = new Set((op.groups ?? []).map((g) => g.name));
			for (const f of op.fields) if (f.group && !groups.has(f.group)) bad.push(`${label(op)}:${f.name}`);
		}

		expect(bad).toEqual([]);
	});

	it('keeps required fields out of collections', () => {
		const bad = catalog.operations.flatMap((op) =>
			op.fields.filter((f) => f.group && f.required).map((f) => `${label(op)}:${f.name}`),
		);

		expect(bad).toEqual([]);
	});

	it('gives a self ID only to path fields', () => {
		const bad = catalog.operations.flatMap((op) =>
			op.fields.filter((f) => f.selfId && f.in !== 'path').map((f) => `${label(op)}:${f.name}`),
		);

		expect(bad).toEqual([]);
	});
});

describe('catalog money and paging', () => {
	it('makes every operation that charges a write, so it is never repeated after a 5xx', () => {
		expect(chargesViolations()).toEqual([]);
	});

	it('names the answer list for every paged operation', () => {
		const bad = catalog.operations.filter((op) => op.page && op.list === undefined).map(label);

		expect(bad).toEqual([]);
	});

	it('gives every paged operation a way to know where the next page starts', () => {
		const bad = catalog.operations
			.filter((op) => op.page?.kind === 'cursor' && !op.page.next && !op.page.nextFrom)
			.map(label);

		expect(bad).toEqual([]);
	});
});
