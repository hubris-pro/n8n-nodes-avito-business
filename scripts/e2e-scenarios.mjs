#!/usr/bin/env node
// Real writes the account owner allowed, each undone right away. Not part of the package.
// Env: N8N_URL, N8N_E2E_EMAIL, N8N_E2E_PASSWORD, AVITO_KEY_FILE, ONLY (regexp over scenario names).
//
// - review: reply to a real review that has no reply yet, then delete the reply;
// - price: set the price of an item to the price it already has (nothing changes);
// - image: upload an image to the messenger (it is not sent to anyone).
// Messages are sent only to a test chat the owner names (TEST_CHAT_ID), never to buyers.
import { avito, avitoKeyFrom, avitoNode, directToken, ensureCredential, login, runChain, sleep } from './lib.mjs';

const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : undefined;
const key = avitoKeyFrom('AVITO_KEY_FILE');
await login();
const cred = await ensureCredential('Avito e2e', { clientId: key.clientId, clientSecret: key.clientSecret });
const creds = { avitoOAuth2Api: { id: cred.id, name: cred.name } };
const token = await directToken(key);
const self = (await avito(token, 'GET', '/core/v1/accounts/self')).json;

const results = [];
function record(name, category, info = '') {
	results.push({ name, category });
	console.log(`${category.padEnd(6)} ${name}${info ? `\n       ${info}` : ''}`);
}
async function node(label, parameters, before = []) {
	const run = await runChain(`e2e avito scenario ${label}`, [...before, avitoNode('Avito', parameters, creds)]);
	const result = run.results.Avito;
	return { items: result?.items ?? [], error: result?.error };
}
const errorText = (e) => `${e?.message ?? ''} ${e?.description ?? ''}`.trim();

// ---------- review reply ----------
if (!ONLY || ONLY.test('review')) {
	const reviews = (await avito(token, 'GET', '/ratings/v1/reviews?offset=0&limit=50')).json?.reviews ?? [];
	const review = reviews.find((r) => r.canAnswer && !r.answer);
	if (!review) record('review: reply and delete', 'NODATA', 'no review that can take a reply');
	else {
		const reply = await node('review reply', {
			resource: 'review',
			operation: 'reply',
			reviewId: review.id,
			message: 'Спасибо за отзыв!',
		});
		const answerId = reply.items[0]?.json?.id;
		record('review: reply', reply.error ? 'FAIL' : 'DONE', reply.error ? errorText(reply.error) : `answer ${answerId ? 'created' : 'without an ID'}: ${JSON.stringify(reply.items[0]?.json ?? {}).slice(0, 150)}`);
		if (answerId) {
			await sleep(2000);
			const removed = await node('review delete reply', { resource: 'review', operation: 'deleteReply', answerId });
			record('review: delete the reply', removed.error ? 'FAIL' : 'DONE', removed.error ? errorText(removed.error) : JSON.stringify(removed.items[0]?.json ?? {}).slice(0, 150));
		}
	}
}

// ---------- price ----------
if (!ONLY || ONLY.test('price')) {
	let item;
	for (const status of ['active', 'old']) {
		item = (await avito(token, 'GET', `/core/v1/items?per_page=1&status=${status}`)).json?.resources?.[0];
		if (item) break;
	}
	if (!item?.price) record('price: set the same price', 'NODATA', 'no item with a price');
	else {
		const res = await node('price', { resource: 'item', operation: 'updatePrice', itemId: item.id, price: item.price });
		const after = (await avito(token, 'GET', `/core/v1/accounts/${self.id}/items/${item.id}/`)).json;
		const text = errorText(res.error);
		const category = res.error ? (/not active|неактив|архив|закрыт|не опубликован|validation/i.test(text) ? 'ACCT' : 'FAIL') : 'DONE';
		record('price: set the same price', category, res.error ? text : `answer ${JSON.stringify(res.items[0]?.json ?? {})}; price now ${after?.price ?? '?'}`);
	}
}

// ---------- image upload ----------
if (!ONLY || ONLY.test('image')) {
	// A 1×1 PNG made by a Code node: the upload does not send it to anyone.
	const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
	const code = {
		name: 'Image',
		type: 'n8n-nodes-base.code',
		typeVersion: 2,
		parameters: {
			jsCode: `return [{ json: {}, binary: { data: await this.helpers.prepareBinaryData(Buffer.from('${png}', 'base64'), 'e2e.png', 'image/png') } }];`,
		},
	};
	const up = await node('image', { resource: 'message', operation: 'uploadImages', uploadfile: 'data' }, [code]);
	record('image: upload to the messenger', up.error ? 'FAIL' : 'DONE', up.error ? errorText(up.error) : JSON.stringify(up.items[0]?.json ?? {}).slice(0, 200));
}

// ---------- message to the test chat ----------
if (process.env.TEST_CHAT_ID && (!ONLY || ONLY.test('message'))) {
	const sent = await node('message', {
		resource: 'message',
		operation: 'sendMessage',
		chatId: process.env.TEST_CHAT_ID,
		messageText: 'Проверка n8n-ноды Авито',
	});
	record('message: send to the test chat', sent.error ? 'FAIL' : 'DONE', sent.error ? errorText(sent.error) : JSON.stringify(sent.items[0]?.json ?? {}).slice(0, 200));
}

const counts = {};
for (const r of results) counts[r.category] = (counts[r.category] ?? 0) + 1;
console.log(`\n${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
if (counts.FAIL) process.exitCode = 1;
