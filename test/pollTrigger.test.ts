import type { IDataObject } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	AvitoPollTrigger,
	EVENTS,
	MAX_POLL_PAGES,
	POLL_RATE_HINT,
} from '../nodes/AvitoPollTrigger/AvitoPollTrigger.node';
import { pickNew, SEEN_MAX, stateFor, toMs, type PollState } from '../nodes/AvitoPollTrigger/lib/state';
import { clearAccountIds, clearOwnTokens } from '../nodes/shared/api';
import { callsTo, caught, fakeContext, ok, routes, type Call, type Responder } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

const NOW = '2026-12-18T12:00:00Z';

beforeEach(() => {
	vi.mocked(sleep).mockClear();
	clearAccountIds();
	clearOwnTokens();
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
	vi.useRealTimers();
});

const trigger = new AvitoPollTrigger();

function poll(
	params: IDataObject,
	respond: Responder,
	staticData: IDataObject = {},
	mode: 'trigger' | 'manual' = 'trigger',
) {
	const made = fakeContext(params, respond, { staticData, mode });
	return { ...made, run: () => trigger.poll.call(made.ctx) };
}

const emitted = (out: Awaited<ReturnType<typeof trigger.poll>>) => (out?.[0] ?? []).map((i) => i.json);
const review = (id: string, minute: number) => ({
	id,
	createdAt: new Date(Date.UTC(2026, 11, 17, 10, minute)).toISOString(),
});
const reviewsAnswer = (...list: IDataObject[]) => ok({ reviews: list, total: list.length });

describe('pickNew', () => {
	const c = (id: string, t: number) => ({ id, t, json: { id } });

	it('reports nothing on the first call, remembers the IDs and sets the floor to 0', () => {
		const state: PollState = {};

		expect(pickNew(state, [c('a', 10), c('b', 20)])).toEqual([]);
		expect(state.floor).toBe(0);
		expect(state.seen?.map((e) => e.id).sort()).toEqual(['a', 'b']);
	});

	it('reports an element that shows up late with an older date than the first poll saw', () => {
		const state: PollState = {};
		pickNew(state, [c('b', 20)]);

		expect(pickNew(state, [c('late', 5), c('b', 20)]).map((x) => x.id)).toEqual(['late']);
	});

	it('reports unseen items oldest first, once', () => {
		const state: PollState = {};
		pickNew(state, [c('a', 10)]);

		expect(pickNew(state, [c('c', 30), c('b', 20), c('a', 10)]).map((x) => x.id)).toEqual(['b', 'c']);
		expect(pickNew(state, [c('c', 30), c('b', 20)])).toEqual([]);
	});

	it('drops a repeated ID inside one answer', () => {
		const state: PollState = {};
		pickNew(state, []);

		expect(pickNew(state, [c('x', 1), c('x', 1)])).toHaveLength(1);
	});

	it('forgets the oldest IDs beyond the limit and never reports them as new', () => {
		const state: PollState = {};
		const many = Array.from({ length: SEEN_MAX + 5 }, (_, i) => c(`id${i}`, i + 1));
		pickNew(state, many);

		const again = pickNew(state, [c('id0', 1)]);

		expect(state.seen).toHaveLength(SEEN_MAX);
		expect(state.floor).toBe(6);
		expect(again).toEqual([]);
	});

	it('starts over when the event changes', () => {
		const data: IDataObject = { event: 'newReview', seen: [{ id: 'a', t: 1 }], floor: 0 };

		const state = stateFor(data, 'newOrder');

		expect(state).toEqual({ event: 'newOrder' });
	});

	it('keeps the state for the same event', () => {
		const data: IDataObject = { event: 'newReview', seen: [{ id: 'a', t: 1 }], floor: 0 };

		expect(stateFor(data, 'newReview').seen).toHaveLength(1);
	});
});

