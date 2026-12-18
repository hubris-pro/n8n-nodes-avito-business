import { constants, createHmac, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import type { IDataObject } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccountIds, clearOwnTokens } from '../nodes/shared/api';
import { AvitoTrigger } from '../nodes/AvitoTrigger/AvitoTrigger.node';
import { clearCarServiceKeys } from '../nodes/AvitoTrigger/lib/verify';
import { caught, fakeContext, ok, routes, type Call, type FakeOptions, type Responder } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

beforeEach(() => {
	vi.mocked(sleep).mockClear();
	clearAccountIds();
	clearOwnTokens();
});

const trigger = new AvitoTrigger();
const URL_NOW = 'https://n8n.example.com/webhook/abc/webhook';
const methods = trigger.webhookMethods.default;

function hook(params: IDataObject, respond: Responder, options: FakeOptions = {}) {
	const made = fakeContext(params, respond, { webhookUrl: URL_NOW, ...options });
	return {
		...made,
		checkExists: () => methods.checkExists.call(made.ctx),
		create: () => methods.create.call(made.ctx),
		remove: () => methods.delete.call(made.ctx),
	};
}

const never: Responder = () => {
	throw new Error('no request expected');
};

describe('checkExists', () => {
	it('is false without any request when the node was never subscribed', async () => {
		const { checkExists, calls } = hook({ source: 'messenger' }, never);

		expect(await checkExists()).toBe(false);
		expect(calls).toEqual([]);
	});

	it('is false when the subscription was made for another source', async () => {
		const { checkExists } = hook({ source: 'messenger' }, never, {
			staticData: { source: 'jobApplications', url: URL_NOW, secret: 's' },
		});

		expect(await checkExists()).toBe(false);
	});

	it('is false when the subscription was made for another URL', async () => {
		const { checkExists } = hook({ source: 'messenger' }, never, {
			staticData: { source: 'messenger', url: 'https://old.example.com/webhook' },
		});

		expect(await checkExists()).toBe(false);
	});

	it('is true when the messenger subscription list has the URL', async () => {
		const { checkExists, calls } = hook(
			{ source: 'messenger' },
			routes({ 'POST /messenger/v1/subscriptions': ok({ subscriptions: [{ url: URL_NOW, version: 3 }] }) }),
			{ staticData: { source: 'messenger', url: URL_NOW } },
		);

		expect(await checkExists()).toBe(true);
		expect(calls[0].method).toBe('POST');
	});

	it('is false when the messenger subscription list lacks the URL', async () => {
		const { checkExists } = hook(
			{ source: 'messenger' },
			routes({ 'POST /messenger/v1/subscriptions': ok({ subscriptions: [{ url: 'https://other' }] }) }),
			{ staticData: { source: 'messenger', url: URL_NOW } },
		);

		expect(await checkExists()).toBe(false);
	});

	it('is true when the job webhook list has the URL and the secret is kept', async () => {
		const { checkExists } = hook(
			{ source: 'jobApplications' },
			routes({ 'GET /job/v1/applications/webhooks': ok({ webhooks: [{ url: URL_NOW }] }) }),
			{ staticData: { source: 'jobApplications', url: URL_NOW, secret: 's' } },
		);

		expect(await checkExists()).toBe(true);
	});

	it('is false for jobs when the secret was lost, without asking Avito', async () => {
		const { checkExists, calls } = hook({ source: 'jobApplications' }, never, {
			staticData: { source: 'jobApplications', url: URL_NOW },
		});

		expect(await checkExists()).toBe(false);
		expect(calls).toEqual([]);
	});

	it('is always false for digital goods, which Avito cannot list', async () => {
		const { checkExists, calls } = hook({ source: 'digitalGoodsOrders' }, never, {
			staticData: { source: 'digitalGoodsOrders', url: URL_NOW, secret: 's' },
		});

		expect(await checkExists()).toBe(false);
		expect(calls).toEqual([]);
	});
});

