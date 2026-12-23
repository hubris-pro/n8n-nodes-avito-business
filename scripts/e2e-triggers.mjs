#!/usr/bin/env node
// End-to-end run of both triggers through a real n8n against the real Avito API. Not part of the package.
// Env: N8N_URL, N8N_E2E_EMAIL, N8N_E2E_PASSWORD (see lib.mjs), AVITO_KEY_FILE, POLL_WAIT_S (default 150),
// ONLY (regexp over "poll <event>" / "webhook <source>").
//
// 1. Avito Poll Trigger, every event: a manual run (no data → no output, never an error), then an
//    active workflow polling every minute: no poll may fail. An account without the tariff or the
//    service gets Avito's refusal, which counts as PAID / ACCT.
// 2. Avito Trigger, every source: activation subscribes the URL; simulated notifications start the
//    workflow or are refused (wrong secret or signature); deactivation removes the subscription;
//    subscriptions of other services stay untouched.
import crypto from 'node:crypto';
import { parse as unflat } from 'flatted';
import { api, avito, avitoKeyFrom, BASE, deleteWorkflow, directToken, ensureCredential, login, NODE_TYPES, sleep } from './lib.mjs';

const POLL_WAIT_S = Number(process.env.POLL_WAIT_S ?? 150);
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : undefined;
const key = avitoKeyFrom('AVITO_KEY_FILE');
await login();
const cred = await ensureCredential('Avito e2e', { clientId: key.clientId, clientSecret: key.clientSecret });
const creds = { avitoOAuth2Api: { id: cred.id, name: cred.name } };
const token = await directToken(key);
const self = (await avito(token, 'GET', '/core/v1/accounts/self')).json;

const results = [];
function record(name, category, info = '') {
	results.push({ name, category, info });
	console.log(`${category.padEnd(6)} ${name}${info ? `\n       ${info}` : ''}`);
}
/** PAID: needs a tariff, ACCT: the account lacks the service; else the error is ours. */
function refusal(text) {
	if (/tariff|subscription|тариф|подписк/i.test(text)) return 'PAID';
	if (/needs|refused access|access denied|forbidden|not found|invalid item category|validation error|403|404|422/i.test(text)) return 'ACCT';
	return 'FAIL';
}