describe('toMs', () => {
	it('reads ISO text, unix seconds and unix milliseconds', () => {
		expect(toMs('2026-12-17T10:00:00Z')).toBe(Date.UTC(2026, 11, 17, 10));
		expect(toMs(1_800_000_000)).toBe(1_800_000_000_000);
		expect(toMs(1_800_000_000_000)).toBe(1_800_000_000_000);
	});

	it('is undefined for empty and unreadable values', () => {
		expect(toMs(undefined)).toBeUndefined();
		expect(toMs('')).toBeUndefined();
		expect(toMs('soon')).toBeUndefined();
		expect(toMs(0)).toBeUndefined();
	});
});

describe('poll basics', () => {
	it('fails for an unknown event', async () => {
		const { run } = poll({ event: 'nope' }, never());

		await expect(run()).rejects.toThrow('Unknown event: nope');
	});

	it('lists every event as an option', () => {
		const event = trigger.description.properties.find((p) => p.name === 'event');
		const values = (event?.options as Array<{ value: string }>).map((o) => o.value);

		expect(values.sort()).toEqual(Object.keys(EVENTS).sort());
	});

	it('keeps the event names sorted', () => {
		const event = trigger.description.properties.find((p) => p.name === 'event');
		const names = (event?.options as Array<{ name: string }>).map((o) => o.name);

		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
	});

	it('remembers the elements on the first poll and emits nothing', async () => {
		const { run, staticData } = poll(
			{ event: 'newReview' },
			routes({ 'GET /ratings/v1/reviews': reviewsAnswer(review('r1', 1), review('r2', 2)) }),
		);

		const out = await run();

		expect(out).toBeNull();
		expect((staticData.seen as Array<{ id: string }>).map((e) => e.id).sort()).toEqual(['r1', 'r2']);
		expect(staticData.event).toBe('newReview');
	});

	it('emits only the new elements on the next poll, oldest first', async () => {
		const staticData: IDataObject = {};
		await poll({ event: 'newReview' }, () => reviewsAnswer(review('r1', 1)), staticData).run();

		const out = await poll(
			{ event: 'newReview' },
			() => reviewsAnswer(review('r3', 3), review('r2', 2), review('r1', 1)),
			staticData,
		).run();

		expect(emitted(out).map((j) => j.id)).toEqual(['r2', 'r3']);
	});

	it('emits nothing when nothing changed', async () => {
		const staticData: IDataObject = {};
		const answer = () => reviewsAnswer(review('r1', 1));
		await poll({ event: 'newReview' }, answer, staticData).run();

		const out = await poll({ event: 'newReview' }, answer, staticData).run();

		expect(out).toBeNull();
	});

	it('starts over when the event was changed in the node', async () => {
		const staticData: IDataObject = { event: 'newOrder', seen: [{ id: 'r1', t: 1 }], floor: 0 };

		const out = await poll({ event: 'newReview' }, () => reviewsAnswer(review('r1', 1)), staticData).run();

		expect(out).toBeNull();
		expect(staticData.event).toBe('newReview');
	});

	it('asks for the first page of a newest-first list with the page size', async () => {
		const { run, calls } = poll({ event: 'newReview' }, () => reviewsAnswer());

		await run();

		expect(calls[0].query).toEqual({ limit: '50', offset: '0' });
	});
});

