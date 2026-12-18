#!/usr/bin/env node
// Builds nodes/shared/catalog/avito.json from the official Avito API catalog in .specs/avito-dump.json
// (taken in a browser from www.avito.ru/web/1/openapi/list and /web/1/openapi/info/<slug>, see
// scripts/README.md). Avito documents its API in Russian only: every text goes through
// scripts/gen/translations.json, and a text without a translation fails the build.
//
//   node scripts/gen/build-catalog.mjs            build; fails on a missing translation
//   node scripts/gen/build-catalog.mjs --report   also write scripts/gen/out/missing-translations.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enumDescriptions, makeDeref, plainText, requestOf, responseOf, shortText } from './schema.mjs';
import { HEADERS, OPERATIONS, RESOURCES, SECTIONS, WORDS } from './overrides.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPORT = process.argv.includes('--report');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const DUMP = readJson('.specs/avito-dump.json');
const TEXTS = readJson('scripts/gen/translations.json').texts;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const CYRILLIC = /[\u0400-\u04FF]/;

// ---------- texts ----------

const missing = {};
const usedTexts = new Set();

/**
 * English text of a Russian one. Boolean fields ask for a "Whether …" sentence, so their texts
 * are keyed apart.
 */
function tr(ru, kind = '') {
	const text = String(ru ?? '').trim();
	if (!text) return '';
	if (!CYRILLIC.test(text)) return text;
	const key = kind ? `${kind}: ${text}` : text;
	usedTexts.add(key);
	const en = TEXTS[key];
	if (typeof en === 'string' && /^(op|whether):/i.test(en.trim()))
		throw new Error(`translation of "${key}" keeps the key prefix: "${en}"`);
	if (typeof en === 'string' && en.trim()) return en.trim();
	missing[key] = '';
	return '';
}

// ---------- naming ----------

const words = (text) =>
	String(text)
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean);

function camel(parts) {
	const list = parts.flatMap(words).map((w) => w.toLowerCase());
	return list.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
}

function humanize(key) {
	return words(key)
		.map((w) => WORDS[w.toLowerCase()] ?? w[0].toUpperCase() + w.slice(1).toLowerCase())
		.join(' ');
}

const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with', 'via', 'per']);

function titleCase(sentence) {
	return sentence
		.replace(/[.\s]+$/, '')
		.trim()
		.split(/\s+/)
		.map((w, i) => {
			const bare = w.toLowerCase().replace(/[^a-z0-9]/g, '');
			if (WORDS[bare] && bare === w.toLowerCase()) return WORDS[bare];
			if (i > 0 && SMALL.has(w.toLowerCase())) return w.toLowerCase();
			if (/[A-Z].*[A-Z]/.test(w) || /\d/.test(w)) return w;
			return w[0].toUpperCase() + w.slice(1);
		})
		.join(' ');
}

function sentenceCase(text) {
	const t = text.replace(/[.\s]+$/, '').trim();
	return t ? t[0].toUpperCase() + t.slice(1) : t;
}

const VALUE_NAMES = { asc: 'Ascending', desc: 'Descending' };

function humanizeValue(value) {
	const v = String(value);
	if (VALUE_NAMES[v.toLowerCase()]) return VALUE_NAMES[v.toLowerCase()];
	if (/^-?\d+$/.test(v)) return v;
	const list = words(v);
	if (!list.length) return v;
	return list
		.map((w, i) => {
			const lower = w.toLowerCase();
			if (WORDS[lower]) return WORDS[lower];
			return i === 0 ? lower[0].toUpperCase() + lower.slice(1) : lower;
		})
		.join(' ');
}

function dedupeOptionNames(options) {
	const seen = new Map();
	for (const o of options) seen.set(o.name, (seen.get(o.name) ?? 0) + 1);
	for (const o of options) if (seen.get(o.name) > 1) o.name = `${o.name} (${o.value})`;
}

/** A Russian description without the list of its values: the options describe them. */
function stripEnumList(text, values) {
	let cut = text.length;
	for (const value of values) {
		const re = new RegExp(
			`(?:^|[\\s:,;(*•])-?\\s*[\`"']?${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\`"']?\\s*(?:—|–|-|:|=)`,
		);
		const m = re.exec(text);
		if (m && m.index < cut) cut = m.index;
	}
	return text.slice(0, cut).replace(/[\s:,;—–*•-]+$/, '').trim();
}

// ---------- sections ----------

