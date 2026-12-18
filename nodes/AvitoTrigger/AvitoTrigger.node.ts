import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { avitoBody } from '../shared/api';
import { getPath } from '../shared/request';
import { PACKAGE_SUMMARY } from '../shared/summary';
import { carServiceSignatureValid, headerValue, hmacSignatureValid, newSecret, rawBodyOf, sameSecret } from './lib/verify';

export type Source =
	| 'messenger'
	| 'jobApplications'
	| 'digitalGoodsOrders'
	| 'carServiceBookings'
	| 'safeDeal';

const MESSENGER_TARIFF =
	'Avito tariff that includes the Messenger API (Maximum for goods; Extended or Maximum for services)';
const JOBS_TARIFF = 'Maximum subscription in Avito Jobs';
const DIGITAL_ACCESS = 'digital goods selling enabled for the account';
const CARSERVICE_ACCESS = 'online booking for car services enabled for the account';
const SAFEDEAL_ACCESS = 'Safe Deal for business services enabled for the account';

/** Where the notifications come from: each source has its own subscription methods in the Avito API. */
export const SOURCES = [
	{
		name: 'Car Service Bookings',
		value: 'carServiceBookings',
		description: 'New booking requests of a car service (online booking)',
	},
	{
		name: 'Digital Goods Orders',
		value: 'digitalGoodsOrders',
		description: 'Status changes of digital goods orders',
	},
	{
		name: 'Job Applications',
		value: 'jobApplications',
		description: 'New and updated applications to vacancies (Maximum subscription in Avito Jobs)',
	},
	{
		name: 'Messenger',
		value: 'messenger',
		description: 'New messages in Avito chats (needs a tariff with the Messenger API)',
	},
	{
		name: 'Safe Deal Orders',
		value: 'safeDeal',
		description: 'Status changes of Safe Deal orders for business services',
	},
];

export const MESSAGE_TYPES = [
	{ name: 'Call', value: 'call' },
	{ name: 'Deleted', value: 'deleted' },
	{ name: 'Image', value: 'image' },
	{ name: 'Item', value: 'item' },
	{ name: 'Link', value: 'link' },
	{ name: 'Location', value: 'location' },
	{ name: 'System', value: 'system' },
	{ name: 'Text', value: 'text' },
	{ name: 'Voice', value: 'voice' },
];

/** Sources for which Avito keeps one subscription per account: activation takes it over. */
export const SINGLE_SUBSCRIPTION: Source[] = ['digitalGoodsOrders', 'carServiceBookings', 'safeDeal'];

const isNotFound = (error: unknown) =>
	error instanceof NodeApiError &&
	(error.httpCode === '404' ||
		/not found|не найден/i.test(`${error.message} ${error.description ?? ''}`));

const asApiError = (ctx: IHookFunctions, error: unknown) =>
	error instanceof NodeApiError || error instanceof NodeOperationError
		? error
		: new NodeOperationError(ctx.getNode(), error as Error);

/** URLs Avito sends messenger notifications to now. */
export async function messengerUrls(ctx: IHookFunctions): Promise<string[]> {
	const answer = await avitoBody<IDataObject>(ctx, {
		method: 'POST',
		path: '/messenger/v1/subscriptions',
		body: {},
		tariff: MESSENGER_TARIFF,
	});
	return ((answer.subscriptions as IDataObject[] | undefined) ?? []).map((s) => String(s.url ?? ''));
}

/** URLs Avito sends job application notifications to now. */
export async function jobUrls(ctx: IHookFunctions): Promise<string[]> {
	const answer = await avitoBody<IDataObject>(ctx, {
		method: 'GET',
		path: '/job/v1/applications/webhooks',
		tariff: JOBS_TARIFF,
	});
	return ((answer.webhooks as IDataObject[] | undefined) ?? []).map((s) => String(s.url ?? ''));
}