describe('poll manual mode', () => {
	it('returns null, not an error, when there is no data', async () => {
		const { run } = poll({ event: 'newReview' }, () => reviewsAnswer(), {}, 'manual');

		expect(await run()).toBeNull();
	});

	it('returns the latest element when there is data', async () => {
		const { run } = poll(
			{ event: 'newReview' },
			() => reviewsAnswer(review('old', 1), review('latest', 30), review('mid', 10)),
			{},
			'manual',
		);

		const out = await run();

		expect(out).toEqual([[{ json: review('latest', 30) }]]);
	});

	it('does not touch the stored state', async () => {
		const { run, staticData } = poll({ event: 'newReview' }, () => reviewsAnswer(review('r1', 1)), {}, 'manual');

		await run();

		expect(staticData).toEqual({});
	});

	it('reads only the first page', async () => {
		const full = Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, createdAt: NOW }));
		const { run, calls } = poll({ event: 'newOrder' }, () => ok({ orders: full }), {}, 'manual');

		await run();

		expect(calls).toHaveLength(1);
	});

	it('shows the latest relevant element, skipping the ones the event ignores', async () => {
		const chats = [
			{ id: 'c1', last_message: { id: 'm1', direction: 'out', created: 1_800_000_500 } },
			{ id: 'c2', last_message: { id: 'm2', direction: 'in', created: 1_800_000_100 } },
		];
		const { run } = poll(
			{ event: 'newChatMessage' },
			routes({
				'GET /core/v1/accounts/self': ok({ id: 5 }),
				'GET /messenger/v2/accounts/5/chats': ok({ chats }),
			}),
			{},
			'manual',
		);

		const out = await run();

		expect(emitted(out).map((j) => j.id)).toEqual(['c2']);
	});

	it('enriches the shown job application through get_by_ids', async () => {
		const { run } = poll(
			{ event: 'newJobApplication' },
			routes({
				'GET /job/v1/applications/get_ids': ok({ applies: [{ id: 'a1', created_at: '2026-12-17T10:00:00Z' }] }),
				'POST /job/v1/applications/get_by_ids': ok({ applies: [{ id: 'a1', vacancy: 'Cook' }] }),
			}),
			{},
			'manual',
		);

		const out = await run();

		expect(out).toEqual([[{ json: { id: 'a1', vacancy: 'Cook' } }]]);
	});
});

describe('poll paging', () => {
	const orders = (from: number, count: number) =>
		ok({ orders: Array.from({ length: count }, (_, i) => ({ id: `o${from + i}`, createdAt: NOW })) });

	it('reads page after page of an oldest-first list until a short page', async () => {
		const staticData: IDataObject = { event: 'newOrder', floor: 0, seen: [] };
		const answers = [orders(0, 20), orders(20, 20), orders(40, 5)];
		let n = 0;
		const { run, calls } = poll({ event: 'newOrder' }, () => answers[n++], staticData);

		const out = await run();

		expect(emitted(out)).toHaveLength(45);
		expect(calls.map((c) => [c.query.page, c.query.limit])).toEqual([
			['1', '20'],
			['2', '20'],
			['3', '20'],
		]);
	});

	it('reads at most MAX_POLL_PAGES pages in one poll', async () => {
		let n = 0;
		const { run, calls } = poll({ event: 'newOrder' }, () => orders(20 * n++, 20), { event: 'newOrder', floor: 0, seen: [] });

		await run();

		expect(calls).toHaveLength(MAX_POLL_PAGES);
	});

	it('stops a newest-first list at the first page that holds a known element', async () => {
		const known = Array.from({ length: 50 }, (_, i) => review(`r${i}`, i));
		const staticData: IDataObject = {};
		await poll({ event: 'newReview' }, () => reviewsAnswer(...known), staticData).run();
		const { run, calls } = poll({ event: 'newReview' }, () => reviewsAnswer(...known, review('new', 59)), staticData);

		await run();

		expect(calls).toHaveLength(1);
	});

	it('reads only the top page on the first poll of a newest-first list', async () => {
		const full = Array.from({ length: 50 }, (_, i) => review(`r${i}`, i));
		const { run, calls } = poll({ event: 'newReview' }, () => reviewsAnswer(...full));

		await run();

		expect(calls).toHaveLength(1);
	});

	it('pages an offset list in the body', async () => {
		const calls = (n: number, from: number) =>
			ok({ calls: Array.from({ length: n }, (_, i) => ({ callId: `c${from + i}`, callTime: NOW })) });
		const answers = [calls(100, 0), calls(3, 100)];
		let n = 0;
		const made = poll({ event: 'newCall' }, () => answers[n++], { event: 'newCall', floor: 0, seen: [] });

		const out = await made.run();

		expect(emitted(out)).toHaveLength(103);
		expect(made.calls.map((c) => [(c.body as IDataObject).offset, (c.body as IDataObject).limit])).toEqual([
			[0, 100],
			[100, 100],
		]);
	});

	it('pages job applications by the ID of the last element', async () => {
		const ids = (from: number, count: number) =>
			ok({ applies: Array.from({ length: count }, (_, i) => ({ id: String(from + i), created_at: NOW })) });
		const answers = [ids(1, 100), ids(101, 4)];
		let n = 0;
		const respond: Responder = (call) =>
			call.path === '/job/v1/applications/get_by_ids' ? ok({ applies: [] }) : answers[n++];
		const made = poll({ event: 'newJobApplication' }, respond, { event: 'newJobApplication', floor: 0, seen: [] });

		await made.run();

		const pages = callsTo(made.calls, '/job/v1/applications/get_ids');
		expect(pages.map((c) => c.query.cursor)).toEqual([undefined, '100']);
	});

	it('sends no paging parameters for lists that do not page', async () => {
		const { run, calls } = poll({ event: 'newWalletOperation' }, () => ok({ result: { operations: [] } }));

		await run();

		expect(calls).toHaveLength(1);
		expect(calls[0].body).toMatchObject({ dateTimeFrom: expect.any(String) });
		expect(calls[0].body).not.toHaveProperty('offset');
		expect(calls[0].body).not.toHaveProperty('limit');
	});
});

