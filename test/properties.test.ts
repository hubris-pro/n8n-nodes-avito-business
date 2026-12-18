import type { INodeProperties } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { Avito } from '../nodes/Avito/Avito.node';
import type { Catalog } from '../nodes/shared/catalog/types';
import {
	accessNote,
	catalogProperties,
	fieldProperty,
	marks,
	operationDescription,
	operationProperties,
	scopeNote,
} from '../nodes/shared/properties';
import { field, operation } from './helpers';

const byName = (props: INodeProperties[], name: string) => props.filter((p) => p.name === name);

describe('marks', () => {
	it('lists the paid tariff, the charge and the deprecation, in that order', () => {
		const op = operation({ tariff: 'Maximum tariff', charges: true, deprecated: 'use v2' });

		expect(marks(op)).toEqual(['Paid Tariff', 'Charges Balance', 'Deprecated']);
	});

	it('is empty for an ordinary operation', () => {
		expect(marks(operation())).toEqual([]);
	});
});

describe('descriptions', () => {
	it('puts the access note, then the scope, the deprecation and the description', () => {
		const op = operation({
			tariff: 'Maximum tariff',
			scopes: ['items:info'],
			deprecated: 'use v2',
			description: 'Get a thing.',
		});

		expect(operationDescription(op)).toBe(
			'Works only with the Maximum tariff. Scope: items:info. Deprecated: use v2 Get a thing.',
		);
	});

	it('adds the beta warning and the rate limit after the description', () => {
		const op = operation({ description: 'Get a thing.', beta: true, rateLimit: 30 });

		expect(operationDescription(op)).toBe(
			'Get a thing. Beta method: Avito may change it without notice. Avito allows 30 requests per minute.',
		);
	});

	it('writes access, money and several scopes in plain words', () => {
		const op = operation({ access: 'an Avito Jobs employer account', charges: true, scopes: ['a', 'b'] });

		expect(accessNote(op)).toBe(
			'Needs an Avito Jobs employer account. Spends money from the Avito wallet or the promotion budget.',
		);
		expect(scopeNote(op)).toBe('Scope: a or b.');
	});

	it('has no notes for an operation anyone can use', () => {
		expect(accessNote(operation())).toBeUndefined();
		expect(scopeNote(operation())).toBeUndefined();
	});
});

describe('operationProperties', () => {
	it('adds a notice for access and deprecation, shown only for the operation', () => {
		const op = operation({ tariff: 'Maximum tariff', deprecated: 'use v2' });

		const [notice] = operationProperties(op);

		expect(notice).toMatchObject({ name: 'accessNotice', type: 'notice' });
		expect(notice.displayName).toBe('Works only with the Maximum tariff. Deprecated: use v2');
		expect(notice.displayOptions).toEqual({ show: { resource: ['thing'], operation: ['get'] } });
	});

	it('adds no notice for an ordinary operation', () => {
		expect(byName(operationProperties(operation()), 'accessNotice')).toEqual([]);
	});

	it('adds Return All and Limit for a paged operation, with Limit hidden when returning all', () => {
		const op = operation({ page: { kind: 'offset', in: 'query', key: 'offset' } });

		const props = operationProperties(op);

		expect(byName(props, 'returnAll')[0]).toMatchObject({ displayName: 'Return All', type: 'boolean', default: false });
		const limit = byName(props, 'limit')[0];
		expect(limit).toMatchObject({ displayName: 'Limit', default: 50, typeOptions: { minValue: 1 } });
		expect(limit.displayOptions?.show).toMatchObject({ returnAll: [false] });
	});

	it('adds no paging parameters for an operation without paging', () => {
		const props = operationProperties(operation());

		expect(byName(props, 'returnAll')).toEqual([]);
		expect(byName(props, 'limit')).toEqual([]);
	});

	it('puts optional fields into a collection, sorted by name', () => {
		const op = operation({
			groups: [{ name: 'additionalFields', displayName: 'Additional Fields' }],
			fields: [
				field({ name: 'zeta', displayName: 'Zeta', type: 'string', group: 'additionalFields' }),
				field({ name: 'alpha', displayName: 'Alpha', type: 'string', group: 'additionalFields' }),
				field({ name: 'must', displayName: 'Must', type: 'string', required: true }),
			],
		});

		const props = operationProperties(op);

		const collection = byName(props, 'additionalFields')[0];
		expect(collection).toMatchObject({ displayName: 'Additional Fields', type: 'collection', placeholder: 'Add Field' });
		expect((collection.options as INodeProperties[]).map((o) => o.displayName)).toEqual(['Alpha', 'Zeta']);
		expect(byName(props, 'must')[0].required).toBe(true);
	});

	it('uses "Add Filter" for a filters collection and skips an empty collection', () => {
		const op = operation({
			groups: [
				{ name: 'filters', displayName: 'Filters' },
				{ name: 'unused', displayName: 'Unused' },
			],
			fields: [field({ name: 'a', type: 'string', group: 'filters' })],
		});

		const props = operationProperties(op);

		expect(byName(props, 'filters')[0].placeholder).toBe('Add Filter');
		expect(byName(props, 'unused')).toEqual([]);
	});

	it('adds the output file field for a file operation', () => {
		const op = operation({ output: { kind: 'binary', mime: 'application/pdf', fileName: 'a.pdf' } });

		const props = operationProperties(op);

		expect(byName(props, 'binaryPropertyName')[0]).toMatchObject({
			displayName: 'Put Output File in Field',
			default: 'data',
			required: true,
		});
	});

	it('shows extra properties only for the operation', () => {
		const extra: INodeProperties = { displayName: 'Extra', name: 'extra', type: 'string', default: '' };

		const props = operationProperties(operation(), [extra]);

		expect(byName(props, 'extra')[0].displayOptions?.show).toEqual({ resource: ['thing'], operation: ['get'] });
	});
});