const listedSlugs = new Set(DUMP.list.map((entry) => entry.slug));
for (const entry of DUMP.list) {
	if (!SECTIONS[entry.slug])
		throw new Error(`new API section "${entry.slug}" (${entry.title}): decide it in SECTIONS of overrides.mjs`);
}
const staleSections = Object.keys(SECTIONS).filter((slug) => !listedSlugs.has(slug));
if (staleSections.length) throw new Error(`SECTIONS name sections Avito no longer has: ${staleSections.join(', ')}`);
for (const [slug, conf] of Object.entries(SECTIONS)) {
	if (!conf.include && !conf.reason) throw new Error(`section ${slug} is left out without a reason`);
}

const sections = DUMP.list
	.filter((entry) => SECTIONS[entry.slug].include)
	.map((entry) => {
		const info = DUMP.info[entry.slug];
		if (!info || info.status !== 200) throw new Error(`section ${entry.slug}: the dump has no document (HTTP ${info?.status})`);
		const doc = JSON.parse(info.text);
		const spec = typeof doc.swagger === 'string' ? JSON.parse(doc.swagger) : doc.swagger;
		if (!spec?.paths) throw new Error(`section ${entry.slug}: no OpenAPI document`);
		return { slug: entry.slug, title: entry.title, conf: SECTIONS[entry.slug], spec, deref: makeDeref(spec) };
	});

// ---------- fields ----------

const SCALARS = new Set(['string', 'integer', 'number', 'boolean']);
const DATE_ONLY = /YYYY-MM-DD(?!T|\s*[Hh]|\s*hh)|(^|\W)date(\W|$)/i;
const DATE_TIME = /date-?time|rfc\s*3339|iso\s*8601/i;

function kindOf(deref, schema) {
	const s = deref(schema);
	if (!s) return 'unknown';
	if (s.type === 'array' || (s.items && !s.properties)) {
		const item = deref(s.items);
		if (item && (item.properties || item.type === 'object' || item.oneOf || item.anyOf)) return 'objectList';
		return 'scalarList';
	}
	if (s.oneOf || s.anyOf) return 'json';
	if (s.properties) return 'object';
	if (s.type === 'object') return 'json';
	return 'scalar';
}

const isSimpleObject = (deref, schema) => {
	const s = deref(schema);
	const values = Object.values(s?.properties ?? {});
	return values.length > 0 && values.every((v) => ['scalar', 'scalarList'].includes(kindOf(deref, v)));
};

/** Russian description of a schema or parameter, without HTML. */
const ruText = (...candidates) => plainText(candidates.find((c) => typeof c === 'string' && c.trim()) ?? '');

/**
 * One scalar (or list of scalars) field. `spec.key` is the request key, `spec.segs` the name parts.
 */
function scalarField(deref, spec) {
	const s = deref(spec.schema) ?? {};
	const list = s.type === 'array' || (s.items && !s.properties);
	const item = list ? (deref(s.items) ?? {}) : s;
	const ruFull = ruText(spec.description, spec.schema?.description, s.description);
	const values = item.enum;
	const ruShort = shortText(values?.length ? stripEnumList(ruFull, values) : ruFull, 300);
	const field = {
		name: spec.name ?? camel(spec.segs),
		displayName: spec.displayName ?? humanize(spec.segs.join(' ')),
		type: 'string',
		in: spec.location,
		key: spec.key,
		required: spec.required || undefined,
		group: spec.required ? undefined : spec.group,
		default: '',
	};
	const hints = [ruFull, s.format ?? '', s.pattern ?? '', typeof s.example === 'string' ? s.example : ''].join(' ');
	if (values?.length) {
		const ruValues = enumDescriptions(ruFull, values);
		field.type = list ? 'multiOptions' : 'options';
		field.options = values
			.map((value) => {
				const description = ruValues[value] ? sentenceCase(tr(ruValues[value])) : undefined;
				return { name: humanizeValue(value), value, description: description || undefined };
			})
			.sort((a, b) => a.name.localeCompare(b.name));
		dedupeOptionNames(field.options);
		field.default = list ? [] : (s.default ?? values[0]);
	} else if (list) {
		field.type = item.type === 'integer' || item.type === 'number' ? 'numberList' : 'stringList';
	} else if (s.type === 'boolean') {
		field.type = 'boolean';
		field.default = s.default === true;
	} else if ((s.type === 'integer' || s.type === 'number') && /unix|timestamp/i.test(hints)) {
		field.type = 'dateTime';
		field.dateFormat = 'unix';
	} else if (s.type === 'integer' || s.type === 'number') {
		field.type = 'number';
		field.default = typeof s.default === 'number' ? s.default : 0;
		if (s.type === 'integer') field.integer = true;
	} else if (s.format === 'binary') {
		field.type = 'binary';
		field.default = 'data';
	} else if (
		s.format === 'date' ||
		/^\^?\\d\{4\}-\\d\{2\}-\\d\{2\}\$?$/.test(s.pattern ?? '') ||
		// A string whose example is a plain date ("2024-12-01") is a date even without a format.
		(s.type === 'string' && typeof s.example === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.example)) ||
		(s.type === 'string' && /YYYY-MM-DD(?!T|\s*[Hh]|\s*hh)/.test(hints) && !DATE_TIME.test(s.format ?? ''))
	) {
		field.type = 'dateTime';
		field.dateFormat = 'date';
	} else if (
		DATE_TIME.test(s.format ?? '') ||
		(s.type === 'string' && DATE_TIME.test(hints)) ||
		(s.type === 'string' && typeof s.example === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s.example))
	) {
		field.type = 'dateTime';
		field.dateFormat = 'dateTime';
	} else {
		field.default = typeof s.default === 'string' ? s.default : '';
	}
	if (field.type === 'boolean') {
		field.description = ruShort ? tr(ruShort, 'whether') : `Whether to set ${field.displayName.toLowerCase()}`;
	} else {
		field.description = ruShort ? tr(ruShort) : undefined;
	}
	if (!field.description) delete field.description;
	return field;
}