describe('poll events', () => {
	it('sends the account of the credential in the chat path and asks for unread chats', async () => {
		const { run, calls } = poll(
			{ event: 'newChatMessage' },
			routes({
				'GET /core/v1/accounts/self': ok({ id: 5 }),
				'GET /messenger/v2/accounts/5/chats': ok({ chats: [] }),
			}),
		);

		await run();

		expect(calls[1].query).toMatchObject({ unread_only: 'true' });
	});

	it('never emits outgoing chat messages', async () => {
		const chat = (id: string, direction: string, mid: string) => ({
			id,
			last_message: { id: mid, direction, created: 1_800_000_000 },
		});
		const staticData: IDataObject = {};
		const respond = (chats: IDataObject[]): Responder =>
			routes({
				'GET /core/v1/accounts/self': ok({ id: 5 }),
				'GET /messenger/v2/accounts/5/chats': ok({ chats }),
			});
		await poll({ event: 'newChatMessage' }, respond([]), staticData).run();

		const out = await poll(
			{ event: 'newChatMessage' },
			respond([chat('a', 'in', 'm1'), chat('b', 'out', 'm2')]),
			staticData,
		).run();

		expect(emitted(out).map((j) => j.id)).toEqual(['a']);
	});

	it('emits a chat again when it gets a new message', async () => {
		const chats = (mid: string, created: number): Responder =>
			routes({
				'GET /core/v1/accounts/self': ok({ id: 5 }),
				'GET /messenger/v2/accounts/5/chats': ok({ chats: [{ id: 'a', last_message: { id: mid, direction: 'in', created } }] }),
			});
		const staticData: IDataObject = {};
		await poll({ event: 'newChatMessage' }, chats('m1', 1_800_000_000), staticData).run();

		const out = await poll({ event: 'newChatMessage' }, chats('m2', 1_800_000_100), staticData).run();

		expect(emitted(out)).toHaveLength(1);
	});

	it('never emits an autoload upload that is still processing, but emits it once it finishes', async () => {
		const upload = (status: string) =>
			ok({ uploads: [{ upload_id: 'u1', status, started_at: '2026-12-17T10:00:00Z' }] });
		const staticData: IDataObject = {};
		await poll({ event: 'uploadFinished' }, () => ok({ uploads: [] }), staticData).run();

		const processing = await poll({ event: 'uploadFinished' }, () => upload('processing'), staticData).run();
		const finished = await poll({ event: 'uploadFinished' }, () => upload('success'), staticData).run();

		expect(processing).toBeNull();
		expect(emitted(finished).map((j) => j.status)).toEqual(['success']);
	});

	it('emits an order again when its status changes', async () => {
		const order = (status: string) => ok({ orders: [{ id: 'o1', status, updatedAt: NOW }] });
		const staticData: IDataObject = {};
		await poll({ event: 'orderStatusChanged' }, () => order('new'), staticData).run();
		vi.setSystemTime(new Date('2026-12-18T12:05:00Z'));

		const out = await poll(
			{ event: 'orderStatusChanged' },
			() => ok({ orders: [{ id: 'o1', status: 'paid', updatedAt: '2026-12-18T12:04:00Z' }] }),
			staticData,
		).run();

		expect(emitted(out).map((j) => j.status)).toEqual(['paid']);
	});

	it('looks back seven days by default and as many as the option says', async () => {
		const wallet = poll({ event: 'newWalletOperation' }, () => ok({ result: { operations: [] } }));
		const longer = poll(
			{ event: 'newWalletOperation', options: { lookbackDays: 30 } },
			() => ok({ result: { operations: [] } }),
		);

		await wallet.run();
		await longer.run();

		expect(wallet.calls[0].body).toEqual({
			dateTimeFrom: '2026-12-11T12:00:00.000Z',
			dateTimeTo: '2026-12-18T12:00:00.000Z',
		});
		expect((longer.calls[0].body as IDataObject).dateTimeFrom).toBe('2026-11-18T12:00:00.000Z');
	});

	it('tells the operations of the wallet apart by their fields, as Avito gives no ID', async () => {
		const op = (amount: number) => ({ updatedAt: '2026-12-17T10:00:00Z', operationType: 'pay', amountTotal: amount });
		const staticData: IDataObject = {};
		await poll({ event: 'newWalletOperation' }, () => ok({ result: { operations: [op(10)] } }), staticData).run();

		const out = await poll(
			{ event: 'newWalletOperation' },
			() => ok({ result: { operations: [op(10), op(20)] } }),
			staticData,
		).run();

		expect(emitted(out).map((j) => j.amountTotal)).toEqual([20]);
	});

	it('marks CPA requests with the source header', async () => {
		const { run, calls } = poll({ event: 'newCpaCall' }, () => ok({ calls: [] }));

		await run();

		expect(calls[0].headers).toMatchObject({ 'X-Source': 'n8n' });
		expect(calls[0].path).toBe('/cpa/v2/callsByTime');
	});

	it('reads the ID of a CPA chat from the action, then from the message', async () => {
		const chat = (chat: IDataObject) => ({ chat: { date: '2026-12-17T10:00:00Z', ...chat } });
		const staticData: IDataObject = {};
		await poll({ event: 'newCpaChat' }, () => ok({ chats: [] }), staticData).run();

		const out = await poll(
			{ event: 'newCpaChat' },
			() => ok({ chats: [chat({ actionId: 1 }), chat({ messageId: 'm' })] }),
			staticData,
		).run();

		expect(emitted(out)).toHaveLength(2);
	});

	it('asks for job applications from the date a week back', async () => {
		const { run, calls } = poll(
			{ event: 'newJobApplication' },
			() => ok({ applies: [] }),
		);

		await run();

		expect(calls[0].query).toEqual({ createdAtFrom: '2026-12-11' });
	});

	it('loads new job applications in batches of 100 and keeps the ones Avito did not return', async () => {
		const ids = (from: number, count: number) => ({
			applies: Array.from({ length: count }, (_, i) => ({ id: String(from + i), created_at: NOW })),
		});
		const staticData: IDataObject = {};
		await poll({ event: 'newJobApplication' }, () => ok({ applies: [] }), staticData).run();
		const respond: Responder = (call) => {
			if (call.path === '/job/v1/applications/get_by_ids') {
				const wanted = (call.body as { ids: string[] }).ids;
				return ok({ applies: wanted.filter((id) => id !== '150').map((id) => ({ id, name: `n${id}` })) });
			}
			return ok(call.query.cursor === undefined ? ids(1, 100) : ids(101, 50));
		};
		const made = poll({ event: 'newJobApplication' }, respond, staticData);

		const out = await made.run();

		const loads = callsTo(made.calls, '/job/v1/applications/get_by_ids');
		expect(loads.map((c) => (c.body as { ids: string[] }).ids.length)).toEqual([100, 50]);
		expect(emitted(out)).toHaveLength(150);
		expect(emitted(out).at(-1)).toEqual({ id: '150' });
	});

	it('asks for the account and the item of a booking', async () => {
		const { run, calls } = poll(
			{ event: 'newBooking', itemId: 777 },
			routes({
				'GET /core/v1/accounts/self': ok({ id: 5 }),
				'GET /realty/v1/accounts/5/items/777/bookings': ok({ bookings: [] }),
			}),
		);

		await run();

		expect(calls[1].query).toEqual({ date_start: '2026-12-18', date_end: '2027-12-18', with_unpaid: 'true' });
	});

	it('fails for a booking watch without an item ID', async () => {
		const { run } = poll(
			{ event: 'newBooking', itemId: 0 },
			routes({ 'GET /core/v1/accounts/self': ok({ id: 5 }) }),
		);

		await expect(run()).rejects.toThrow('Enter the ID of the item to watch');
	});

	it('emits a new booking, which Avito gives no date, on the poll after it appears', async () => {
		const respond = (...ids: number[]): Responder =>
			routes({
				'GET /core/v1/accounts/self': ok({ id: 5 }),
				'GET /realty/v1/accounts/5/items/777/bookings': ok({ bookings: ids.map((avito_booking_id) => ({ avito_booking_id })) }),
			});
		const staticData: IDataObject = {};
		await poll({ event: 'newBooking', itemId: 777 }, respond(1), staticData).run();

		const out = await poll({ event: 'newBooking', itemId: 777 }, respond(1, 2), staticData).run();

		expect(emitted(out)).toEqual([{ avito_booking_id: 2 }]);
	});
});