describe('create', () => {
	it('subscribes a messenger URL and remembers it without a secret', async () => {
		const { create, calls, staticData } = hook(
			{ source: 'messenger' },
			routes({ 'POST /messenger/v3/webhook': ok({ ok: true }) }),
			{ staticData: { secret: 'left-over' } },
		);

		expect(await create()).toBe(true);

		expect(calls[0].body).toEqual({ url: URL_NOW });
		expect(staticData).toEqual({ source: 'messenger', url: URL_NOW });
	});

	it('subscribes a job webhook with a generated secret that it keeps', async () => {
		const { create, calls, staticData } = hook(
			{ source: 'jobApplications' },
			routes({ 'PUT /job/v1/applications/webhook': ok({}) }),
		);

		await create();

		const body = calls[0].body as { url: string; secret: string };
		expect(body.url).toBe(URL_NOW);
		expect(body.secret).toMatch(/^[0-9a-f]{48}$/);
		expect(staticData).toEqual({ source: 'jobApplications', url: URL_NOW, secret: body.secret });
	});

	it('subscribes digital goods orders with a secret', async () => {
		const { create, calls, staticData } = hook(
			{ source: 'digitalGoodsOrders' },
			routes({ 'POST /digital-goods/v1/webhook': ok({}) }),
		);

		await create();

		const body = calls[0].body as { url: string; secret: string };
		expect(body.secret).toHaveLength(48);
		expect(staticData.secret).toBe(body.secret);
	});

	it('keeps the secret before Avito checks the URL with it', async () => {
		let keptDuringCall: unknown;
		const made = hook({ source: 'jobApplications' }, (call) => {
			keptDuringCall = made.staticData.secret;
			return ok({ url: URL_NOW, secret: (call.body as { secret: string }).secret });
		});

		await made.create();

		expect(keptDuringCall).toBe(made.staticData.secret);
		expect(keptDuringCall).toMatch(/^[0-9a-f]{48}$/);
	});

	it('drops the secret when Avito refuses the subscription', async () => {
		const made = hook({ source: 'jobApplications' }, () => ({
			statusCode: 403,
			body: { error: { code: 403, message: 'forbidden' } },
		}));

		await expect(made.create()).rejects.toThrow(/forbidden/);

		expect(made.staticData.secret).toBeUndefined();
	});

	it('makes a new secret every time', async () => {
		const first = hook({ source: 'jobApplications' }, routes({ 'PUT /job/v1/applications/webhook': ok({}) }));
		const second = hook({ source: 'jobApplications' }, routes({ 'PUT /job/v1/applications/webhook': ok({}) }));

		await first.create();
		await second.create();

		expect(first.staticData.secret).not.toBe(second.staticData.secret);
	});

	it('does not repeat the subscription after a server error', async () => {
		const { create, calls } = hook({ source: 'messenger' }, () => ({ statusCode: 500, body: '' }));

		await expect(create()).rejects.toThrow();

		expect(calls).toHaveLength(1);
	});

	it('remembers nothing when Avito refuses the subscription', async () => {
		const { create, staticData } = hook({ source: 'messenger' }, () => ({
			statusCode: 403,
			body: { message: 'Forbidden' },
		}));

		await expect(create()).rejects.toThrow();

		expect(staticData).toEqual({});
	});
});