/** Sources whose secret the node makes and gives Avito; Avito checks the URL with it at once. */
export const NODE_SECRET: Source[] = ['jobApplications', 'digitalGoodsOrders'];

/**
 * Subscribe the URL and return the secret to check notifications with, if any. For the sources in
 * NODE_SECRET the secret must already be kept in the static data: Avito checks the URL with a request
 * that carries it before it saves the subscription. For Safe Deal, Avito makes the secret.
 */
export async function subscribe(
	ctx: IHookFunctions,
	source: Source,
	url: string,
	secret?: string,
): Promise<string | undefined> {
	if (NODE_SECRET.includes(source) && !secret) {
		throw new NodeOperationError(ctx.getNode(), 'No secret for the webhook subscription');
	}
	switch (source) {
		case 'messenger':
			await avitoBody(ctx, {
				method: 'POST',
				path: '/messenger/v3/webhook',
				body: { url },
				write: true,
				tariff: MESSENGER_TARIFF,
			});
			return undefined;
		case 'jobApplications':
			await avitoBody(ctx, {
				method: 'PUT',
				path: '/job/v1/applications/webhook',
				body: { url, secret: secret as string },
				write: true,
				tariff: JOBS_TARIFF,
			});
			return secret;
		case 'digitalGoodsOrders':
			await avitoBody(ctx, {
				method: 'POST',
				path: '/digital-goods/v1/webhook',
				body: { url, secret: secret as string },
				write: true,
				access: DIGITAL_ACCESS,
			});
			return secret;
		case 'carServiceBookings':
			await avitoBody(ctx, {
				method: 'POST',
				path: '/carservice/v1/bookings/sub/subscribe',
				body: { url },
				write: true,
				access: CARSERVICE_ACCESS,
			});
			return undefined;
		case 'safeDeal': {
			// Avito keeps one Safe Deal URL per profile and refuses another until it is removed.
			await unsubscribe(ctx, 'safeDeal', url);
			const answer = await avitoBody<IDataObject>(ctx, {
				method: 'POST',
				path: '/safedeal/1/webhook',
				body: { url },
				write: true,
				access: SAFEDEAL_ACCESS,
			});
			const made = getPath(answer, 'secret') ?? getPath(answer, 'result.secret');
			if (typeof made !== 'string' || !made) {
				throw new NodeOperationError(ctx.getNode(), 'Avito returned no secret for the Safe Deal webhook');
			}
			return made;
		}
	}
}

/** Remove the subscription of the URL. A subscription that is already gone counts as removed. */
export async function unsubscribe(ctx: IHookFunctions, source: Source, url: string): Promise<void> {
	try {
		switch (source) {
			case 'messenger':
				await avitoBody(ctx, {
					method: 'POST',
					path: '/messenger/v1/webhook/unsubscribe',
					body: { url },
					write: true,
				});
				break;
			case 'jobApplications':
				await avitoBody(ctx, {
					method: 'DELETE',
					path: '/job/v1/applications/webhook',
					query: { url },
					write: true,
				});
				break;
			case 'digitalGoodsOrders':
				// One webhook per account: there is no URL to name.
				await avitoBody(ctx, { method: 'DELETE', path: '/digital-goods/v1/webhook', write: true });
				break;
			case 'carServiceBookings':
				await avitoBody(ctx, {
					method: 'POST',
					path: '/carservice/v1/bookings/sub/unsubscribe',
					body: {},
					write: true,
				});
				break;
			case 'safeDeal':
				await avitoBody(ctx, { method: 'POST', path: '/safedeal/1/webhook/unsubscribe', body: {}, write: true });
				break;
		}
	} catch (error) {
		if (!isNotFound(error)) throw asApiError(ctx, error);
	}
}

