#!/usr/bin/env node
// Runs every operation of the Avito node in a real n8n against the real Avito API and sorts the
// outcomes. Not part of the package. See scripts/README.md.
//
// Env: N8N_URL, N8N_E2E_EMAIL, N8N_E2E_PASSWORD, AVITO_KEY_FILE (line 1 Client ID, line 2 Client
// Secret), MODE ('' reads, 'write' writes with made-up IDs), ONLY (regexp over "resource.operation"),
// PAUSE_MS (pause between checks, 600 by default).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	avito,
	avitoKeyFrom,
	avitoNode,
	directToken,
	ensureCredential,
	login,
	runChain,
	sleep,
	testCredential,
} from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(path.join(ROOT, 'nodes/shared/catalog/avito.json'), 'utf8'));
const MODE = process.env.MODE ?? '';
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : undefined;
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 600);

/** A number no Avito object of this account has: Avito must answer "not found" or "forbidden". */
const FAKE_NUMBER = 1;
// A well-formed UUID, as many Avito IDs are UUIDs; no object has it.
const FAKE_STRING = '00000000-0000-4000-8000-000000000000';

/**
 * Methods that spend money and create something without naming an existing object: a made-up ID
 * cannot keep them from charging, so they run only in scenarios the account owner allowed.
 */
const NEVER_AUTO = new Set([
	'POST /autostrategy/v1/campaign/create',
	'POST /autostrategy/v1/campaign/edit',
	'POST /job/v1/vacancies',
	'POST /job/v2/vacancies',
	'POST /special-offers/v1/multiCreate',
	'POST /special-offers/v1/multiConfirm',
	'POST /autoload/v1/upload',
	'POST /autoload/v1/profile',
	'POST /autoload/v2/profile',
	'POST /messenger/v3/webhook',
	'PUT /job/v1/applications/webhook',
	'POST /digital-goods/v1/webhook',
	'POST /ads/v1/account/{accountID}/create-contract',
	'POST /ads/v1/account/{accountID}/create-advertiser',
	'POST /ads/v1/account/{accountID}/create-nonpayer-child-account',
	// Account settings, subscriptions, the blacklist and new orders: outside what the owner allowed.
	'POST /carservice/v1/settings',
	'POST /carservice/v1/bookings/sub/subscribe',
	'POST /carservice/v1/bookings/sub/unsubscribe',
	'POST /safedeal/1/webhook',
	'POST /safedeal/1/webhook/unsubscribe',
	'POST /safedeal/1/orders',
	'POST /safedeal/1/attachments/create',
	'DELETE /digital-goods/v1/webhook',
	'DELETE /job/v1/applications/webhook',
	'POST /digital-goods/v1/personal-offers',
	'POST /messenger/v2/accounts/{user_id}/blacklist',
]);

const day = 24 * 3600 * 1000;
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/** IDs of real objects of the account, for reads. */
async function collectIds(token) {
	const ids = {};
	const self = await avito(token, 'GET', '/core/v1/accounts/self');
	ids.userId = self.json?.id;
	let item;
	for (const status of ['active', 'old', 'removed', 'blocked', 'rejected']) {
		item = (await avito(token, 'GET', `/core/v1/items?per_page=5&status=${status}`)).json?.resources?.[0];
		if (item) break;
	}
	if (item) Object.assign(ids, { itemId: item.id, price: item.price });
	if (ids.userId) {
		const chats = await avito(token, 'GET', `/messenger/v2/accounts/${ids.userId}/chats?limit=5`);
		if (chats.json?.chats?.[0]) ids.chatId = chats.json.chats[0].id;
	}
	const reviews = await avito(token, 'GET', '/ratings/v1/reviews?offset=0&limit=5');
	if (reviews.json?.reviews?.[0]) ids.reviewId = reviews.json.reviews[0].id;
	const orders = await avito(token, 'GET', '/order-management/1/orders?limit=5');
	if (orders.json?.orders?.[0]) ids.orderId = orders.json.orders[0].id;
	const uploads = await avito(token, 'GET', '/autoload/v4/uploads?perPage=5');
	if (uploads.json?.uploads?.[0]) ids.uploadId = uploads.json.uploads[0].upload_id;
	const reports = await avito(token, 'GET', '/autoload/v2/reports?per_page=5');
	if (reports.json?.reports?.[0]) ids.reportId = reports.json.reports[0].id;
	const tree = await avito(token, 'GET', '/autoload/v1/user-docs/tree');
	const firstSlug = (nodes) => {
		for (const n of nodes ?? []) {
			if (n.slug && !n.nested?.length) return n.slug;
			const inner = firstSlug(n.nested);
			if (inner) return inner;
		}
		return undefined;
	};
	ids.nodeSlug = firstSlug(tree.json?.categories);
	return ids;
}