/** A small JSON example of a schema, shown in the description of JSON fields. */
function exampleOf(deref, schema, depth = 0) {
	const s = deref(schema);
	if (!s || depth > 6) return undefined;
	if (s.example !== undefined && depth > 0 && typeof s.example !== 'object') return s.example;
	if (s.oneOf || s.anyOf) return exampleOf(deref, (s.oneOf ?? s.anyOf)[0], depth + 1);
	if (s.type === 'array' || s.items) {
		const item = exampleOf(deref, s.items, depth + 1);
		return item === undefined ? [] : [item];
	}
	if (s.properties) {
		const out = {};
		for (const [k, v] of Object.entries(s.properties).slice(0, 8)) out[k] = exampleOf(deref, v, depth + 1);
		return out;
	}
	if (s.enum) return s.enum[0];
	if (s.type === 'integer' || s.type === 'number') return 0;
	if (s.type === 'boolean') return false;
	return '';
}

const GROUP_NAMES = { filter: ['filters', 'Filters'], filters: ['filters', 'Filters'] };

/** Fields of an object schema in the body; nested objects are flattened, deeper parts become JSON fields. */
function objectFields(ctx, schema, prefix, parentRequired, group, depth) {
	const { deref } = ctx;
	const s = deref(schema);
	const required = new Set(Array.isArray(s?.required) ? s.required : []);
	for (const key of Object.keys(s?.properties ?? {})) {
		if (depth === 0 && ctx.pageKeys.has(key)) continue;
		const child = s.properties[key];
		const segs = [...prefix, key];
		const kind = kindOf(deref, child);
		const childSchema = deref(child) ?? {};
		const isRequired = parentRequired && (required.has(key) || (childSchema.minItems ?? 0) >= 1);
		const keyPath = segs.join('.');
		const ruDesc = ruText(child.description, childSchema.description);
		if (kind === 'scalar' || kind === 'scalarList') {
			ctx.fields.push(
				scalarField(deref, {
					schema: child,
					segs,
					key: keyPath,
					location: 'body',
					required: isRequired,
					group,
					displayName: humanize((depth === 0 ? [key] : segs.slice(-2)).join(' ')),
				}),
			);
		} else if (kind === 'object' && depth < 3) {
			const [groupName, groupLabel] = GROUP_NAMES[key] ?? [camel([key]), humanize(key)];
			const childGroup = depth === 0 ? groupName : group;
			if (isRequired) ctx.objects.push(keyPath);
			if (!isRequired && depth === 0 && !ctx.groups.has(groupName)) ctx.groups.set(groupName, groupLabel);
			objectFields(ctx, child, segs, isRequired, isRequired ? undefined : childGroup, depth + 1);
		} else if (kind === 'objectList' && depth < 2 && isSimpleObject(deref, childSchema.items)) {
			const itemSchema = deref(childSchema.items);
			const itemRequired = new Set(Array.isArray(itemSchema.required) ? itemSchema.required : []);
			const children = Object.keys(itemSchema.properties).map((childKey) => {
				const f = scalarField(deref, {
					schema: itemSchema.properties[childKey],
					segs: [childKey],
					key: childKey,
					location: 'body',
					required: false,
				});
				if (itemRequired.has(childKey)) f.itemRequired = true;
				return f;
			});
			const description = ruDesc ? tr(shortText(ruDesc, 300)) : undefined;
			ctx.fields.push({
				name: camel(segs),
				displayName: humanize(segs.slice(-2).join(' ')),
				type: 'fixedCollection',
				in: 'body',
				key: keyPath,
				required: isRequired || undefined,
				group: isRequired ? undefined : group,
				description: description || undefined,
				default: {},
				children,
			});
		} else {
			const description = ruDesc ? tr(shortText(ruDesc, 300)) : undefined;
			const array = kind === 'objectList' || kind === 'scalarList';
			ctx.fields.push({
				name: camel(segs),
				displayName: humanize(segs.slice(-2).join(' ')),
				type: 'json',
				in: 'body',
				key: keyPath,
				jsonKind: array ? 'array' : 'object',
				required: isRequired || undefined,
				group: isRequired ? undefined : group,
				description: description || undefined,
				default: array ? '[]' : '{}',
				example: exampleOf(deref, child),
			});
		}
	}
}

