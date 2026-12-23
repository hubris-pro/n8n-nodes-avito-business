import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type { AvitoRequest } from '../shared/api';
import { avitoBody, selfAccountId } from '../shared/api';
import { toDateOnly } from '../shared/dates';
import { getPath } from '../shared/request';
import { PACKAGE_SUMMARY } from '../shared/summary';
import { pickNew, stateFor, toMs, type Candidate, type PollState } from './lib/state';

export const POLL_RATE_HINT = 'Make the poll interval of the trigger longer.';
/** Most pages one poll reads, so a burst of new elements is not lost and a poll stays short. */
export const MAX_POLL_PAGES = 10;
const DAY_MS = 24 * 3600 * 1000;


interface RequestContext {
	now: number;
	options: IDataObject;
	accountId?: number;
	timeZone: string;
	itemId?: number;
}

/** How to get the next page of the list an event watches. */
interface EventPage {
	kind: 'offset' | 'page' | 'cursor';
	in: 'query' | 'body';
	key: string;
	sizeKey: string;
	size: number;
	/** Newest first: reading stops at the first page that has a known element. */
	newestFirst: boolean;
}

interface EventSpec {
	name: string;
	description: string;
	request: (c: RequestContext) => Omit<AvitoRequest, 'retry' | 'rateLimitHint'>;
	/** The path holds the ID of the account of the credential. */
	needsAccount?: boolean;
	list: string;
	page: EventPage;
	id: (json: IDataObject) => string;
	/** Creation time of an element; `undefined` means "now" (Avito gives no time for it). */
	time?: (json: IDataObject) => number | undefined;
	/** Elements the event ignores (still remembered, so they never come back as new). */
	keep?: (json: IDataObject) => boolean;
	/** Turn the new elements into output items (one request for all of them). */
	details?: (ctx: IPollFunctions, fresh: IDataObject[]) => Promise<IDataObject[]>;
}

const windowStart = (now: number, options: IDataObject) =>
	now - Math.max(1, Number(options.lookbackDays) || 7) * DAY_MS;
const iso = (ms: number) => new Date(ms).toISOString();

