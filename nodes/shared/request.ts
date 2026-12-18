import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import type { CatalogField, CatalogOperation } from './catalog/types';
import { toDateOnly, toIsoUtc, toUnixSeconds } from './dates';

/** Reads typed parameter values; implemented by the node context, replaced in tests. */
export interface ParameterSource {
	get(name: string, fallback?: unknown): unknown;
	timeZone: string;
	fail(message: string): never;
}

export function parameterSource(ctx: IExecuteFunctions, itemIndex: number): ParameterSource {
	return {
		get: (name, fallback) => ctx.getNodeParameter(name, itemIndex, fallback),
		timeZone: ctx.getTimezone(),
		fail: (message) => {
			throw new NodeOperationError(ctx.getNode(), message, { itemIndex });
		},
	};
}

export type QueryValue = string | number | boolean | Array<string | number>;

/** One HTTP request of a catalog operation, before the account ID and paging are filled in. */
export interface RequestParts {
	/** Path with the path parameters filled in, except an empty account ID. */
	path: string;
	query: Record<string, QueryValue>;
	headers: Record<string, string>;
	/** JSON body, when the operation has one. */
	body?: IDataObject;
	/** Path parameters left empty that mean "the account of the credential". */
	selfIds: string[];
}

/** Put a value at a dotted path, creating the objects on the way. */
export function setPath(target: IDataObject, path: string, value: unknown): void {
	const keys = path.split('.');
	let node = target;
	for (const key of keys.slice(0, -1)) {
		if (typeof node[key] !== 'object' || node[key] === null || Array.isArray(node[key])) {
			node[key] = {};
		}
		node = node[key] as IDataObject;
	}
	node[keys[keys.length - 1]] = value as IDataObject[keyof IDataObject];
}

/** Value at a dotted path of an answer; "" is the answer itself. */
export function getPath(source: unknown, path: string | undefined): unknown {
	if (!path) return source;
	let node: unknown = source;
	for (const key of path.split('.')) {
		if (node === null || typeof node !== 'object') return undefined;
		node = (node as IDataObject)[key];
	}
	return node;
}

const isEmpty = (value: unknown) =>
	value === undefined ||
	value === null ||
	value === '' ||
	(Array.isArray(value) && value.length === 0);

function splitList(value: unknown): unknown[] {
	if (Array.isArray(value)) return value;
	if (value === undefined || value === null) return [];
	if (typeof value === 'number') return [value];
	return String(value)
		.split(/[,;\n]/)
		.map((part) => part.trim())
		.filter(Boolean);
}

const isEmptyObject = (value: unknown) =>
	!!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;

function convertDate(field: CatalogField, value: unknown, source: ParameterSource): unknown {
	const converted =
		field.dateFormat === 'date'
			? toDateOnly(value, source.timeZone)
			: field.dateFormat === 'unix'
				? toUnixSeconds(value, source.timeZone)
				: toIsoUtc(value, source.timeZone);
	if (converted === undefined)
		source.fail(`"${field.displayName}" is not a date: "${String(value)}".`);
	return converted;
}

/** Convert one parameter value into what Avito expects; `undefined` leaves the key out. */
export function convertValue(
	field: CatalogField,
	value: unknown,
	source: ParameterSource,
): unknown {
	switch (field.type) {
		case 'string':
			return isEmpty(value) ? undefined : String(value);
		case 'number': {
			if (isEmpty(value)) return undefined;
			const n = Number(value);
			if (!Number.isFinite(n))
				source.fail(`"${field.displayName}" must be a number, got "${String(value)}".`);
			return n;
		}
		case 'boolean':
			return value === true || value === 'true';
		case 'options':
			return isEmpty(value) ? undefined : value;
		case 'multiOptions':
			return isEmpty(value) ? undefined : splitList(value);
		case 'dateTime':
			return isEmpty(value) ? undefined : convertDate(field, value, source);
		case 'stringList': {
			const list = splitList(value).map(String);
			return list.length ? list : undefined;
		}
		case 'numberList': {
			const list = splitList(value).map((part) => {
				const n = Number(part);
				if (!Number.isFinite(n)) {
					source.fail(`"${field.displayName}" must list numbers, got "${String(part)}".`);
				}
				return n;
			});
			return list.length ? list : undefined;
		}
		case 'json': {
			if (isEmpty(value)) return undefined;
			let parsed: unknown = value;
			if (typeof value === 'string') {
				try {
					parsed = JSON.parse(value);
				} catch {
					source.fail(`"${field.displayName}" is not valid JSON.`);
				}
			}
			if (field.jsonKind === 'array' && !Array.isArray(parsed)) parsed = [parsed];
			if (Array.isArray(parsed) && parsed.length === 0) return undefined;
			if (isEmptyObject(parsed)) return undefined;
			return parsed;
		}
		case 'fixedCollection': {
			const rows = ((value as IDataObject | undefined)?.items ?? []) as IDataObject[];
			const list = rows
				.map((row) => {
					const item: IDataObject = {};
					for (const child of field.children ?? []) {
						const raw = row[child.name];
						// n8n fills every row with the defaults, so an untouched optional value equals its
						// default: leave it out rather than send a value the user did not choose.
						if (!child.itemRequired && (raw === undefined || isDefault(child, raw))) continue;
						const converted = convertValue(child, raw, source);
						if (converted !== undefined) setPath(item, child.key, converted);
					}
					return item;
				})
				.filter((item) => Object.keys(item).length > 0);
			return list.length ? list : undefined;
		}
		case 'binary':
			return isEmpty(value) ? undefined : String(value);
	}
}