// ---------- pagination and answers ----------

const SIZE_KEYS = ['per_page', 'perPage', 'limit', 'pageSize', 'page_size', 'batchSize'];
const META_KEYS = new Set(['meta', 'pagination', 'total', 'totalCount', 'total_count', 'dataTotalCount', 'hasMore', 'has_more', 'count', 'cursor', 'timestamp', 'error', 'errors', 'nextCursor', 'next_cursor']);

/** Dotted path of the first key with one of the names, depth first, at most 3 levels down. */
function findKeyPath(deref, schema, names, depth = 0) {
	const s = deref(schema);
	if (!s?.properties || depth > 2) return undefined;
	for (const name of names) if (s.properties[name]) return name;
	for (const [key, value] of Object.entries(s.properties)) {
		const inner = findKeyPath(deref, value, names, depth + 1);
		if (inner) return `${key}.${inner}`;
	}
	return undefined;
}

/** Path of the list of objects in an answer: "" for a list answer, undefined when there is none or several. */
function listPathOf(deref, schema, strict) {
	const s = deref(schema);
	if (!s) return undefined;
	if (kindOf(deref, s) === 'objectList') return '';
	const found = [];
	const walk = (node, prefix, depth) => {
		const n = deref(node);
		for (const [key, value] of Object.entries(n?.properties ?? {})) {
			const kind = kindOf(deref, value);
			if (kind === 'objectList') found.push({ path: [...prefix, key].join('.'), siblings: Object.keys(n.properties) });
			else if (kind === 'object' && depth < 1) walk(value, [...prefix, key], depth + 1);
		}
	};
	walk(s, [], 0);
	if (found.length !== 1) return undefined;
	if (strict) {
		// Only when everything next to the list is paging or status information.
		const [hit] = found;
		const top = hit.path.split('.')[0];
		const others = Object.keys(s.properties ?? {}).filter((k) => k !== top);
		if (others.some((k) => !META_KEYS.has(k))) return undefined;
		const inner = hit.siblings.filter((k) => k !== hit.path.split('.').pop());
		if (hit.path.includes('.') && inner.some((k) => !META_KEYS.has(k))) return undefined;
	}
	return found[0].path;
}

