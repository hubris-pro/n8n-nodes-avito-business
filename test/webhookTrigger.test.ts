import type { IDataObject } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccountIds, clearOwnTokens } from '../nodes/shared/api';
import { AvitoTrigger } from '../nodes/AvitoTrigger/AvitoTrigger.node';
import { fakeContext, ok, routes, type FakeOptions, type Responder } from './helpers';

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

	it('starts the workflow with the body of a digital goods notification', async () => {
		const body = { orderId: 'o1', status: 'paid' };

		const out = await receive({ source: 'digitalGoodsOrders' }, body).run();

		expect(out.workflowData).toEqual([[{ json: body }]]);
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

	it('loads the application by its ID and adds the ID to it', async () => {
		const { run, calls } = receive(
			{ applyId: 'a1' },
			{ 'x-secret': secret },
			routes({ 'POST /job/v1/applications/get_by_ids': ok({ applies: [{ id: 'a1', vacancy: 'Cook' }] }) }),
		);

		const out = await run();

		expect(calls[0].body).toEqual({ ids: ['a1'] });
		expect(out.workflowData).toEqual([[{ json: { applyId: 'a1', id: 'a1', vacancy: 'Cook' } }]]);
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
			options: { loadApplication: false },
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