describe('delete', () => {
	it('unsubscribes a messenger URL and forgets the subscription', async () => {
		const { remove, calls, staticData } = hook(
			{ source: 'messenger' },
			routes({ 'POST /messenger/v1/webhook/unsubscribe': ok({}) }),
			{ staticData: { source: 'messenger', url: URL_NOW } },
		);

		expect(await remove()).toBe(true);

		expect(calls[0].body).toEqual({ url: URL_NOW });
		expect(staticData).toEqual({});
	});

	it('removes a job webhook by URL in the query and drops the secret', async () => {
		const { remove, calls, staticData } = hook(
			{ source: 'jobApplications' },
			routes({ 'DELETE /job/v1/applications/webhook': ok({}) }),
			{ staticData: { source: 'jobApplications', url: URL_NOW, secret: 's' } },
		);

		await remove();

		expect(calls[0].query).toEqual({ url: URL_NOW });
		expect(staticData).toEqual({});
	});

	it('removes the digital goods webhook, which has no URL to name', async () => {
		const { remove, calls } = hook(
			{ source: 'digitalGoodsOrders' },
			routes({ 'DELETE /digital-goods/v1/webhook': ok({}) }),
			{ staticData: { source: 'digitalGoodsOrders', url: URL_NOW } },
		);

		await remove();

		expect(calls[0].url).toBe('https://api.avito.ru/digital-goods/v1/webhook');
	});

	it('uses the stored URL and source, not the ones the node has now', async () => {
		const { remove, calls } = hook(
			{ source: 'jobApplications' },
			routes({ 'POST /messenger/v1/webhook/unsubscribe': ok({}) }),
			{
				webhookUrl: 'https://n8n.example.com/webhook/NEW/webhook',
				staticData: { source: 'messenger', url: 'https://n8n.example.com/webhook/OLD/webhook' },
			},
		);

		await remove();

		expect(calls[0].body).toEqual({ url: 'https://n8n.example.com/webhook/OLD/webhook' });
	});

	it('falls back to the current node when nothing was stored', async () => {
		const { remove, calls } = hook(
			{ source: 'messenger' },
			routes({ 'POST /messenger/v1/webhook/unsubscribe': ok({}) }),
		);

		await remove();

		expect(calls[0].body).toEqual({ url: URL_NOW });
	});

	it('counts a 404 answer as success', async () => {
		const { remove, staticData } = hook(
			{ source: 'messenger' },
			() => ({ statusCode: 404, body: { message: 'Webhook is gone' } }),
			{ staticData: { source: 'messenger', url: URL_NOW } },
		);

		expect(await remove()).toBe(true);
		expect(staticData).toEqual({});
	});

	it('counts a "not found" message as success even with another status', async () => {
		const { remove } = hook(
			{ source: 'messenger' },
			() => ({ statusCode: 400, body: { message: 'Subscription not found' } }),
			{ staticData: { source: 'messenger', url: URL_NOW } },
		);

		expect(await remove()).toBe(true);
	});

	it('throws other errors and keeps the stored subscription', async () => {
		const { remove, staticData } = hook(
			{ source: 'messenger' },
			() => ({ statusCode: 403, body: { message: 'Forbidden' } }),
			{ staticData: { source: 'messenger', url: URL_NOW } },
		);

		await expect(remove()).rejects.toThrow('Forbidden');

		expect(staticData).toEqual({ source: 'messenger', url: URL_NOW });
	});
});

describe('webhook', () => {
	const messenger = (value: IDataObject): IDataObject => ({ payload: { type: 'message', value } });

	function receive(
		params: IDataObject,
		bodyData: IDataObject | undefined,
		options: FakeOptions = {},
		respond: Responder = never,
	) {
		const made = fakeContext(params, respond, { bodyData, ...options });
		return { ...made, run: () => trigger.webhook.call(made.ctx) };
	}

	it('answers 200 and starts nothing for an empty check request', async () => {
		const { run, res } = receive({ source: 'messenger' }, {});

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(out).toEqual({ noWebhookResponse: true });
	});

	it('starts the workflow with the whole body of a messenger message', async () => {
		const body = messenger({ author_id: 5, user_id: 9, type: 'text', content: { text: 'hi' } });
		const { run, res } = receive({ source: 'messenger' }, body);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(out.workflowData).toEqual([[{ json: body }]]);
	});

	it('skips a message the account sent itself', async () => {
		const { run } = receive({ source: 'messenger' }, messenger({ author_id: 9, user_id: 9, type: 'text' }));

		const out = await run();

		expect(out.workflowData).toBeUndefined();
	});

	it('compares the author and the account as text', async () => {
		const { run } = receive({ source: 'messenger' }, messenger({ author_id: '9', user_id: 9, type: 'text' }));

		expect((await run()).workflowData).toBeUndefined();
	});

	it('starts the workflow for an own message when only-incoming is off', async () => {
		const body = messenger({ author_id: 9, user_id: 9, type: 'text' });
		const { run } = receive({ source: 'messenger', options: { onlyIncoming: false } }, body);

		const out = await run();

		expect(out.workflowData).toEqual([[{ json: body }]]);
	});

	it('starts the workflow only for the chosen message types', async () => {
		const text = messenger({ author_id: 1, user_id: 9, type: 'text' });
		const image = messenger({ author_id: 1, user_id: 9, type: 'image' });
		const params = { source: 'messenger', options: { messageTypes: ['image'] } };

		const skipped = await receive(params, text).run();
		const started = await receive(params, image).run();

		expect(skipped.workflowData).toBeUndefined();
		expect(started.workflowData).toEqual([[{ json: image }]]);
	});

	it('starts the workflow for every type when the type filter is empty', async () => {
		const body = messenger({ author_id: 1, user_id: 9, type: 'voice' });

		const out = await receive({ source: 'messenger', options: { messageTypes: [] } }, body).run();

		expect(out.workflowData).toBeDefined();
	});

	it('answers a messenger notification without any signature or secret', async () => {
		const { run, res } = receive({ source: 'messenger' }, messenger({ author_id: 1, user_id: 9, type: 'text' }), {
			request: { headers: {} },
		});

		await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.status).not.toHaveBeenCalledWith(403);
	});

	it('answers 200 and emits nothing for the HEAD check of a car service URL', async () => {
		const { run, res } = receive({ source: 'carServiceBookings' }, undefined, { webhookName: 'setup' });

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(out).toEqual({ noWebhookResponse: true });
		expect(out.workflowData).toBeUndefined();
	});
});