function detectPage(deref, params, bodySchema, answerSchema) {
	const query = new Map(params.filter((p) => p.in === 'query').map((p) => [p.name, deref(p.schema) ?? {}]));
	const bodyProps = deref(bodySchema)?.properties ?? {};
	const body = new Map(Object.entries(bodyProps).map(([k, v]) => [k, deref(v) ?? {}]));
	for (const [where, names] of [
		['query', query],
		['body', body],
	]) {
		const sizeKey = SIZE_KEYS.find((k) => names.has(k));
		let kind;
		let key;
		if (names.has('page')) [kind, key] = ['page', 'page'];
		else if (names.has('offset') && sizeKey) [kind, key] = ['offset', 'offset'];
		else if (names.has('cursor')) [kind, key] = ['cursor', 'cursor'];
		if (!kind) continue;
		const list = listPathOf(deref, answerSchema, false);
		if (list === undefined) return { warning: `paging parameters but no list in the answer` };
		const size = sizeKey ? names.get(sizeKey) : undefined;
		const page = { kind, in: where, key, list };
		if (sizeKey) page.sizeKey = sizeKey;
		if (typeof size?.maximum === 'number') page.max = size.maximum;
		if (typeof size?.minimum === 'number' && size.minimum > 1) page.min = size.minimum;
		if (kind === 'page') {
			const p = names.get('page');
			page.firstPage = p.minimum === 0 || p.default === 0 ? 0 : 1;
		}
		if (kind === 'offset' && typeof names.get('offset').maximum === 'number') page.maxOffset = names.get('offset').maximum;
		const total = findKeyPath(deref, answerSchema, ['total', 'totalCount', 'total_count', 'dataTotalCount']);
		const hasNext = findKeyPath(deref, answerSchema, ['hasMore', 'has_more', 'hasNext']);
		const pageCount = findKeyPath(deref, answerSchema, ['pages', 'pageCount', 'pages_count', 'totalPages']);
		if (total) page.total = total;
		if (hasNext) page.hasNext = hasNext;
		if (pageCount && kind === 'page') page.pageCount = pageCount;
		if (kind === 'cursor') {
			const next = findKeyPath(deref, answerSchema, ['nextCursor', 'next_cursor', 'cursor']);
			if (next) page.next = next;
			else page.nextFrom = 'id';
		}
		return { page };
	}
	return {};
}

// ---------- operations ----------

const READ_VERBS = /^(get|list|search|find|check|calculate|view|download|fetch|show|count|estimate|preview|receive|retrieve|read)\b/i;
const warnings = [];
const excluded = [];

function resourceOf(section, apiPath) {
	for (const rule of RESOURCES) {
		if (rule.paths?.some((re) => re.test(apiPath))) {
			if (!rule.section && !rule.sections) return rule;
			if ((rule.sections ?? [rule.section]).includes(section.slug)) return rule;
		}
	}
	for (const rule of RESOURCES) {
		if (rule.paths) continue;
		if ((rule.sections ?? [rule.section]).includes(section.slug)) return rule;
	}
	throw new Error(`no resource for ${apiPath} (section ${section.slug})`);
}

function scopesOf(raw, spec) {
	const security = raw.security ?? spec.security ?? [];
	const scopes = security.flatMap((entry) =>
		Object.entries(entry)
			.filter(([name]) => /authorizationcode/i.test(name))
			.flatMap(([, list]) => list ?? []),
	);
	return [...new Set(scopes)];
}

function mergeParams(deref, pathItem, raw) {
	const byKey = new Map();
	for (const p of [...(pathItem.parameters ?? []), ...(raw.parameters ?? [])]) {
		const param = deref(p);
		if (param?.name) byKey.set(`${param.in}:${param.name}`, param);
	}
	return [...byKey.values()];
}

const normalized = (name) => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');

