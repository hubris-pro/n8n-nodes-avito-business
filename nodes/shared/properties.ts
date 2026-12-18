import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import type { Catalog, CatalogField, CatalogOperation } from './catalog/types';

/** Extra parameters of hand-written handlers, by `custom` name or by "resource.operation". */
export type ExtraProperties = Record<string, INodeProperties[]>;

const LIST_HINT = 'Separate several values with commas.';

function exampleText(example: unknown): string | undefined {
	if (example === undefined) return undefined;
	const text = JSON.stringify(example);
	return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

function describe(field: CatalogField): string | undefined {
	const parts = [field.description];
	if (field.selfId) parts.push('Leave empty or 0 to use the account of the credential.');
	if (field.type === 'stringList' || field.type === 'numberList') parts.push(LIST_HINT);
	if (field.type === 'json') {
		const example = exampleText(field.example);
		if (example) parts.push(`Example: ${example}`);
	}
	const text = parts.filter(Boolean).join(' ');
	return text || undefined;
}

/** One catalog field as an n8n parameter (without displayOptions). */
export function fieldProperty(field: CatalogField): INodeProperties {
	const base = {
		displayName: field.displayName,
		name: field.name,
		description: describe(field),
		...(field.required && !field.selfId ? { required: true } : {}),
	};
	switch (field.type) {
		case 'string':
			return { ...base, type: 'string', default: (field.default as string) ?? '' };
		case 'binary':
			return {
				...base,
				displayName: `${field.displayName} (Input Binary Field)`,
				type: 'string',
				default: 'data',
				description:
					`Name of the input binary field with the file. ${field.description ?? ''}`.trim(),
			};
		case 'number':
			return {
				...base,
				type: 'number',
				default: typeof field.default === 'number' ? field.default : 0,
				...(field.integer ? { typeOptions: { numberPrecision: 0 } } : {}),
			};
		case 'boolean':
			return { ...base, type: 'boolean', default: field.default === true };
		case 'options':
			return {
				...base,
				type: 'options',
				options: (field.options ?? []) as INodePropertyOptions[],
				default: field.default as string,
			};
		case 'multiOptions':
			return {
				...base,
				type: 'multiOptions',
				options: (field.options ?? []) as INodePropertyOptions[],
				default: [],
			};
		case 'dateTime':
			return { ...base, type: 'dateTime', default: '' };
		case 'stringList':
		case 'numberList':
			return {
				...base,
				type: 'string',
				default: '',
				placeholder:
					field.type === 'numberList' || /ids$/i.test(field.name)
						? 'e.g. 123456, 789012'
						: 'e.g. first, second',
			};
		case 'json':
			return {
				...base,
				type: 'json',
				default: field.jsonKind === 'array' ? '[]' : '{}',
			};
		case 'fixedCollection':
			return {
				...base,
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Item',
				default: {},
				options: [
					{
						displayName: 'Item',
						name: 'items',
						values: (field.children ?? []).map((child) => {
							const property = fieldProperty(child);
							if (child.itemRequired)
								property.description = `Required. ${property.description ?? ''}`.trim();
							return property;
						}),
					},
				],
			};
	}
}

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

/** Marks in the operation and action lists: what the method needs or does with money. */
export function marks(op: CatalogOperation): string[] {
	const list: string[] = [];
	if (op.tariff) list.push('Paid Tariff');
	if (op.charges) list.push('Charges Balance');
	if (op.deprecated) list.push('Deprecated');
	return list;
}

const marked = (op: CatalogOperation, text: string) => {
	const list = marks(op);
	return list.length ? `${text} (${list.join(', ')})` : text;
};

/** What the operation needs from the account, in plain words; undefined when any account can use it. */
export function accessNote(op: CatalogOperation): string | undefined {
	const notes: string[] = [];
	if (op.tariff) notes.push(`Works only with the ${op.tariff}.`);
	if (op.access) notes.push(`Needs ${op.access}.`);
	if (op.charges) notes.push('Spends money from the Avito wallet or the promotion budget.');
	return notes.length ? notes.join(' ') : undefined;
}

/** The OAuth scope of the method, for apps that use the authorization code flow. */
export function scopeNote(op: CatalogOperation): string | undefined {
	if (!op.scopes?.length) return undefined;
	return `Scope: ${op.scopes.join(' or ')}.`;
}

export function operationDescription(op: CatalogOperation): string {
	// Access, money and the scope come first: the operation list shows only the start.
	const notes = [accessNote(op), scopeNote(op)];
	if (op.deprecated) notes.push(`Deprecated: ${op.deprecated}`);
	notes.push(op.description);
	if (op.beta) notes.push('Beta method: Avito may change it without notice.');
	if (op.rateLimit) notes.push(`Avito allows ${op.rateLimit} requests per minute.`);
	return notes.filter(Boolean).join(' ');
}

/** Parameters of one operation: required fields, collections, pagination, file output. */
export function operationProperties(
	op: CatalogOperation,
	extra: INodeProperties[] = [],
): INodeProperties[] {
	const show = { resource: [op.resource], operation: [op.value] };
	const props: INodeProperties[] = [];
	const notices = [accessNote(op), op.deprecated ? `Deprecated: ${op.deprecated}` : undefined].filter(
		Boolean,
	);
	if (notices.length) {
		props.push({
			displayName: notices.join(' '),
			name: 'accessNotice',
			type: 'notice',
			default: '',
			displayOptions: { show },
		});
	}
	for (const field of op.fields.filter((f) => !f.group)) {
		props.push({ ...fieldProperty(field), displayOptions: { show } });
	}
	if (op.page) {
		props.push(
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { ...show, returnAll: [false] } },
			},
		);
	}
	for (const group of op.groups ?? []) {
		const options = op.fields
			.filter((f) => f.group === group.name)
			.map(fieldProperty)
			.sort((a, b) => a.displayName.localeCompare(b.displayName));
		if (!options.length) continue;
		props.push({
			displayName: group.displayName,
			name: group.name,
			type: 'collection',
			placeholder: group.name === 'filters' ? 'Add Filter' : 'Add Field',
			default: {},
			options,
			displayOptions: { show },
		});
	}
	if (op.output?.kind === 'binary') {
		props.push({
			displayName: 'Put Output File in Field',
			name: 'binaryPropertyName',
			type: 'string',
			default: 'data',
			required: true,
			description: 'Name of the output binary field to put the file in',
			displayOptions: { show },
		});
	}
	for (const property of extra) {
		props.push({
			...property,
			displayOptions: { show: { ...show, ...(property.displayOptions?.show ?? {}) } },
		});
	}
	return props;
}