/** Whether a value equals the default the field declares (what n8n puts in untouched rows). */
export function isDefault(field: CatalogField, value: unknown): boolean {
	const fallback = field.type === 'multiOptions' ? [] : field.default;
	return JSON.stringify(value ?? null) === JSON.stringify(fallback ?? null);
}

/** The value of a field from the node parameters, before conversion; undefined when not set. */
function rawValue(
	field: CatalogField,
	source: ParameterSource,
	groups: Map<string, IDataObject>,
): unknown {
	if (!field.group) return source.get(field.name, field.default);
	if (!groups.has(field.group))
		groups.set(field.group, (source.get(field.group, {}) ?? {}) as IDataObject);
	const group = groups.get(field.group) as IDataObject;
	return field.name in group ? group[field.name] : undefined;
}

function queryValue(field: CatalogField, value: unknown): QueryValue {
	if (Array.isArray(value)) {
		const list = value.map((v) => (typeof v === 'number' ? v : String(v)));
		return field.csv ? list.join(',') : list;
	}
	if (typeof value === 'number' || typeof value === 'boolean') return value;
	return String(value);
}

/** The request of a catalog operation from the node parameters. */
export function buildRequest(op: CatalogOperation, source: ParameterSource): RequestParts {
	const parts: RequestParts = { path: op.path, query: {}, headers: {}, selfIds: [] };
	const body: IDataObject = {};
	const groups = new Map<string, IDataObject>();
	for (const field of op.fields) {
		if (field.type === 'binary') continue;
		const converted = convertValue(field, rawValue(field, source, groups), source);
		// The account ID field shows 0 by default: 0 and empty both mean the account of the credential.
		if (converted === undefined || (field.selfId && converted === 0)) {
			if (field.selfId) {
				parts.selfIds.push(field.key);
				continue;
			}
			if (field.required && field.type !== 'boolean') {
				source.fail(`"${field.displayName}" is required.`);
			}
			continue;
		}
		switch (field.in) {
			case 'path':
				parts.path = parts.path.replace(
					`{${field.key}}`,
					encodeURIComponent(String(converted)),
				);
				break;
			case 'query':
				parts.query[field.key] = queryValue(field, converted);
				break;
			case 'header':
				parts.headers[field.key] = String(converted);
				break;
			case 'body':
				setPath(body, field.key, converted);
				break;
		}
	}
	for (const path of op.objects ?? []) {
		if (getPath(body, path) === undefined) setPath(body, path, {});
	}
	const hasBody = op.fields.some((f) => f.in === 'body') || (op.objects?.length ?? 0) > 0;
	if (hasBody || op.method === 'POST' || op.method === 'PUT' || op.method === 'PATCH') {
		parts.body = body;
	}
	return parts;
}

/** Fill the path parameters left for the account of the credential. */
export function fillSelfIds(parts: RequestParts, accountId: number | string): RequestParts {
	let path = parts.path;
	for (const key of parts.selfIds) path = path.replace(`{${key}}`, String(accountId));
	return { ...parts, path, selfIds: [] };
}

/** Query string in the order the parameters were set; lists repeat the key. */
export function queryString(query: Record<string, QueryValue>): string {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(query)) {
		if (Array.isArray(value)) for (const v of value) search.append(key, String(v));
		else search.append(key, String(value));
	}
	const text = search.toString();
	return text ? `?${text}` : '';
}