async function createWorkflow(name, nodes) {
	const r = await api('POST', '/rest/workflows', { name, nodes, connections: {}, settings: { executionOrder: 'v1' } });
	if (!r.json?.data?.id) throw new Error(`workflow: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
	return r.json.data;
}
async function executionsOf(workflowId) {
	const filter = encodeURIComponent(JSON.stringify({ workflowId }));
	return (await api('GET', `/rest/executions?filter=${filter}&limit=50`)).json?.data?.results ?? [];
}
async function executionItems(id) {
	const e = (await api('GET', `/rest/executions/${id}`)).json?.data;
	const data = typeof e?.data === 'string' ? unflat(e.data) : e?.data;
	const runs = Object.values(data?.resultData?.runData ?? {});
	const error = data?.resultData?.error;
	return {
		status: e?.status,
		items: (runs[0]?.[0]?.data?.main?.[0] ?? []).map((i) => i.json),
		error: error ? `${error.message}${error.description ? ` | ${error.description}` : ''}` : undefined,
	};
}

// ---------- 1. Poll trigger ----------
const EVENTS = [
	'newReview',
	'newOrder',
	'orderStatusChanged',
	'newChatMessage',
	'uploadFinished',
	'newCall',
	'newCpaCall',
	'newCpaChat',
	'newJobApplication',
	'newDigitalGoodsOrder',
	'newWalletOperation',
	'newCarServiceBooking',
	'newBooking',
];
let items = [];
for (const status of ['active', 'old', 'removed']) {
	items = (await avito(token, 'GET', `/core/v1/items?per_page=1&status=${status}`)).json?.resources ?? [];
	if (items.length) break;
}
const pollNode = (event) => ({
	name: 'Avito Poll',
	type: NODE_TYPES.avitoPollTrigger,
	typeVersion: 1,
	position: [0, 0],
	parameters: {
		event,
		pollTimes: { item: [{ mode: 'everyMinute' }] },
		...(event === 'newBooking' ? { itemId: items[0]?.id ?? 1 } : {}),
	},
	credentials: creds,
});

const active = [];
for (const event of EVENTS) {
	if (ONLY && !ONLY.test(`poll ${event}`)) continue;
	const wf = await createWorkflow(`e2e avito poll manual ${event}`, [pollNode(event)]);
	const run = await api('POST', `/rest/workflows/${wf.id}/run`, { workflowData: wf, triggerToStartFrom: { name: 'Avito Poll' } });
	const execId = run.json?.data?.executionId;
	let result = { status: 'none', items: [] };
	if (execId) {
		for (let i = 0; i < 40; i++) {
			await sleep(1500);
			result = await executionItems(execId);
			if (!['running', 'new'].includes(result.status)) break;
		}
	}
	const category = result.error ? refusal(result.error) : result.items.length ? 'PASS' : 'NODATA';
	record(`poll manual ${event}`, category, `run ${run.status}, ${result.items.length} item(s)${result.error ? `, error: ${result.error.slice(0, 300)}` : ''}`);
	await deleteWorkflow(wf.id);

	const live = await createWorkflow(`e2e avito poll active ${event}`, [pollNode(event)]);
	const r = await api('POST', `/rest/workflows/${live.id}/activate`, { versionId: live.versionId });
	if (r.status === 200) active.push({ event, wf: live });
	else {
		const text = JSON.stringify(r.json);
		record(`poll activate ${event}`, refusal(text), `${r.status} ${text.slice(0, 300)}`);
		await deleteWorkflow(live.id);
	}
}
if (active.length) {
	console.log(`waiting ${POLL_WAIT_S} s for ${active.length} active poll trigger(s)…`);
	await sleep(POLL_WAIT_S * 1000);
}
for (const { event, wf } of active) {
	const errors = (await executionsOf(wf.id)).filter((e) => e.status === 'error');
	const activationError = (await api('GET', `/rest/active-workflows/error/${wf.id}`)).json?.data;
	const text = activationError ? JSON.stringify(activationError) : '';
	record(
		`poll active ${event}`,
		errors.length ? 'FAIL' : activationError ? refusal(text) : 'PASS',
		activationError ? text.slice(0, 300) : `${errors.length} failed poll(s)`,
	);
	await api('POST', `/rest/workflows/${wf.id}/deactivate`, {});
	await deleteWorkflow(wf.id);
}

// ---------- 2. Webhook trigger ----------
const messengerSubscriptions = async () =>
	((await avito(token, 'POST', '/messenger/v1/subscriptions')).json?.subscriptions ?? []).map((s) => s.url);
/** Avito's subscription list shows a change only after a while. */
async function waitForSubscriptions(cond) {
	let list = [];
	for (let i = 0; i < 30; i++) {
		list = await messengerSubscriptions();
		if (cond(list)) return list;
		await sleep(3000);
	}
	return list;
}

const SOURCES = ['messenger', 'jobApplications', 'digitalGoodsOrders', 'carServiceBookings', 'safeDeal'];
for (const source of SOURCES) {
	if (ONLY && !ONLY.test(`webhook ${source}`)) continue;
	const webhookId = crypto.randomUUID();
	const url = `${BASE}/webhook/${webhookId}/webhook`;
	const othersBefore = source === 'messenger' ? (await messengerSubscriptions()).filter((u) => !u.startsWith(BASE)) : [];
	const wf = await createWorkflow(`e2e avito webhook ${source}`, [
		{ name: 'Avito Trigger', type: NODE_TYPES.avitoTrigger, typeVersion: 1, position: [0, 0], webhookId, parameters: { source }, credentials: creds },
	]);
	const r = await api('POST', `/rest/workflows/${wf.id}/activate`, { versionId: wf.versionId });
	if (r.status !== 200) {
		const text = JSON.stringify(r.json);
		record(`webhook ${source}: activate`, refusal(text), `${r.status} ${text.slice(0, 300)}`);
		await deleteWorkflow(wf.id);
		continue;
	}
	record(`webhook ${source}: activate`, 'PASS');
	const post = async (body, headers = {}) => {
		const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
		return res.status;
	};
	if (source === 'messenger') {
		const subs = await waitForSubscriptions((l) => l.includes(url));
		record('webhook messenger: Avito lists our URL', subs.includes(url) ? 'PASS' : 'FAIL', `${subs.length} subscription(s)`);
		const incoming = { id: 'e2e', version: 'v3.0.0', timestamp: Math.floor(Date.now() / 1000), payload: { type: 'message', value: { id: 'm1', chat_id: 'c1', user_id: self?.id, author_id: 42, type: 'text', content: { text: 'e2e' }, created: Math.floor(Date.now() / 1000) } } };
		const own = { ...incoming, payload: { ...incoming.payload, value: { ...incoming.payload.value, author_id: self?.id } } };
		const statuses = [await post({}), await post(incoming), await post(own)];
		await sleep(5000);
		const runs = await executionsOf(wf.id);
		record('webhook messenger: ping and own message ignored, incoming message starts the workflow', statuses.every((s) => s === 200) && runs.length === 1 ? 'PASS' : 'FAIL', `answers ${statuses.join(',')}, ${runs.length} execution(s)`);
	} else {
		const status = await post({ applyId: 'e2e' }, { 'X-Secret': 'wrong', 'X-Avito-SafeDeal-Signature': '00', 'X-Avito-Carservices-Signature': 'AA==' });
		await sleep(3000);
		const runs = await executionsOf(wf.id);
		record(`webhook ${source}: a forged notification is refused`, status === 403 && runs.length === 0 ? 'PASS' : 'FAIL', `answer ${status}, ${runs.length} execution(s)`);
	}
	const d = await api('POST', `/rest/workflows/${wf.id}/deactivate`, {});
	record(`webhook ${source}: deactivate`, d.status === 200 ? 'PASS' : 'FAIL', String(d.status));
	if (source === 'messenger') {
		const subs = await waitForSubscriptions((l) => !l.includes(url));
		record('webhook messenger: our URL removed, other services untouched', !subs.includes(url) && othersBefore.every((u) => subs.includes(u)) ? 'PASS' : 'FAIL', `${subs.length} subscription(s) left`);
	}
	await deleteWorkflow(wf.id);
}

const counts = {};
for (const r of results) counts[r.category] = (counts[r.category] ?? 0) + 1;
console.log(`\n${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
if (counts.FAIL) process.exitCode = 1;