export const EVENTS: Record<string, EventSpec> = {
	newReview: {
		name: 'New Review',
		description: 'A buyer left a review about the account',
		request: () => ({ method: 'GET', path: '/ratings/v1/reviews' }),
		list: 'reviews',
		page: { kind: 'offset', in: 'query', key: 'offset', sizeKey: 'limit', size: 50, newestFirst: true },
		id: (j) => String(j.id),
		time: (j) => toMs(j.createdAt),
	},
	newOrder: {
		name: 'New Order',
		description: 'A new order with Avito Delivery or pickup',
		request: () => ({
			method: 'GET',
			path: '/order-management/1/orders',
			access: 'orders with Avito Delivery or pickup enabled for the account',
		}),
		list: 'orders',
		page: { kind: 'page', in: 'query', key: 'page', sizeKey: 'limit', size: 20, newestFirst: false },
		id: (j) => String(j.id),
		time: (j) => toMs(j.createdAt),
	},
	orderStatusChanged: {
		name: 'Order Status Changed',
		description: 'An order moved to another status',
		request: () => ({
			method: 'GET',
			path: '/order-management/1/orders',
			access: 'orders with Avito Delivery or pickup enabled for the account',
		}),
		list: 'orders',
		page: { kind: 'page', in: 'query', key: 'page', sizeKey: 'limit', size: 20, newestFirst: false },
		id: (j) => `${String(j.id)}:${String(j.status)}`,
		time: (j) => toMs(j.updatedAt),
	},
	newChatMessage: {
		name: 'New Chat Message',
		description: 'A chat got a new incoming message (one item per chat; needs the Messenger API subscription)',
		needsAccount: true,
		request: (c) => ({
			method: 'GET',
			path: `/messenger/v2/accounts/${c.accountId}/chats`,
			query: { unread_only: true },
			tariff: 'Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services)',
		}),
		list: 'chats',
		page: { kind: 'offset', in: 'query', key: 'offset', sizeKey: 'limit', size: 100, newestFirst: true },
		id: (j) => `${String(j.id)}:${String(getPath(j, 'last_message.id'))}`,
		time: (j) => toMs(getPath(j, 'last_message.created')),
		keep: (j) => getPath(j, 'last_message.direction') !== 'out',
	},
	uploadFinished: {
		name: 'Autoload Upload Finished',
		description: 'An autoload upload finished, with or without errors',
		request: () => ({
			method: 'GET',
			path: '/autoload/v4/uploads',
			tariff: 'Avito tariff that includes autoload (Extended subscription or higher)',
		}),
		list: 'uploads',
		page: { kind: 'page', in: 'query', key: 'page', sizeKey: 'perPage', size: 50, newestFirst: true },
		// The ID and the status together: an upload in progress shows up again when it finishes.
		id: (j) => `${String(j.upload_id)}:${String(j.status)}`,
		time: (j) => toMs(j.started_at),
		keep: (j) => j.status !== 'processing',
	},
	newCall: {
		name: 'New Call (Call Tracking)',
		description: 'A new call to a call tracking number',
		request: (c) => ({
			method: 'POST',
			path: '/calltracking/v1/getCalls/',
			body: { dateTimeFrom: iso(windowStart(c.now, c.options)), dateTimeTo: iso(c.now) },
			access: 'Avito call tracking enabled for the account',
		}),
		list: 'calls',
		page: { kind: 'offset', in: 'body', key: 'offset', sizeKey: 'limit', size: 100, newestFirst: false },
		id: (j) => String(j.callId),
		time: (j) => toMs(j.callTime),
	},
	newCpaCall: {
		name: 'New CPA Call',
		description: 'A new call paid as a target action',
		request: (c) => ({
			method: 'POST',
			path: '/cpa/v2/callsByTime',
			headers: { 'X-Source': 'n8n' },
			body: { dateTimeFrom: iso(windowStart(c.now, c.options)) },
			access: 'pay-per-target-action (CPA) enabled for the account',
		}),
		list: 'calls',
		page: { kind: 'offset', in: 'body', key: 'offset', sizeKey: 'limit', size: 100, newestFirst: false },
		id: (j) => String(j.id),
		time: (j) => toMs(j.createTime),
	},
	newCpaChat: {
		name: 'New CPA Chat',
		description: 'A new chat paid as a target action',
		request: (c) => ({
			method: 'POST',
			path: '/cpa/v2/chatsByTime',
			headers: { 'X-Source': 'n8n' },
			body: { dateTimeFrom: iso(windowStart(c.now, c.options)) },
			access: 'pay-per-target-action (CPA) enabled for the account',
		}),
		list: 'chats',
		page: { kind: 'offset', in: 'body', key: 'offset', sizeKey: 'limit', size: 100, newestFirst: false },
		id: (j) => String(getPath(j, 'chat.actionId') ?? getPath(j, 'chat.messageId')),
		time: (j) => toMs(getPath(j, 'chat.date')),
	},
	newJobApplication: {
		name: 'New Job Application',
		description: 'A new application to a vacancy (Avito Jobs employers)',
		request: (c) => ({
			method: 'GET',
			path: '/job/v1/applications/get_ids',
			query: { createdAtFrom: toDateOnly(windowStart(c.now, c.options), c.timeZone) as string },
			access: 'an Avito Jobs employer account',
		}),
		list: 'applies',
		page: { kind: 'cursor', in: 'query', key: 'cursor', sizeKey: '', size: 100, newestFirst: false },
		id: (j) => String(j.id),
		time: (j) => toMs(j.created_at),
		details: async (ctx, fresh) => {
			const out: IDataObject[] = [];
			for (let i = 0; i < fresh.length; i += 100) {
				const ids = fresh.slice(i, i + 100).map((j) => String(j.id));
				const answer = await avitoBody<IDataObject>(ctx, {
					method: 'POST',
					path: '/job/v1/applications/get_by_ids',
					body: { ids },
					retry: false,
					rateLimitHint: POLL_RATE_HINT,
				});
				const byId = new Map(
					((answer.applies as IDataObject[] | undefined) ?? []).map((a) => [String(a.id), a]),
				);
				out.push(...ids.map((id) => byId.get(id) ?? { id }));
			}
			return out;
		},
	},
	newDigitalGoodsOrder: {
		name: 'New Digital Goods Order',
		description: 'A new order of digital goods',
		request: (c) => ({
			method: 'GET',
			path: '/digital-goods/v1/orders',
			query: { created_at_from: iso(windowStart(c.now, c.options)) },
			access: 'digital goods selling enabled for the account',
		}),
		list: 'orders',
		page: { kind: 'offset', in: 'query', key: 'offset', sizeKey: 'limit', size: 100, newestFirst: false },
		id: (j) => String(j.id),
		time: (j) => toMs(j.created_at),
	},
	newWalletOperation: {
		name: 'New Wallet Operation',
		description: 'Money or bonuses moved on the Avito wallet: payments, refunds, top-ups',
		request: (c) => ({
			method: 'POST',
			path: '/core/v1/accounts/operations_history/',
			body: { dateTimeFrom: iso(windowStart(c.now, c.options)), dateTimeTo: iso(c.now) },
		}),
		list: 'result.operations',
		page: { kind: 'offset', in: 'body', key: '', sizeKey: '', size: 0, newestFirst: false },
		// Avito gives operations no ID: their time, kind and amounts tell them apart.
		id: (j) =>
			[j.updatedAt, j.paidAt, j.operationType, j.serviceId, j.itemId, j.amountTotal, j.amountRub]
				.map((v) => String(v ?? ''))
				.join('|'),
		time: (j) => toMs(j.updatedAt),
	},
	newCarServiceBooking: {
		name: 'New Car Service Booking',
		description: 'A new booking request of a car service (online booking)',
		request: () => ({
			method: 'GET',
			path: '/carservice/v1/bookings',
			access: 'online booking for car services enabled for the account',
		}),
		list: '',
		page: { kind: 'cursor', in: 'query', key: 'last', sizeKey: 'limit', size: 50, newestFirst: true },
		id: (j) => String(j.id),
		details: async (ctx, fresh) => {
			const out: IDataObject[] = [];
			for (const booking of fresh) {
				const info = await avitoBody<IDataObject>(ctx, {
					method: 'GET',
					path: `/carservice/v1/bookings/${encodeURIComponent(String(booking.id))}/info`,
					retry: false,
					rateLimitHint: POLL_RATE_HINT,
				});
				out.push({ ...booking, ...info });
			}
			return out;
		},
	},
	newBooking: {
		name: 'New Booking',
		description: 'A new booking of a short-term rent item',
		needsAccount: true,
		request: (c) => ({
			method: 'GET',
			path: `/realty/v1/accounts/${c.accountId}/items/${c.itemId}/bookings`,
			query: {
				date_start: toDateOnly(c.now, c.timeZone) as string,
				date_end: toDateOnly(c.now + 365 * DAY_MS, c.timeZone) as string,
				with_unpaid: true,
			},
			access: 'short-term rent listings on the account',
		}),
		list: 'bookings',
		page: { kind: 'offset', in: 'query', key: '', sizeKey: '', size: 0, newestFirst: false },
		id: (j) => String(j.avito_booking_id),
	},
};

