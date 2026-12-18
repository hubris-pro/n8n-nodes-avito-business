#!/usr/bin/env node
// Writes the generated tables of README.md (between <!-- generated:NAME --> and <!-- /generated:NAME -->)
// from nodes/shared/catalog/avito.json, so the README always matches the node.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'nodes/shared/catalog/avito.json'), 'utf8'));
const resourceName = new Map(catalog.resources.map((r) => [r.value, r.name]));
const byResource = (a, b) =>
	resourceName.get(a.resource).localeCompare(resourceName.get(b.resource)) || a.name.localeCompare(b.name);
const row = (cells) => `| ${cells.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`;

const tables = {
	resources: () => {
		const lines = [row(['Resource', 'Operations']), row(['---', '---'])];
		for (const r of [...catalog.resources].sort((a, b) => a.name.localeCompare(b.name))) {
			const ops = catalog.operations.filter((o) => o.resource === r.value).map((o) => o.name).sort();
			lines.push(row([r.name, ops.join(', ')]));
		}
		return lines.join('\n');
	},
	tariff: () => {
		const lines = [row(['Resource', 'Operation', 'What it needs']), row(['---', '---', '---'])];
		for (const o of catalog.operations.filter((x) => x.tariff).sort(byResource)) {
			lines.push(row([resourceName.get(o.resource), o.name, o.tariff]));
		}
		return lines.join('\n');
	},
	access: () => {
		const lines = [row(['Resource', 'What every operation needs']), row(['---', '---'])];
		const seen = new Map();
		for (const o of catalog.operations.filter((x) => x.access)) {
			const name = resourceName.get(o.resource);
			if (!seen.has(name)) seen.set(name, new Set());
			seen.get(name).add(o.access);
		}
		for (const [name, set] of [...seen].sort((a, b) => a[0].localeCompare(b[0]))) {
			lines.push(row([name, [...set].join('; ')]));
		}
		return lines.join('\n');
	},
	charges: () => {
		const lines = [row(['Resource', 'Operation', 'Method']), row(['---', '---', '---'])];
		for (const o of catalog.operations.filter((x) => x.charges).sort(byResource)) {
			lines.push(row([resourceName.get(o.resource), o.name, `\`${o.method} ${o.path}\``]));
		}
		return lines.join('\n');
	},
	deprecated: () => {
		const lines = [row(['Resource', 'Operation', 'Note']), row(['---', '---', '---'])];
		for (const o of catalog.operations.filter((x) => x.deprecated).sort(byResource)) {
			lines.push(row([resourceName.get(o.resource), o.name, o.deprecated]));
		}
		return lines.join('\n');
	},
	scopes: () => {
		const scopes = new Map();
		for (const o of catalog.operations) {
			for (const s of o.scopes ?? []) {
				if (!scopes.has(s)) scopes.set(s, new Set());
				scopes.get(s).add(resourceName.get(o.resource));
			}
		}
		const lines = [row(['Scope', 'Resources']), row(['---', '---'])];
		for (const [s, set] of [...scopes].sort((a, b) => a[0].localeCompare(b[0]))) {
			lines.push(row([`\`${s}\``, [...set].sort().join(', ')]));
		}
		return lines.join('\n');
	},
	count: () => `${catalog.operations.length} operations in ${catalog.resources.length} resources`,
};

const file = path.join(ROOT, 'README.md');
let text = fs.readFileSync(file, 'utf8');
for (const [name, build] of Object.entries(tables)) {
	const re = new RegExp(`(<!-- generated:${name} -->)[\\s\\S]*?(<!-- /generated:${name} -->)`, 'g');
	if (!re.test(text)) continue;
	text = text.replace(re, `$1\n${build()}\n$2`);
}
fs.writeFileSync(file, text);
console.log('README tables updated');