/** Whether a notification really comes from Avito, as far as the source lets the node check. */
async function verified(ctx: IWebhookFunctions, source: Source, secret: unknown): Promise<boolean> {
	const req = ctx.getRequestObject();
	const headers = req.headers as IDataObject;
	switch (source) {
		case 'jobApplications':
		case 'digitalGoodsOrders':
			// Avito sends the secret given at subscription in X-Secret. Without a kept secret nothing can
			// be trusted; the next activation subscribes again with a new one.
			return typeof secret === 'string' && sameSecret(headerValue(headers, 'x-secret'), secret);
		case 'safeDeal':
			return (
				typeof secret === 'string' &&
				hmacSignatureValid(rawBodyOf(req, ctx.getBodyData()), secret, headerValue(headers, 'x-avito-safedeal-signature'))
			);
		case 'carServiceBookings':
			return await carServiceSignatureValid(
				ctx,
				rawBodyOf(req, ctx.getBodyData()),
				headerValue(headers, 'x-avito-carservices-signature'),
			);
		case 'messenger':
			// Avito documents no signature for messenger notifications.
			return true;
	}
}

/** The details of the object a notification names, for the sources that send only an ID. */
async function details(ctx: IWebhookFunctions, source: Source, body: IDataObject): Promise<IDataObject | undefined> {
	if (source === 'jobApplications' && body.applyId) {
		const answer = await avitoBody<IDataObject>(ctx, {
			method: 'POST',
			path: '/job/v1/applications/get_by_ids',
			body: { ids: [String(body.applyId)] },
			retry: false,
		});
		return ((answer.applies as IDataObject[] | undefined) ?? [])[0];
	}
	if (source === 'digitalGoodsOrders' && body.order_id) {
		return await avitoBody<IDataObject>(ctx, {
			method: 'GET',
			path: `/digital-goods/v1/orders/${encodeURIComponent(String(body.order_id))}`,
			retry: false,
		});
	}
	if (source === 'carServiceBookings' && body.id) {
		return await avitoBody<IDataObject>(ctx, {
			method: 'GET',
			path: `/carservice/v1/bookings/${encodeURIComponent(String(body.id))}/info`,
			retry: false,
		});
	}
	const orderId = getPath(body, 'data.orderId');
	if (source === 'safeDeal' && orderId) {
		return await avitoBody<IDataObject>(ctx, {
			method: 'GET',
			path: `/safedeal/1/orders/${encodeURIComponent(String(orderId))}`,
			retry: false,
		});
	}
	return undefined;
}

const isEmptyBody = (body: IDataObject) => !body || Object.keys(body).length === 0;