/** Resource, operation and field parameters of a whole node. */
export function catalogProperties(
	catalog: Catalog,
	extra: ExtraProperties = {},
): INodeProperties[] {
	const resources = [...catalog.resources].sort(byName);
	const firstResource = resources[0].value;
	const props: INodeProperties[] = [
		{
			displayName: 'Resource',
			name: 'resource',
			type: 'options',
			noDataExpression: true,
			options: resources.map((r) =>
				r.note ? { name: r.name, value: r.value, description: r.note } : { name: r.name, value: r.value },
			),
			default: firstResource,
		},
	];
	for (const resource of resources) {
		const options = catalog.operations
			.filter((o) => o.resource === resource.value)
			.map((o) => ({
				name: marked(o, o.name),
				value: o.value,
				action: marked(o, o.action),
				description: operationDescription(o),
			}))
			.sort(byName);
		const firstOperation = options[0].value;
		props.push({
			displayName: 'Operation',
			name: 'operation',
			type: 'options',
			noDataExpression: true,
			displayOptions: { show: { resource: [resource.value] } },
			options,
			default: firstOperation,
		});
	}
	for (const op of catalog.operations) {
		props.push(
			...operationProperties(op, [
				...((op.custom && extra[op.custom]) || []),
				...(extra[`${op.resource}.${op.value}`] ?? []),
			]),
		);
	}
	return props;
}