const realIds = (ids) => ({
	itemId: ids.itemId,
	item_id: ids.itemId,
	chatId: ids.chatId,
	reviewId: ids.reviewId,
	orderId: ids.orderId,
	reportId: ids.reportId ?? ids.uploadId,
	nodeSlug: ids.nodeSlug,
});

/** A value for a required field: a real ID when the account has one (reads), else a made-up one. */
function valueFor(field, ids, write, now) {
	const real = write ? {} : realIds(ids);
	if (field.selfId) return '';
	if (field.name === 'requestSource') return 'n8n';
	const name = field.name.replace(/(String|Number|NumberList|StringList|Json|Items)\d*$/, '');
	if (field.type === 'dateTime') {
		const from = /(from|start|begin)/i.test(field.name);
		const ms = from ? now - 7 * day : now;
		if (field.dateFormat === 'date') return isoDate(/(start|end)/i.test(field.name) && !from ? now + 7 * day : /(start)/i.test(field.name) ? now + day : ms);
		if (field.dateFormat === 'unix') return Math.floor(ms / 1000);
		return new Date(ms).toISOString();
	}
	if (real[name] !== undefined) return field.type === 'numberList' || field.type === 'stringList' ? String(real[name]) : real[name];
	if (/itemids?$/i.test(name) && real.itemId !== undefined) return String(real.itemId);
	switch (field.type) {
		case 'number':
			return FAKE_NUMBER;
		case 'numberList':
			return String(FAKE_NUMBER);
		case 'string':
			if (/url/i.test(field.name)) return 'https://example.com/n8n-e2e';
			if (/email/i.test(field.name)) return 'n8n-e2e@example.com';
			return field.default || FAKE_STRING;
		case 'stringList':
			return FAKE_STRING;
		case 'options':
			return field.default ?? field.options?.[0]?.value;
		case 'multiOptions':
			return [field.options?.[0]?.value];
		case 'boolean':
			return field.default ?? false;
		case 'json':
			return JSON.stringify(field.example ?? (field.jsonKind === 'array' ? [] : {}));
		case 'fixedCollection': {
			const row = {};
			for (const child of field.children ?? []) {
				if (!child.itemRequired) continue;
				row[child.name] = valueFor(child, ids, write, now);
			}
			return { items: [row] };
		}
		default:
			return undefined;
	}
}

/** Whether the request names an object by a made-up ID. */
const usesFake = (value) =>
	value === FAKE_NUMBER ||
	value === String(FAKE_NUMBER) ||
	value === FAKE_STRING ||
	(value !== null && typeof value === 'object' && Object.values(value).some(usesFake));

