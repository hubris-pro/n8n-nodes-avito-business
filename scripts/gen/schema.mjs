// Helpers to read the Avito OpenAPI documents: references, merged objects, texts.

/** A resolver of `#/components/<kind>/<name>` references with `allOf` merged into one object. */
export function makeDeref(spec) {
	const components = spec.components ?? {};
	const lookup = (ref) => {
		const [, , kind, name] = String(ref).split('/');
		return components[kind]?.[name];
	};
	return function deref(schema) {
		let current = schema;
		for (let guard = 0; current && current.$ref && guard < 30; guard++) {
			const target = lookup(current.$ref);
			// Keep the description written next to the reference: it is the more specific one.
			current = target && current.description && !target.description
				? { ...target, description: current.description }
				: target;
		}
		if (!current) return current;
		if (current.allOf) {
			const merged = { type: 'object', properties: {}, required: [] };
			for (const part of current.allOf) {
				const p = deref(part) ?? {};
				Object.assign(merged.properties, p.properties ?? {});
				merged.required.push(...(Array.isArray(p.required) ? p.required : []));
				if (p.description && !merged.description) merged.description = p.description;
				for (const key of ['type', 'enum', 'format', 'items', 'example']) {
					if (p[key] !== undefined && merged[key] === undefined) merged[key] = p[key];
				}
			}
			if (!Object.keys(merged.properties).length && merged.type !== 'object') delete merged.properties;
			for (const [key, value] of Object.entries(current)) {
				if (key !== 'allOf' && !(key in merged)) merged[key] = value;
				if (key === 'description') merged.description = value;
			}
			return merged;
		}
		return current;
	};
}

/** Plain text from Avito markdown/HTML: no links, tags, tables or code marks. */
export function plainText(text) {
	if (!text) return '';
	return String(text)
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<\/(p|li|div)>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/\|[^\n]*\|/g, ' ')
		.replace(/`([^`]*)`/g, '$1')
		.replace(/\*\*([^*]+)\*\*/g, '$1')
		.replace(/(^|\s)[#>]+\s/g, ' ')
		.replace(/[​-‏⁠﻿]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/** First sentences of a description, at most `max` characters, ending cleanly. */
export function shortText(text, max = 300) {
	const plain = plainText(text);
	if (!plain) return '';
	const sentences = plain.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [plain];
	let out = '';
	for (const sentence of sentences) {
		if ((out + sentence).trim().length > max) break;
		out += sentence;
		if (out.length > max * 0.6) break;
	}
	out = (out || plain.slice(0, max)).trim();
	if (out.length > max) out = out.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
	if (!/[.!?…]$/.test(out)) out += '.';
	return out;
}

/**
 * Per-value descriptions from a field description written as a list:
 * "* u2i — chats about listings;", "- `on_confirmation` - waits for confirmation".
 */
export function enumDescriptions(text, values) {
	const result = {};
	if (!text || !values?.length) return result;
	const source = String(text).replace(/<[^>]+>/g, '\n');
	for (const value of values) {
		const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const re = new RegExp(
			`(?:^|[\\n;,(*•-])\\s*[\`"']?${escaped}[\`"']?\\s*(?:—|–|-|:|=)\\s*([^\\n;]+)`,
			'm',
		);
		const match = re.exec(source);
		if (match) {
			const description = plainText(match[1]).replace(/[;,.\s]+$/, '');
			if (description) result[value] = description;
		}
	}
	return result;
}

/** The request body schema and its content type. */
export function requestOf(op, deref) {
	const body = deref(op.requestBody);
	const content = body?.content ?? {};
	if (content['application/json']) return { type: 'json', schema: content['application/json'].schema, required: body.required };
	if (content['multipart/form-data']) return { type: 'multipart', schema: content['multipart/form-data'].schema, required: body.required };
	const first = Object.keys(content)[0];
	if (first) return { type: first, schema: content[first].schema, required: body.required };
	return { type: 'none' };
}

/** The first successful answer: its content types and JSON schema. */
export function responseOf(op, deref) {
	const codes = Object.keys(op.responses ?? {}).filter((c) => /^2\d\d$/.test(c)).sort();
	for (const code of codes) {
		const answer = deref(op.responses[code]);
		const content = answer?.content ?? {};
		const types = Object.keys(content);
		if (types.length) return { code, types, schema: content['application/json']?.schema };
	}
	return { code: codes[0], types: [], schema: undefined };
}