describe('fieldProperty', () => {
	it('does not mark a self ID field required and says it can stay empty', () => {
		const property = fieldProperty(
			field({ name: 'userId', type: 'number', required: true, selfId: true, default: 0, description: 'Account.' }),
		);

		expect(property.required).toBeUndefined();
		expect(property.description).toBe('Account. Leave empty or 0 to use the account of the credential.');
	});

	it('names a binary field as an input and defaults to "data"', () => {
		const property = fieldProperty(field({ name: 'file', displayName: 'File', type: 'binary' }));

		expect(property).toMatchObject({ displayName: 'File (Input Binary Field)', type: 'string', default: 'data' });
	});

	it('shows lists as text with a hint', () => {
		const property = fieldProperty(field({ name: 'itemIds', type: 'numberList' }));

		expect(property).toMatchObject({ type: 'string', default: '', placeholder: 'e.g. 123456, 789012' });
		expect(property.description).toBe('Separate several values with commas.');
	});

	it('defaults a JSON array field to [] and an object field to {}', () => {
		expect(fieldProperty(field({ name: 'a', type: 'json', jsonKind: 'array' })).default).toBe('[]');
		expect(fieldProperty(field({ name: 'o', type: 'json', jsonKind: 'object' })).default).toBe('{}');
	});

	it('adds an example to a JSON field description', () => {
		const property = fieldProperty(field({ name: 'o', type: 'json', description: 'Data.', example: { a: 1 } }));

		expect(property.description).toBe('Data. Example: {"a":1}');
	});

	it('builds a fixed collection of rows and marks required children', () => {
		const property = fieldProperty(
			field({
				name: 'rows',
				type: 'fixedCollection',
				children: [
					field({ name: 'id', type: 'number', itemRequired: true, description: 'ID.' }),
					field({ name: 'note', type: 'string' }),
				],
			}),
		);

		expect(property).toMatchObject({ type: 'fixedCollection', typeOptions: { multipleValues: true } });
		const values = (property.options as Array<{ values: INodeProperties[] }>)[0].values;
		expect(values.map((v) => v.name)).toEqual(['id', 'note']);
		expect(values[0].description).toBe('Required. ID.');
	});

	it('keeps the options of an options field', () => {
		const property = fieldProperty(
			field({ name: 'kind', type: 'options', options: [{ name: 'A', value: 'a' }], default: 'a' }),
		);

		expect(property).toMatchObject({ type: 'options', options: [{ name: 'A', value: 'a' }], default: 'a' });
	});
});

describe('catalogProperties', () => {
	const catalog: Catalog = {
		node: 'avito',
		source: 'test',
		resources: [
			{ value: 'zeta', name: 'Zeta' },
			{ value: 'alpha', name: 'Alpha', note: 'Paid.' },
		],
		operations: [
			operation({ resource: 'alpha', value: 'b', name: 'Beta', action: 'Beta it', tariff: 'Max tariff', charges: true }),
			operation({ resource: 'alpha', value: 'a', name: 'Alpha', action: 'Alpha it', deprecated: 'old' }),
			operation({ resource: 'zeta', value: 'z', name: 'Zed', action: 'Zed it' }),
		],
	};

	it('sorts resources and defaults to the first', () => {
		const resource = byName(catalogProperties(catalog), 'resource')[0];

		expect((resource.options as Array<{ name: string }>).map((o) => o.name)).toEqual(['Alpha', 'Zeta']);
		expect(resource.default).toBe('alpha');
	});

	it('carries the note of a resource as its description', () => {
		const resource = byName(catalogProperties(catalog), 'resource')[0];

		expect((resource.options as Array<{ description?: string }>)[0].description).toBe('Paid.');
	});

	it('lists the operations of each resource sorted, with marks in the name and the action', () => {
		const operations = byName(catalogProperties(catalog), 'operation')[0];

		expect(operations.options).toMatchObject([
			{ name: 'Alpha (Deprecated)', action: 'Alpha it (Deprecated)', value: 'a' },
			{ name: 'Beta (Paid Tariff, Charges Balance)', action: 'Beta it (Paid Tariff, Charges Balance)', value: 'b' },
		]);
		expect(operations.default).toBe('a');
	});
});

describe('the Avito node description', () => {
	const props = new Avito().description.properties;

	it('has one operation list per resource', () => {
		const resources = (byName(props, 'resource')[0].options as Array<{ value: string }>).map((o) => o.value);
		const lists = byName(props, 'operation').map((p) => (p.displayOptions?.show?.resource as string[])[0]);

		expect(lists.sort()).toEqual([...resources].sort());
	});

	it('shows every parameter after the resource only for an operation', () => {
		const loose = props.filter(
			(p) => p.name !== 'resource' && !p.displayOptions?.show?.resource,
		);

		expect(loose.map((p) => p.name)).toEqual([]);
	});

	it('keeps the operation names of every list sorted', () => {
		const unsorted = byName(props, 'operation').filter((p) => {
			const names = (p.options as Array<{ name: string }>).map((o) => o.name);
			return JSON.stringify(names) !== JSON.stringify([...names].sort((a, b) => a.localeCompare(b)));
		});

		expect(unsorted).toEqual([]);
	});
});