/** The placeholder of the path that a path parameter fills; a parameter without one fails the build. */
function placeholderFor(apiPath, name, key) {
	const placeholders = [...apiPath.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
	const exact = placeholders.find((p) => p === name) ?? placeholders.find((p) => normalized(p) === normalized(name));
	if (!exact) throw new Error(`${key}: path parameter ${name} has no {placeholder} in the path`);
	return exact;
}

const FILE_TYPES = /^(application\/(pdf|octet-stream|zip|vnd\.)|audio\/|image\/|video\/|text\/csv)/;

function buildOperation(section, method, apiPath, raw, pathItem) {
	const key = `${method.toUpperCase()} ${apiPath}`;
	const ov = OPERATIONS[key] ?? {};
	if (ov.exclude) {
		excluded.push(`${key}: ${ov.exclude}`);
		return undefined;
	}
	const { deref, spec } = section;
	const summaryRu = plainText(raw.summary).replace(/\s*\((deprecated|устарел[а-я]*)\)\s*/gi, ' ').trim();
	const summaryEn = ov.action ?? tr(summaryRu, 'op');
	// Avito marks deprecation with the flag, in the summary, or only in the text of the description.
	const deprecated =
		raw.deprecated === true ||
		/\bdeprecated\b|устарел/i.test(plainText(raw.summary)) ||
		/метод (объявлен )?устарев|устаревший метод|метод устарел/i.test(plainText(raw.description));
	if (deprecated && !ov.deprecated) throw new Error(`${key} is deprecated: say why and what replaces it in OPERATIONS`);

	const params = mergeParams(deref, pathItem, raw);
	const request = requestOf(raw, deref);
	const answer = responseOf(raw, deref);
	const detected = ov.page === false ? {} : ov.page ? { page: ov.page } : detectPage(deref, params, request.schema, answer.schema);
	if (detected.warning) warnings.push(`${key}: ${detected.warning}`);
	const page = detected.page ? { ...detected.page, ...(ov.pagePatch ?? {}) } : undefined;
	if (ov.pagePatch && !detected.page) throw new Error(`${key}: pagePatch without paging`);
	const list = ov.list !== undefined ? ov.list : page ? page.list : undefined;
	if (page) delete page.list;

	const ctx = { deref, fields: [], groups: new Map(), objects: [], pageKeys: new Set() };
	if (page?.in === 'body') for (const k of [page.key, page.sizeKey]) if (k) ctx.pageKeys.add(k);

	for (const p of params) {
		if (p.in === 'cookie') continue;
		if (p.in === 'query' && page?.in === 'query' && (p.name === page.key || p.name === page.sizeKey)) continue;
		if (p.in === 'header') {
			const rule = HEADERS[p.name.toLowerCase()];
			if (rule === undefined) throw new Error(`${key}: header ${p.name} is not decided in HEADERS`);
			if (rule === false) continue;
			const required = !!p.required;
			ctx.fields.push({
				name: rule.name,
				displayName: rule.displayName,
				type: 'string',
				in: 'header',
				key: p.name,
				required: required || undefined,
				group: required ? undefined : 'additionalFields',
				description: rule.description,
				default: rule.default ?? '',
			});
			continue;
		}
		const selfId = p.in === 'path' && /^user_?id$/i.test(p.name);
		const required = p.in === 'path' || !!p.required;
		const field = scalarField(deref, {
			schema: p.schema ?? {},
			description: p.description,
			segs: [p.name],
			// Avito sometimes names a path parameter differently from its placeholder ("item_id" for
			// "{itemId}"): the placeholder is what the request needs.
			key: p.in === 'path' ? placeholderFor(apiPath, p.name, key) : p.name,
			location: p.in,
			required,
			group: 'additionalFields',
			...(selfId ? { name: 'userId', displayName: 'User ID' } : {}),
		});
		// A list Avito takes as one comma-separated value ("statuses=a,b"), as the document declares.
		if (p.in === 'query' && p.explode === false && /List$|multiOptions/.test(field.type)) field.csv = true;
		if (selfId) {
			field.selfId = true;
			field.type = 'number';
			field.integer = true;
			field.default = 0;
			field.description = 'ID of the Avito account.';
		}
		ctx.fields.push(field);
	}

	// n8n drops the body of every GET request: such a method cannot work from a node.
	if (method === 'get' && request.type !== 'none')
		throw new Error(`${key}: a GET with a request body cannot be sent from n8n; exclude it with a reason`);

	let contentType;
	if (request.type === 'json') {
		const body = deref(request.schema) ?? {};
		const bodyKind = kindOf(deref, body);
		if (bodyKind === 'object') objectFields(ctx, body, [], true, 'additionalFields', 0);
		else if (bodyKind !== 'unknown') {
			const array = bodyKind === 'objectList' || bodyKind === 'scalarList';
			const ruDesc = ruText(request.schema?.description, body.description);
			ctx.fields.push({
				name: 'requestBody',
				displayName: 'Body',
				type: 'json',
				in: 'body',
				key: '',
				jsonKind: array ? 'array' : 'object',
				required: true,
				description: ruDesc ? tr(shortText(ruDesc, 300)) || undefined : undefined,
				default: array ? '[]' : '{}',
				example: exampleOf(deref, body),
			});
		}
	} else if (request.type === 'multipart') {
		contentType = 'multipart';
		const body = deref(request.schema) ?? {};
		const required = new Set(Array.isArray(body.required) ? body.required : []);
		for (const [prop, schema] of Object.entries(body.properties ?? {})) {
			const s = deref(schema) ?? {};
			const item = s.type === 'array' ? deref(s.items) ?? {} : s;
			const isFile = item.format === 'binary' || s.format === 'binary';
			const field = scalarField(deref, {
				schema: isFile ? { type: 'string', format: 'binary', description: s.description } : schema,
				segs: [prop.replace(/\[\]$/, '')],
				key: prop,
				location: 'body',
				required: required.has(prop),
				group: 'additionalFields',
			});
			ctx.fields.push(field);
		}
	} else if (request.type !== 'none') {
		throw new Error(`${key}: request content ${request.type} is not supported`);
	}

	for (const [fieldKey, change] of Object.entries(ov.fields ?? {})) {
		const target = ctx.fields.find((f) => f.key === fieldKey);
		if (!target) throw new Error(`${key}: OPERATIONS fields name "${fieldKey}", which the method does not have`);
		Object.assign(target, change);
		if (change.required === true) delete target.group;
		if (change.options) {
			target.options = [...change.options].sort((a, b) => a.name.localeCompare(b.name));
			if (change.default === undefined) target.default = target.type === 'multiOptions' ? [] : target.options[0].value;
		}
	}

	for (const match of apiPath.matchAll(/\{([^}]+)\}/g)) {
		if (!ctx.fields.some((f) => f.in === 'path' && f.key === match[1]))
			throw new Error(`${key}: no path parameter fills {${match[1]}}`);
	}

	const resource = ov.resource
		? RESOURCES.find((r) => r.value === ov.resource) ?? (() => { throw new Error(`${key}: unknown resource ${ov.resource}`); })()
		: resourceOf(section, apiPath);
	if (!summaryEn && !CYRILLIC.test(summaryRu)) throw new Error(`${key}: no summary`);
	const name = ov.name ?? titleCase(summaryEn || 'Untitled');
	const value = ov.value ?? camel(words(name));
	const descriptionRu = shortText(plainText(raw.description).replace(/\s*\((deprecated|устарел[а-я]*)\)\s*/gi, ' '), 300);
	const descriptionEn = ov.description ?? (descriptionRu && descriptionRu !== `${summaryRu}.` ? tr(descriptionRu) : '');
	// A call that spends money is a write even when it only reads: it must never be repeated.
	const write = ov.charges ? true : (ov.write ?? (method === 'get' ? false : !READ_VERBS.test(summaryEn)));

	let output = ov.output;
	if (!output && answer.types.length && answer.types.every((t) => FILE_TYPES.test(t))) {
		const mime = answer.types[0];
		const ext = mime.includes('pdf') ? 'pdf' : mime.split('/')[1]?.split(/[;+]/)[0] ?? 'bin';
		output = { kind: 'binary', mime, fileName: `${camel(words(name))}.${ext}` };
	}

	const rateLimit = Number(raw['x-rate-limiter']?.default ?? raw['x-rate-limiter']);
	const operation = {
		resource: resource.value,
		value,
		name,
		action: ov.action ? ov.action : sentenceCase(summaryEn || name),
		description: sentenceCase(descriptionEn || summaryEn || name) + '.',
		method: method.toUpperCase(),
		path: apiPath,
		write,
		scopes: scopesOf(raw, spec),
		tariff: ov.tariff === false ? undefined : (ov.tariff ?? section.conf.tariff),
		access: ov.access === false ? undefined : (ov.access ?? section.conf.access),
		charges: ov.charges || undefined,
		deprecated: deprecated ? ov.deprecated : undefined,
		beta: ov.beta || undefined,
		rateLimit: Number.isFinite(rateLimit) && rateLimit > 0 ? rateLimit : undefined,
		contentType,
		groups: [...(ctx.groups.has('additionalFields') ? [] : []), ...[...ctx.groups].map(([n, d]) => ({ name: n, displayName: d }))],
		fields: ctx.fields,
		page,
		list: list === null ? undefined : (list ?? (write ? undefined : listPathOf(deref, answer.schema, true))),
		listKey: ov.listKey,
		unwrap: ov.unwrap,
		output,
		custom: ov.custom,
		objects: ctx.objects.length ? ctx.objects : undefined,
	};
	if (!operation.scopes.length) delete operation.scopes;
	if (ctx.fields.some((f) => f.group === 'additionalFields')) {
		operation.groups.unshift({ name: 'additionalFields', displayName: 'Additional Fields' });
	}
	if (!operation.groups.length) delete operation.groups;
	return { operation, key };
}