const PERIOD_EVENTS = ['newCall', 'newCpaCall', 'newCpaChat', 'newJobApplication', 'newDigitalGoodsOrder', 'newWalletOperation'];

/** Elements of an answer as candidates for the trigger. */
export function candidates(spec: EventSpec, answer: unknown, now: number): Candidate[] {
	const raw = getPath(answer, spec.list);
	const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as IDataObject[];
	return list.map((json) => ({ id: spec.id(json), t: spec.time?.(json) ?? now, json }));
}

/** The request of one page. */
export function pageRequest(
	spec: EventSpec,
	base: Omit<AvitoRequest, 'retry' | 'rateLimitHint'>,
	position: number | string | undefined,
): AvitoRequest {
	const request: AvitoRequest = { ...base, retry: false, rateLimitHint: POLL_RATE_HINT };
	const { page } = spec;
	const set: Record<string, unknown> = {};
	if (page.sizeKey) set[page.sizeKey] = page.size;
	if (page.key && position !== undefined) set[page.key] = position;
	if (page.in === 'query') request.query = { ...(base.query ?? {}), ...(set as Record<string, string | number>) };
	else request.body = { ...((base.body as IDataObject | undefined) ?? {}), ...(set as IDataObject) };
	return request;
}

export class AvitoPollTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Avito Poll Trigger',
		name: 'avitoPollTrigger',
		icon: { light: 'file:../../icons/avito.svg', dark: 'file:../../icons/avito.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["event"]}}',
		description: `${PACKAGE_SUMMARY}, and start workflows on new Avito reviews, orders, chat messages, autoload uploads, calls, target actions, job applications, bookings, car service bookings and wallet operations (checked by polling)`,
		defaults: { name: 'Avito Poll Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'avitoOAuth2Api', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: Object.entries(EVENTS)
					.map(([value, e]) => ({ name: e.name, value, description: e.description }))
					.sort((a, b) => a.name.localeCompare(b.name)),
				default: 'newReview',
			},
			{
				displayName: 'Item ID',
				name: 'itemId',
				type: 'number',
				typeOptions: { numberPrecision: 0 },
				required: true,
				default: 0,
				description: 'ID of the short-term rent item to watch',
				displayOptions: { show: { event: ['newBooking'] } },
			},
			{
				displayName:
					'For chat messages, job applications and digital goods orders the Avito Trigger (webhooks) reacts instantly.',
				name: 'webhookNotice',
				type: 'notice',
				default: '',
				displayOptions: {
					show: { event: ['newChatMessage', 'newJobApplication', 'newDigitalGoodsOrder'] },
				},
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Look Back (Days)',
						name: 'lookbackDays',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 90 },
						default: 7,
						description: 'How many days back each poll looks for new elements',
						displayOptions: { show: { '/event': PERIOD_EVENTS } },
					},
				],
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as string;
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const spec = EVENTS[event];
		if (!spec) throw new NodeOperationError(this.getNode(), `Unknown event: ${event}`);
		const manual = this.getMode() === 'manual';
		const now = Date.now();
		const context: RequestContext = { now, options, timeZone: this.getTimezone() };
		if (spec.needsAccount) context.accountId = await selfAccountId(this);
		if (event === 'newBooking') {
			context.itemId = Number(this.getNodeParameter('itemId', 0));
			if (!context.itemId) throw new NodeOperationError(this.getNode(), 'Enter the ID of the item to watch');
		}
		const state = manual ? undefined : stateFor(this.getWorkflowStaticData('node'), event);
		const known = new Set((state?.seen ?? []).map((e) => e.id));
		const base = spec.request(context);
		const found: Candidate[] = [];
		const paged = !!spec.page.key;
		let position: number | string | undefined =
			spec.page.kind === 'page' ? 1 : spec.page.kind === 'offset' && paged ? 0 : undefined;
		// A manual run shows data from the first page; a poll reads on while pages may hold new elements.
		const pages = manual || !paged ? 1 : MAX_POLL_PAGES;
		for (let i = 0; i < pages; i++) {
			const answer = await avitoBody<unknown>(this, pageRequest(spec, base, position));
			const page = candidates(spec, answer, now);
			found.push(...page);
			if (page.length === 0 || (spec.page.size && page.length < spec.page.size)) break;
			// The first poll of a newest-first list only needs the top page to know where it stands.
			if (state?.floor === undefined && spec.page.newestFirst) break;
			if (spec.page.newestFirst && page.some((c) => known.has(c.id))) break;
			if (spec.page.kind === 'page') position = Number(position) + 1;
			else if (spec.page.kind === 'offset') position = Number(position) + page.length;
			else {
				const next = page[page.length - 1].json.id;
				if (next === undefined || next === null || next === '' || next === position) break;
				position = String(next);
			}
		}
		const relevant = (c: Candidate) => !spec.keep || spec.keep(c.json);

		if (manual) {
			// Nothing yet is not an error: n8n shows "No output data" for a trigger that returns null.
			const shown = found.filter(relevant);
			if (shown.length === 0) return null;
			const latest = shown.reduce((a, b) => (b.t >= a.t ? b : a));
			const [json] = spec.details ? await spec.details(this, [latest.json]) : [latest.json];
			return [[{ json }]];
		}

		const fresh = pickNew(state as PollState, found).filter(relevant);
		if (fresh.length === 0) return null;
		const items = spec.details ? await spec.details(this, fresh.map((c) => c.json)) : fresh.map((c) => c.json);
		return [items.map((json) => ({ json }))];
	}
}