describe('webhook of job applications', () => {
	const secret = 's3cret';
	const params = { source: 'jobApplications' };

	function receive(
		bodyData: IDataObject,
		headers: IDataObject,
		respond: Responder,
		extra: IDataObject = {},
	) {
		const made = fakeContext({ ...params, ...extra }, respond, {
			bodyData,
			request: { headers },
			staticData: { source: 'jobApplications', secret },
		});
		return { ...made, run: () => trigger.webhook.call(made.ctx) };
	}

	it('rejects a request with the wrong secret and emits nothing', async () => {
		const { run, res, calls } = receive({ applyId: 'a1' }, { 'x-secret': 'wrong' }, never);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.status).not.toHaveBeenCalledWith(200);
		expect(out).toEqual({ noWebhookResponse: true });
		expect(calls).toEqual([]);
	});

	it('names the Avito Jobs tariff when the subscription list is refused', async () => {
		const made = hook({ source: 'jobApplications' }, () => ({ statusCode: 403, body: { message: 'Forbidden' } }), {
			staticData: { source: 'jobApplications', url: URL_NOW, secret: 's' },
		});

		const error = await caught(made.checkExists());

		expect(error.description).toContain('Maximum subscription in Avito Jobs');
	});

	it('rejects a request without the secret', async () => {
		const { run, res } = receive({ applyId: 'a1' }, {}, never);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(out.workflowData).toBeUndefined();
	});

	it('accepts the secret in any header case', async () => {
		const { run, res } = receive({ applyId: 'a1' }, { 'X-Secret': secret }, () => ok({ applies: [{ id: 'a1' }] }));

		await run();

		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('loads the application by its ID and keeps the notification under its own key', async () => {
		const { run, calls } = receive(
			{ applyId: 'a1' },
			{ 'x-secret': secret },
			routes({ 'POST /job/v1/applications/get_by_ids': ok({ applies: [{ id: 'a1', vacancy: 'Cook' }] }) }),
		);

		const out = await run();

		expect(calls[0].body).toEqual({ ids: ['a1'] });
		expect(out.workflowData).toEqual([
			[{ json: { notification: { applyId: 'a1' }, id: 'a1', vacancy: 'Cook' } }],
		]);
	});

	it('does not wait or repeat when the load is rate limited', async () => {
		const { run, calls } = receive({ applyId: 'a1' }, { 'x-secret': secret }, () => ({
			statusCode: 429,
			headers: { 'Retry-After': '2' },
			body: {},
		}));

		await run();

		expect(calls).toHaveLength(1);
		expect(sleep).not.toHaveBeenCalled();
	});

	it('emits the notification with the load error when the details cannot be loaded', async () => {
		const { run } = receive({ applyId: 'a1' }, { 'x-secret': secret }, () => ({
			statusCode: 403,
			body: { message: 'Forbidden' },
		}));

		const out = await run();

		const [[item]] = out.workflowData as Array<Array<{ json: IDataObject }>>;
		expect(item.json.applyId).toBe('a1');
		expect(item.json.loadError).toContain('Forbidden');
	});

	it('emits the plain notification when the application is not in the answer', async () => {
		const { run } = receive({ applyId: 'a1' }, { 'x-secret': secret }, () => ok({ applies: [] }));

		const out = await run();

		expect(out.workflowData).toEqual([[{ json: { applyId: 'a1' } }]]);
	});

	it('emits the plain notification when loading is off', async () => {
		const { run, calls } = receive({ applyId: 'a1' }, { 'x-secret': secret }, never, {
			options: { loadDetails: false },
		});

		const out = await run();

		expect(out.workflowData).toEqual([[{ json: { applyId: 'a1' } }]]);
		expect(calls).toEqual([]);
	});

	it('answers 200 and emits nothing for an empty body with the right secret', async () => {
		const { run, res } = receive({}, { 'x-secret': secret }, never);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(out.workflowData).toBeUndefined();
	});

	it('rejects every request when no secret is kept, as nothing can be verified', async () => {
		const made = fakeContext(params, never, {
			bodyData: { applyId: 'a1' },
			request: { headers: { 'x-secret': 'anything' } },
		});

		const out = await trigger.webhook.call(made.ctx);

		expect(made.res.status).toHaveBeenCalledWith(403);
		expect(out.workflowData).toBeUndefined();
	});
});

describe('webhook of digital goods orders', () => {
	const secret = 'dg-secret';
	const body = { order_id: 'o1', status: 'paid' };

	function receive(headers: IDataObject, respond: Responder, extra: IDataObject = {}, kept: IDataObject = { secret }) {
		const made = fakeContext({ source: 'digitalGoodsOrders', ...extra }, respond, {
			bodyData: body,
			request: { headers },
			staticData: { source: 'digitalGoodsOrders', ...kept },
		});
		return { ...made, run: () => trigger.webhook.call(made.ctx) };
	}

	it('accepts the kept secret in X-Secret and loads the order', async () => {
		const { run, res, calls } = receive(
			{ 'x-secret': secret },
			routes({ 'GET /digital-goods/v1/orders/o1': ok({ id: 'o1', price: 100 }) }),
		);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(calls).toHaveLength(1);
		expect(out.workflowData).toEqual([[{ json: { notification: body, id: 'o1', price: 100 } }]]);
	});

	it('rejects a wrong secret and emits nothing', async () => {
		const { run, res, calls } = receive({ 'x-secret': 'nope' }, never);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(out.workflowData).toBeUndefined();
		expect(calls).toEqual([]);
	});

	it('rejects a secret that only starts like the kept one', async () => {
		const { run, res } = receive({ 'x-secret': `${secret}x` }, never);

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects a request without X-Secret', async () => {
		const { run, res } = receive({}, never);

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects everything when the kept secret is missing', async () => {
		const { run, res } = receive({ 'x-secret': 'anything' }, never, {}, {});

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('emits the plain notification when loading is off', async () => {
		const { run, calls } = receive({ 'x-secret': secret }, never, { options: { loadDetails: false } });

		const out = await run();

		expect(out.workflowData).toEqual([[{ json: body }]]);
		expect(calls).toEqual([]);
	});

	it('emits the notification with the load error when the order cannot be loaded', async () => {
		const { run } = receive({ 'x-secret': secret }, () => ({ statusCode: 403, body: { message: 'Forbidden' } }));

		const out = await run();

		const [[item]] = out.workflowData as Array<Array<{ json: IDataObject }>>;
		expect(item.json.order_id).toBe('o1');
		expect(item.json.loadError).toContain('Forbidden');
	});
});

describe('webhook of Safe Deal', () => {
	const secret = 'sd-secret';
	const body = { data: { orderId: 'ord/1' }, event: 'status' };
	const signed = (raw: Buffer | string, key = secret) => createHmac('sha256', key).update(raw).digest('hex');

	function receive(headers: IDataObject, request: IDataObject = {}, respond: Responder = never, extra: IDataObject = {}) {
		const made = fakeContext({ source: 'safeDeal', ...extra }, respond, {
			bodyData: body,
			request: { headers, ...request },
			staticData: { source: 'safeDeal', secret },
		});
		return { ...made, run: () => trigger.webhook.call(made.ctx) };
	}

	const signature = (value: string) => ({ 'x-avito-safedeal-signature': value });

	it('accepts a valid HMAC of the raw body and loads the order', async () => {
		const rawBody = Buffer.from(JSON.stringify(body));
		const { run, res, calls } = receive(
			signature(signed(rawBody)),
			{ rawBody },
			routes({ 'GET /safedeal/1/orders/ord%2F1': ok({ id: 'ord/1', state: 'paid' }) }),
		);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(calls[0].url).toBe('https://api.avito.ru/safedeal/1/orders/ord%2F1');
		expect(out.workflowData).toEqual([[{ json: { notification: body, id: 'ord/1', state: 'paid' } }]]);
	});

	it('accepts an upper-case hex signature', async () => {
		const rawBody = Buffer.from('{"data":{"orderId":"1"}}');
		const { run, res } = receive(
			signature(signed(rawBody).toUpperCase()),
			{ rawBody },
			() => ok({ id: '1' }),
		);

		await run();

		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('rejects a signature made with another secret', async () => {
		const rawBody = Buffer.from(JSON.stringify(body));
		const { run, res, calls } = receive(signature(signed(rawBody, 'other')), { rawBody });

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(out.workflowData).toBeUndefined();
		expect(calls).toEqual([]);
	});

	it('rejects a signature of a changed body', async () => {
		const rawBody = Buffer.from(JSON.stringify(body));
		const { run, res } = receive(signature(signed('{"data":{}}')), { rawBody });

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects a signature that is not hex', async () => {
		const { run, res } = receive(signature('not-hex!'), { rawBody: Buffer.from('{}') });

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects a request without the signature header', async () => {
		const { run, res } = receive({}, { rawBody: Buffer.from(JSON.stringify(body)) });

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('checks the raw bytes, not the parsed body, when they differ', async () => {
		const rawBody = Buffer.from('{ "data": { "orderId": "1" } }');
		const { run, res } = receive(
			signature(signed(JSON.stringify({ data: { orderId: '1' } }))),
			{ rawBody },
			() => ok({}),
		);

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('falls back to the JSON of the parsed body when there is no raw body', async () => {
		const { run, res } = receive(signature(signed(JSON.stringify(body))), {}, () => ok({ id: 'x' }));

		await run();

		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('rejects everything when the kept secret is missing', async () => {
		const made = fakeContext({ source: 'safeDeal' }, never, {
			bodyData: body,
			request: { headers: signature(signed(JSON.stringify(body))) },
		});

		await trigger.webhook.call(made.ctx);

		expect(made.res.status).toHaveBeenCalledWith(403);
	});

	it('emits the plain notification when the body names no order', async () => {
		const plain = { event: 'ping' };
		const made = fakeContext({ source: 'safeDeal' }, never, {
			bodyData: plain,
			request: { headers: signature(signed(JSON.stringify(plain))) },
			staticData: { secret },
		});

		const out = await trigger.webhook.call(made.ctx);

		expect(out.workflowData).toEqual([[{ json: plain }]]);
	});

	it('emits the plain notification when loading is off', async () => {
		const rawBody = Buffer.from(JSON.stringify(body));
		const { run, calls } = receive(signature(signed(rawBody)), { rawBody }, never, {
			options: { loadDetails: false },
		});

		const out = await run();

		expect(out.workflowData).toEqual([[{ json: body }]]);
		expect(calls).toEqual([]);
	});
});

describe('webhook of car service bookings', () => {
	const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const otherPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const pem = (key: typeof pair.publicKey) => key.export({ type: 'spki', format: 'pem' }) as string;
	const sign = (raw: Buffer, key = pair.privateKey) =>
		cryptoSign('sha256', raw, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }).toString('base64');
	const body = { id: 'b/1', status: 'new' };
	const rawBody = Buffer.from(JSON.stringify(body));
	const CERT = 'GET /carservice/v1/bookings/sub/cert';

	/** Answers the cert request with the public key and counts it; the booking details too. */
	function avito(ttl: number, publicKey = pem(pair.publicKey)) {
		const certCalls: Call[] = [];
		const respond: Responder = routes({
			[CERT]: (call) => {
				certCalls.push(call);
				return ok({ public_key: publicKey, ttl });
			},
			'GET /carservice/v1/bookings/b%2F1/info': ok({ id: 'b/1', car: 'Lada' }),
		});
		return { respond, certCalls };
	}

	function receive(signature: string | undefined, respond: Responder, extra: IDataObject = {}, raw = rawBody) {
		const headers = signature === undefined ? {} : { 'x-avito-carservices-signature': signature };
		const made = fakeContext({ source: 'carServiceBookings', ...extra }, respond, {
			bodyData: body,
			request: { headers, rawBody: raw },
		});
		return { ...made, run: () => trigger.webhook.call(made.ctx) };
	}

	beforeEach(() => {
		clearCarServiceKeys();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('accepts a valid RSA-PSS signature and loads the booking', async () => {
		const { respond, certCalls } = avito(3600);
		const { run, res } = receive(sign(rawBody), respond);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(200);
		expect(certCalls).toHaveLength(1);
		expect(out.workflowData).toEqual([[{ json: { notification: body, id: 'b/1', car: 'Lada' } }]]);
	});

	it('rejects a signature made with another private key', async () => {
		const { respond } = avito(3600);
		const { run, res } = receive(sign(rawBody, otherPair.privateKey), respond);

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(out.workflowData).toBeUndefined();
	});

	it('rejects a valid signature of another body', async () => {
		const { respond } = avito(3600);
		const { run, res } = receive(sign(Buffer.from('{"id":"other"}')), respond);

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects garbage in the signature header', async () => {
		const { respond } = avito(3600);
		const { run, res } = receive('@@not-a-signature@@', respond);

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects a request without the signature and does not fetch the key', async () => {
		const { respond, certCalls } = avito(3600);
		const { run, res } = receive(undefined, respond);

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(certCalls).toEqual([]);
	});

	it('rejects the notification when the key cannot be fetched', async () => {
		const { run, res } = receive(sign(rawBody), () => ({ statusCode: 500, body: '' }));

		const out = await run();

		expect(res.status).toHaveBeenCalledWith(403);
		expect(out.workflowData).toBeUndefined();
	});

	it('rejects the notification when the answer carries no public key', async () => {
		const { run, res } = receive(sign(rawBody), () => ok({ ttl: 3600 }));

		await run();

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('keeps the key for ttl seconds: one cert request for two notifications', async () => {
		const { respond, certCalls } = avito(3600);

		await receive(sign(rawBody), respond).run();
		await receive(sign(rawBody), respond).run();

		expect(certCalls).toHaveLength(1);
	});

	it('does not keep the key when ttl is 0', async () => {
		const { respond, certCalls } = avito(0);

		await receive(sign(rawBody), respond).run();
		await receive(sign(rawBody), respond).run();

		expect(certCalls).toHaveLength(2);
	});

	it('fetches the key again after ttl has passed', async () => {
		const { respond, certCalls } = avito(60);
		await receive(sign(rawBody), respond).run();

		vi.setSystemTime(new Date('2026-12-18T12:01:01Z'));
		await receive(sign(rawBody), respond).run();

		expect(certCalls).toHaveLength(2);
	});

	it('renews the key once when a signature is refused and accepts the new key', async () => {
		let current = pem(otherPair.publicKey);
		const certCalls: Call[] = [];
		const respond: Responder = routes({
			[CERT]: (call) => {
				certCalls.push(call);
				return ok({ public_key: current, ttl: 3600 });
			},
			'GET /carservice/v1/bookings/b%2F1/info': ok({ id: 'b/1' }),
		});
		await receive(sign(rawBody), respond).run();
		current = pem(pair.publicKey);
		vi.setSystemTime(new Date('2026-12-18T12:01:01Z'));

		const { run, res } = receive(sign(rawBody), respond);
		await run();

		expect(certCalls).toHaveLength(2);
		expect(res.status).toHaveBeenLastCalledWith(200);
	});

	it('renews the key at most once in 60 seconds, however many signatures are refused', async () => {
		const { respond, certCalls } = avito(3600, pem(otherPair.publicKey));
		await receive(sign(rawBody), respond).run();

		vi.setSystemTime(new Date('2026-12-18T12:00:30Z'));
		const second = receive(sign(rawBody), respond);
		await second.run();

		expect(certCalls).toHaveLength(1);
		expect(second.res.status).toHaveBeenCalledWith(403);
	});

	it('renews the key again once the 60 seconds have passed', async () => {
		const { respond, certCalls } = avito(3600, pem(otherPair.publicKey));
		await receive(sign(rawBody), respond).run();

		vi.setSystemTime(new Date('2026-12-18T12:01:01Z'));
		await receive(sign(rawBody), respond).run();

		expect(certCalls).toHaveLength(2);
	});

	it('emits the plain notification when loading is off', async () => {
		const { respond } = avito(3600);
		const { run, calls } = receive(sign(rawBody), respond, { options: { loadDetails: false } });

		const out = await run();

		expect(out.workflowData).toEqual([[{ json: body }]]);
		expect(calls.map((c) => c.path)).toEqual(['/carservice/v1/bookings/sub/cert']);
	});
});

describe('create and delete of car service and Safe Deal', () => {
	it('subscribes car service bookings with the URL and keeps no secret', async () => {
		const { create, calls, staticData } = hook(
			{ source: 'carServiceBookings' },
			routes({ 'POST /carservice/v1/bookings/sub/subscribe': ok({}) }),
			{ staticData: { secret: 'left-over' } },
		);

		await create();

		expect(calls[0].body).toEqual({ url: URL_NOW });
		expect(staticData).toEqual({ source: 'carServiceBookings', url: URL_NOW });
	});

	it('unsubscribes car service bookings with an empty body', async () => {
		const { remove, calls, staticData } = hook(
			{ source: 'carServiceBookings' },
			routes({ 'POST /carservice/v1/bookings/sub/unsubscribe': ok({}) }),
			{ staticData: { source: 'carServiceBookings', url: URL_NOW } },
		);

		await remove();

		expect(calls[0].body).toEqual({});
		expect(staticData).toEqual({});
	});

	it('counts a missing car service subscription as removed', async () => {
		const { remove } = hook(
			{ source: 'carServiceBookings' },
			() => ({ statusCode: 404, body: { message: 'gone' } }),
			{ staticData: { source: 'carServiceBookings', url: URL_NOW } },
		);

		expect(await remove()).toBe(true);
	});

	it('removes the old Safe Deal webhook first, then subscribes and keeps the secret Avito made', async () => {
		const { create, calls, staticData } = hook(
			{ source: 'safeDeal' },
			routes({
				'POST /safedeal/1/webhook/unsubscribe': ok({}),
				'POST /safedeal/1/webhook': ok({ secret: 'avito-made' }),
			}),
		);

		await create();

		expect(calls.map((c) => c.path)).toEqual(['/safedeal/1/webhook/unsubscribe', '/safedeal/1/webhook']);
		expect(calls[1].body).toEqual({ url: URL_NOW });
		expect(staticData).toEqual({ source: 'safeDeal', url: URL_NOW, secret: 'avito-made' });
	});

	it('reads the Safe Deal secret from result.secret too', async () => {
		const { create, staticData } = hook(
			{ source: 'safeDeal' },
			routes({
				'POST /safedeal/1/webhook/unsubscribe': ok({}),
				'POST /safedeal/1/webhook': ok({ result: { secret: 'nested' } }),
			}),
		);

		await create();

		expect(staticData.secret).toBe('nested');
	});

	it('goes on when there was no Safe Deal webhook to remove', async () => {
		const { create } = hook(
			{ source: 'safeDeal' },
			routes({
				'POST /safedeal/1/webhook/unsubscribe': { statusCode: 404, body: { message: 'not found' } },
				'POST /safedeal/1/webhook': ok({ secret: 's' }),
			}),
		);

		expect(await create()).toBe(true);
	});

	it('fails and keeps nothing when Avito returns no Safe Deal secret', async () => {
		const { create, staticData } = hook(
			{ source: 'safeDeal' },
			routes({ 'POST /safedeal/1/webhook/unsubscribe': ok({}), 'POST /safedeal/1/webhook': ok({ ok: true }) }),
		);

		await expect(create()).rejects.toThrow(/no secret/i);

		expect(staticData).toEqual({});
	});

	it('unsubscribes Safe Deal and drops the kept secret', async () => {
		const { remove, calls, staticData } = hook(
			{ source: 'safeDeal' },
			routes({ 'POST /safedeal/1/webhook/unsubscribe': ok({}) }),
			{ staticData: { source: 'safeDeal', url: URL_NOW, secret: 's' } },
		);

		await remove();

		expect(calls[0].path).toBe('/safedeal/1/webhook/unsubscribe');
		expect(staticData).toEqual({});
	});

	it('counts a missing Safe Deal webhook as removed', async () => {
		const { remove } = hook(
			{ source: 'safeDeal' },
			() => ({ statusCode: 404, body: { message: 'Not found' } }),
			{ staticData: { source: 'safeDeal', url: URL_NOW, secret: 's' } },
		);

		expect(await remove()).toBe(true);
	});

	it('is always false in checkExists for car service and Safe Deal, which Avito cannot list', async () => {
		const car = hook({ source: 'carServiceBookings' }, never, {
			staticData: { source: 'carServiceBookings', url: URL_NOW },
		});
		const deal = hook({ source: 'safeDeal' }, never, {
			staticData: { source: 'safeDeal', url: URL_NOW, secret: 's' },
		});

		expect(await car.checkExists()).toBe(false);
		expect(await deal.checkExists()).toBe(false);
	});
});