// ---------- build ----------

function clean(value) {
	if (Array.isArray(value)) return value.map(clean);
	if (value && typeof value === 'object') {
		const out = {};
		for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = clean(v);
		return out;
	}
	return value;
}

const operations = [];
const seenKeys = new Map();
for (const section of sections) {
	for (const [apiPath, pathItem] of Object.entries(section.spec.paths)) {
		for (const method of METHODS) {
			if (!pathItem[method]) continue;
			const key = `${method.toUpperCase()} ${apiPath}`;
			if (seenKeys.has(key)) throw new Error(`${key} is in sections ${seenKeys.get(key)} and ${section.slug}`);
			seenKeys.set(key, section.slug);
			const built = buildOperation(section, method, apiPath, pathItem[method], pathItem);
			if (built) operations.push(built.operation);
		}
	}
}
const staleOperations = Object.keys(OPERATIONS).filter((key) => !seenKeys.has(key));
if (staleOperations.length) throw new Error(`OPERATIONS name methods not in the catalog: ${staleOperations.join(', ')}`);

/**
 * n8n keeps the value of a parameter when the user switches to another operation that has a
 * parameter of the same name. One name must mean one kind of parameter across the whole node.
 */
function signature(field) {
	if (field.type === 'options' || field.type === 'multiOptions') {
		return `${field.type}:${(field.options ?? []).map((o) => o.value).sort().join('|')}`;
	}
	if (field.type === 'fixedCollection') return `fixedCollection:${(field.children ?? []).map((c) => `${c.name}=${signature(c)}`).join(',')}`;
	if (field.type === 'json') return `json:${field.jsonKind}`;
	return field.type;
}