describe('poll of car service bookings', () => {
	const params = { event: 'newCarServiceBooking' };
	const INFO = 'GET /carservice/v1/bookings/%s/info';
	const infoRoute = (id: string, extra: IDataObject = {}) => ({
		[INFO.replace('%s', id)]: ok({ id, car: `car-${id}`, ...extra }),
	});
	const booking = (id: string) => ({ id, status: 'new' });

	it('asks for the first page with the page size and no cursor', async () => {
		const { run, calls } = poll(params, () => ok([]));

		await run();

		expect(calls[0].path).toBe('/carservice/v1/bookings');
		expect(calls[0].query).toEqual({ limit: '50' });
	});

	it('remembers the first poll and emits nothing', async () => {
		const { run, calls, staticData } = poll(params, () => ok([booking('b2'), booking('b1')]));

		const out = await run();

		expect(out).toBeNull();
		expect(calls).toHaveLength(1);
		expect((staticData.seen as Array<{ id: string }>).map((e) => e.id).sort()).toEqual(['b1', 'b2']);
	});

	it('reads only the top page on the first poll of a full list', async () => {
		const full = Array.from({ length: 50 }, (_, i) => booking(`b${i}`));
		const { run, calls } = poll(params, () => ok(full));

		await run();

		expect(calls).toHaveLength(1);
	});

	it('continues from the ID of the last element when a full page holds nothing known', async () => {
		const page = (from: number) => Array.from({ length: 50 }, (_, i) => booking(`n${from + i}`));
		const staticData: IDataObject = {};
		await poll(params, () => ok([booking('old')]), staticData).run();
		const pages: Responder = (call) => {
			if (call.path !== '/carservice/v1/bookings') return ok({ id: 'x' });
			return call.query.last === 'n49' ? ok([booking('old')]) : ok(page(0));
		};
		const { run, calls } = poll(params, pages, staticData);

		await run();

		const lists = calls.filter((c) => c.path === '/carservice/v1/bookings');
		expect(lists).toHaveLength(2);
		expect(lists[1].query).toEqual({ limit: '50', last: 'n49' });
	});

	it('loads every new booking from /info and merges it into the list entry', async () => {
		const staticData: IDataObject = {};
		await poll(params, () => ok([booking('b1')]), staticData).run();
		const { run, calls } = poll(
			params,
			routes({
				'GET /carservice/v1/bookings': ok([booking('b3'), booking('b2'), booking('b1')]),
				...infoRoute('b2', { car: 'Lada' }),
				...infoRoute('b3', { car: 'Kia', status: 'confirmed' }),
			}),
			staticData,
		);

		const out = await run();

		expect(calls.filter((c) => c.path.endsWith('/info')).map((c) => c.path).sort()).toEqual([
			'/carservice/v1/bookings/b2/info',
			'/carservice/v1/bookings/b3/info',
		]);
		expect(emitted(out)).toEqual(
			expect.arrayContaining([
				{ id: 'b2', status: 'new', car: 'Lada' },
				{ id: 'b3', status: 'confirmed', car: 'Kia' },
			]),
		);
		expect(emitted(out)).toHaveLength(2);
	});

	it('emits nothing and loads nothing when no booking is new', async () => {
		const staticData: IDataObject = {};
		await poll(params, () => ok([booking('b1')]), staticData).run();
		const { run, calls } = poll(params, () => ok([booking('b1')]), staticData);

		const out = await run();

		expect(out).toBeNull();
		expect(calls).toHaveLength(1);
	});

	it('shows the latest booking with its details in a manual run, without keeping state', async () => {
		const { run, staticData } = poll(
			params,
			routes({ 'GET /carservice/v1/bookings': ok([booking('b1')]), ...infoRoute('b1', { car: 'Lada' }) }),
			{},
			'manual',
		);

		const out = await run();

		expect(emitted(out)).toEqual([{ id: 'b1', status: 'new', car: 'Lada' }]);
		expect(staticData).toEqual({});
	});

	it('does not wait or repeat when /info is rate limited, and points to the poll interval', async () => {
		const staticData: IDataObject = {};
		await poll(params, () => ok([booking('b1')]), staticData).run();
		const { run, calls } = poll(
			params,
			(call) =>
				call.path.endsWith('/info')
					? { statusCode: 429, headers: { 'Retry-After': '2' }, body: {} }
					: ok([booking('b2'), booking('b1')]),
			staticData,
		);

		const error = await caught(run());

		expect(error.description).toContain(POLL_RATE_HINT);
		expect(calls.filter((c) => c.path.endsWith('/info'))).toHaveLength(1);
		expect(sleep).not.toHaveBeenCalled();
	});
});