export class AvitoTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Avito Trigger',
		name: 'avitoTrigger',
		icon: { light: 'file:../../icons/avito.svg', dark: 'file:../../icons/avito.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["source"]}}',
		// n8n lists this trigger and the Avito node as one entry with this description: it names both.
		description: `${PACKAGE_SUMMARY}, and start workflows on Avito webhooks: chat messages, job applications, digital goods orders, car service bookings and Safe Deal orders`,
		defaults: { name: 'Avito Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'avitoApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
			{
				// Avito checks car service webhook URLs with a HEAD request.
				name: 'setup',
				httpMethod: 'HEAD',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Source',
				name: 'source',
				type: 'options',
				noDataExpression: true,
				required: true,
				options: SOURCES,
				default: 'messenger',
			},
			{
				displayName:
					'Avito sends messenger notifications only to accounts with a tariff that includes the Messenger API. Messages the account itself sends (also by this node) arrive too: "Only Incoming Messages" filters them out.',
				name: 'messengerNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { source: ['messenger'] } },
			},
			{
				displayName:
					'Avito keeps one webhook of this kind per account: activating this trigger replaces the URL another service may have set, and deactivating it removes the webhook.',
				name: 'singleNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { source: SINGLE_SUBSCRIPTION } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Load Details',
						name: 'loadDetails',
						type: 'boolean',
						default: true,
						description:
							'Whether to load the application, order or booking the notification names. Avito sends only its ID and status.',
						displayOptions: {
							show: {
								'/source': ['jobApplications', 'digitalGoodsOrders', 'carServiceBookings', 'safeDeal'],
							},
						},
					},
					{
						displayName: 'Message Types',
						name: 'messageTypes',
						type: 'multiOptions',
						options: MESSAGE_TYPES,
						default: [],
						description: 'Types of messages that start the workflow. Leave empty for all.',
						displayOptions: { show: { '/source': ['messenger'] } },
					},
					{
						displayName: 'Only Incoming Messages',
						name: 'onlyIncoming',
						type: 'boolean',
						default: true,
						description:
							'Whether to skip messages the account itself sent, so a workflow that replies does not trigger itself',
						displayOptions: { show: { '/source': ['messenger'] } },
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const source = this.getNodeParameter('source') as Source;
				const url = this.getNodeWebhookUrl('default') as string;
				const data = this.getWorkflowStaticData('node');
				// The subscription of another source, or one made for another URL, has to be made again.
				if (data.source !== source || data.url !== url) return false;
				if (source === 'messenger') return (await messengerUrls(this)).includes(url);
				if (source === 'jobApplications') return !!data.secret && (await jobUrls(this)).includes(url);
				// Avito cannot list the other webhooks: set them again, setting one twice is harmless.
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const source = this.getNodeParameter('source') as Source;
				const url = this.getNodeWebhookUrl('default') as string;
				const data = this.getWorkflowStaticData('node');
				// Kept before the call: Avito checks the URL with a request that carries the secret.
				const secret = NODE_SECRET.includes(source) ? newSecret() : undefined;
				if (secret) data.secret = secret;
				else delete data.secret;
				try {
					const kept = await subscribe(this, source, url, secret);
					if (kept) data.secret = kept;
					data.source = source;
					data.url = url;
				} catch (error) {
					delete data.secret;
					throw asApiError(this, error);
				}
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				// The stored URL and source, not the current ones: the user may have changed the node since.
				const source = (data.source as Source | undefined) ?? (this.getNodeParameter('source') as Source);
				const url = (data.url as string | undefined) ?? (this.getNodeWebhookUrl('default') as string);
				await unsubscribe(this, source, url);
				delete data.source;
				delete data.url;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const res = this.getResponseObject();
		if (this.getWebhookName() === 'setup') {
			res.status(200).json({});
			return { noWebhookResponse: true };
		}
		const source = this.getNodeParameter('source') as Source;
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const body = (this.getBodyData() ?? {}) as IDataObject;
		const data = this.getWorkflowStaticData('node');

		if (!(await verified(this, source, data.secret))) {
			res.status(403).json({ ok: false });
			return { noWebhookResponse: true };
		}
		// Avito checks some URLs with an empty request before it saves a subscription.
		res.status(200).json({ ok: true });
		if (isEmptyBody(body)) return { noWebhookResponse: true };

		if (source === 'messenger') {
			const value = ((body.payload as IDataObject | undefined)?.value ?? {}) as IDataObject;
			const own =
				value.author_id !== undefined &&
				value.user_id !== undefined &&
				String(value.author_id) === String(value.user_id);
			if (options.onlyIncoming !== false && own) return { noWebhookResponse: true };
			const types = (options.messageTypes as string[] | undefined) ?? [];
			if (types.length && !types.includes(String(value.type))) return { noWebhookResponse: true };
			return { noWebhookResponse: true, workflowData: [this.helpers.returnJsonArray([body])] };
		}

		if (options.loadDetails !== false) {
			try {
				const found = await details(this, source, body);
				if (found) {
					return {
						noWebhookResponse: true,
						workflowData: [this.helpers.returnJsonArray([{ notification: body, ...found }])],
					};
				}
			} catch (error) {
				// The notification still starts the workflow; the error says why the details are missing.
				return {
					noWebhookResponse: true,
					workflowData: [this.helpers.returnJsonArray([{ ...body, loadError: (error as Error).message }])],
				};
			}
		}
		return { noWebhookResponse: true, workflowData: [this.helpers.returnJsonArray([body])] };
	}
}