function classify(op, outcome, fake) {
	if (outcome.ok) {
		const items = outcome.items ?? [];
		if (op.write) return 'DONE';
		const empty = items.length === 0 || (items.length === 1 && Object.keys(items[0].json ?? {}).length === 0);
		return empty ? 'NODATA' : 'PASS';
	}
	const code = String(outcome.httpCode ?? '');
	const text = `${outcome.message ?? ''} ${outcome.description ?? ''}`.toLowerCase();
	if (code === '429') return 'RATE';
	if (/тариф|tariff|подписк|subscription|not available for your plan/.test(text) || (code === '403' && op.tariff)) return 'PAID';
	// A made-up ID: any refusal of the object (4xx) is the expected answer; Avito answers some with 5xx.
	if (fake && /^[45]\d\d$/.test(code) && code !== '429') return 'NOTF';
	// Real IDs, refused because the account lacks the service or such objects (e.g. no short-term rent item).
	if (op.access && /^4\d\d$/.test(code) && code !== '429') return 'ACCT';
	if (code === '404' && !op.write) return 'NODATA';
	if (code === '403' && op.access) return 'ACCT';
	return 'FAIL';
}

async function main() {
	await login();
	const key = avitoKeyFrom('AVITO_KEY_FILE');
	const cred = await ensureCredential('Avito e2e', { clientId: key.clientId, clientSecret: key.clientSecret });
	const test = await testCredential(cred, { clientId: key.clientId, clientSecret: key.clientSecret });
	console.log(`credential test: ${test?.status} ${test?.message ?? ''}`);
	const token = await directToken(key);
	const ids = await collectIds(token);
	console.log(`ids: ${Object.entries(ids).filter(([, v]) => v !== undefined).map(([k]) => k).join(', ')}`);
	const creds = { avitoOAuth2Api: { id: cred.id, name: cred.name } };
	const now = Date.now();
	const write = MODE === 'write';
	const results = [];
	for (const op of catalog.operations) {
		if (op.write !== write) continue;
		const label = `${op.resource}.${op.value}`;
		if (ONLY && !ONLY.test(label)) continue;
		const route = `${op.method} ${op.path}`;
		if (write && NEVER_AUTO.has(route)) {
			results.push({ label, route, category: 'SKIP', note: 'creates or charges without an existing object; runs only in allowed scenarios' });
			continue;
		}
		if (op.contentType === 'multipart') {
			results.push({ label, route, category: 'SKIP', note: 'file upload: covered by e2e-scenarios' });
			continue;
		}
		const params = { resource: op.resource, operation: op.value };
		for (const field of op.fields.filter((f) => !f.group)) {
			if (!field.required && !field.selfId) continue;
			const value = valueFor(field, ids, write, now);
			if (value !== undefined) params[field.name] = value;
		}
		if (op.page) Object.assign(params, { returnAll: false, limit: 5 });
		if (op.output) params.binaryPropertyName = 'data';
		const fake = usesFake(params);
		let outcome;
		try {
			const run = await runChain(`e2e avito ${label}`, [avitoNode('Avito', params, creds)]);
			const node = run.results.Avito;
			outcome = node?.error
				? { ok: false, message: node.error.message, description: node.error.description, httpCode: node.error.httpCode }
				: { ok: true, items: node?.items ?? [] };
		} catch (error) {
			outcome = { ok: false, message: error.message };
		}
		const category = classify(op, outcome, fake);
		results.push({
			label,
			route,
			category,
			fake,
			message: outcome.ok ? undefined : outcome.message,
			description: outcome.ok ? undefined : outcome.description,
			sample: outcome.ok ? JSON.stringify(outcome.items?.[0]?.json ?? {}).slice(0, 200) : undefined,
		});
		console.log(`${category.padEnd(6)} ${label}${outcome.ok ? '' : ` — ${String(outcome.message).slice(0, 160)}`}`);
		await sleep(PAUSE_MS);
	}
	const counts = {};
	for (const r of results) counts[r.category] = (counts[r.category] ?? 0) + 1;
	console.log(`\n${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
	mkdirSync(path.join(ROOT, 'scripts/out'), { recursive: true });
	writeFileSync(path.join(ROOT, `scripts/out/e2e-ops${write ? '-write' : ''}.json`), JSON.stringify(results, null, '\t'));
	if (counts.FAIL) process.exitCode = 1;
}

main().catch((error) => {
	console.error(error.message);
	process.exit(1);
});