describe('poll requests do not wait', () => {
	const tooMany: Responder = () => ({
		statusCode: 429,
		headers: { 'Retry-After': '2' },
		body: { message: 'Too many requests' },
	});

	it('fails at once on 429 and points to the poll interval', async () => {
		const { run, calls } = poll({ event: 'newReview' }, tooMany);

		const failure = await caught(run());

		expect(calls).toHaveLength(1);
		expect(sleep).not.toHaveBeenCalled();
		expect(failure.description).toContain(POLL_RATE_HINT);
	});

	it('repeats a read twice after a server error, then reports it', async () => {
		const { run, calls } = poll({ event: 'newReview' }, () => ({ statusCode: 504, body: '' }));

		await expect(run()).rejects.toThrow();

		expect(calls).toHaveLength(3);
	});

	it('does not wait on 429 when loading job application details either', async () => {
		const respond: Responder = (call: Call) =>
			call.path === '/job/v1/applications/get_by_ids' ? tooMany(call) : ok({ applies: [{ id: 'a1', created_at: NOW }] });
		const { run, calls } = poll({ event: 'newJobApplication' }, respond, {}, 'manual');

		await expect(run()).rejects.toThrow();

		expect(callsTo(calls, '/job/v1/applications/get_by_ids')).toHaveLength(1);
		expect(sleep).not.toHaveBeenCalled();
	});
});

/** A responder that fails the test: no request expected. */
function never(): Responder {
	return () => {
		throw new Error('no request expected');
	};
}