function separateNames(list) {
	const owner = new Map();
	const claim = (name, sig) => {
		if (!owner.has(name)) owner.set(name, sig);
		return owner.get(name) === sig;
	};
	// The node's own parameters and collections first: a field never takes their names.
	for (const reserved of ['resource', 'operation', 'returnAll', 'limit', 'binaryPropertyName', 'accessNotice']) claim(reserved, `reserved:${reserved}`);
	for (const op of list) for (const group of op.groups ?? []) claim(group.name, 'collection');
	for (const op of list) {
		for (const field of op.fields) {
			if (claim(field.name, signature(field))) continue;
			const suffix =
				field.type === 'fixedCollection' ? 'Items' : field.type === 'json' ? 'Json' : field.type[0].toUpperCase() + field.type.slice(1);
			let name = `${field.name}${suffix}`;
			for (let n = 2; !claim(name, signature(field)); n++) name = `${field.name}${suffix}${n}`;
			field.name = name;
		}
	}
}
separateNames(operations);

const missingCount = Object.keys(missing).length;
if (REPORT || missingCount) {
	const dir = path.join(ROOT, 'scripts/gen/out');
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, 'missing-translations.json'), JSON.stringify(missing, null, '\t') + '\n');
	const unused = Object.keys(TEXTS).filter((k) => !usedTexts.has(k));
	fs.writeFileSync(path.join(dir, 'unused-translations.json'), JSON.stringify(unused, null, '\t') + '\n');
}
for (const w of warnings) console.warn(`warning: ${w}`);
if (missingCount) {
	// Names and values come from the translations: check the rest once every text is translated.
	console.error(`missing English texts: ${missingCount} → scripts/gen/out/missing-translations.json`);
	process.exit(1);
}


const byResourceValue = new Map();
for (const o of operations) {
	const k = `${o.resource}.${o.value}`;
	if (byResourceValue.has(k)) throw new Error(`duplicate operation ${k}: ${byResourceValue.get(k)} and ${o.method} ${o.path}: name one in OPERATIONS`);
	byResourceValue.set(k, `${o.method} ${o.path}`);
}
for (const o of operations) {
	const names = new Set();
	for (const f of o.fields) {
		const k = `${f.group ?? ''}.${f.name}`;
		if (names.has(k)) throw new Error(`${o.method} ${o.path}: two fields named ${f.name}`);
		names.add(k);
	}
}

const usedResources = RESOURCES.filter((r) => operations.some((o) => o.resource === r.value));
const unusedResources = RESOURCES.filter((r) => !usedResources.includes(r));
if (unusedResources.length) throw new Error(`RESOURCES without operations: ${unusedResources.map((r) => r.value).join(', ')}`);
operations.sort(
	(a, b) =>
		RESOURCES.findIndex((r) => r.value === a.resource) - RESOURCES.findIndex((r) => r.value === b.resource) ||
		a.name.localeCompare(b.name),
);

const sourceDate = DUMP.source ?? 'unknown';
const catalog = clean({
	node: 'avito',
	source: sourceDate,
	resources: usedResources.map((r) => ({ value: r.value, name: r.name, note: r.note })),
	operations,
});

{
	const cyrillic = JSON.stringify(catalog).match(/[^"]{0,40}[\u0400-\u04FF][^"]{0,40}/);
	if (cyrillic) throw new Error(`Russian text left in the catalog: ${cyrillic[0]}`);
	const outDir = path.join(ROOT, 'nodes/shared/catalog');
	fs.mkdirSync(outDir, { recursive: true });
	fs.writeFileSync(path.join(outDir, 'avito.json'), JSON.stringify(catalog, null, '\t') + '\n');
	console.log(`avito: ${catalog.resources.length} resources, ${operations.length} operations, ${excluded.length} left out`);
}
