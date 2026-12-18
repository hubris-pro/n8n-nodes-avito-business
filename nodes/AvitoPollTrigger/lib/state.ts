import type { IDataObject } from 'n8n-workflow';

/** How many recent IDs the trigger remembers to drop repeats. */
export const SEEN_MAX = 1000;

export interface SeenEntry {
	id: string;
	/** Creation time, ms. */
	t: number;
}

/** What the trigger keeps in the workflow static data between polls. */
export interface PollState {
	/** The event the state belongs to; a different event starts over. */
	event?: string;
	seen?: SeenEntry[];
	/** Items created at or before this moment (ms) are old even if their ID is forgotten. */
	floor?: number;
}

export interface Candidate {
	id: string;
	t: number;
	json: IDataObject;
}

/** Milliseconds of an Avito date: ISO text, unix seconds or unix milliseconds. */
export function toMs(value: unknown): number | undefined {
	if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
		return value < 1e12 ? value * 1000 : value;
	}
	if (typeof value === 'string' && value.trim() !== '') {
		const ms = Date.parse(value);
		return Number.isFinite(ms) ? ms : undefined;
	}
	return undefined;
}

/** Reset the state when the chosen event changed; return it ready to use. */
export function stateFor(staticData: IDataObject, event: string): PollState {
	const state = staticData as PollState;
	if (state.event !== event) {
		delete state.seen;
		delete state.floor;
		state.event = event;
	}
	return state;
}

/**
 * Pick the candidates that were not seen before and remember them. The first call only remembers
 * the position (nothing is new right after activation). IDs beyond SEEN_MAX are forgotten, and
 * the time floor moves past them, so a forgotten item is never reported again.
 */
export function pickNew(state: PollState, candidates: Candidate[]): Candidate[] {
	const seen = state.seen ?? [];
	const known = new Set(seen.map((entry) => entry.id));
	const first = state.floor === undefined;
	let fresh: Candidate[] = [];
	if (first) {
		// The IDs are what tells old from new. The floor only covers IDs forgotten later, so an
		// element that shows up late with an older date is still reported.
		state.floor = 0;
	} else {
		const floor = state.floor as number;
		const added = new Set<string>();
		fresh = candidates.filter((c) => {
			if (known.has(c.id) || added.has(c.id) || c.t < floor) return false;
			added.add(c.id);
			return true;
		});
	}
	for (const c of candidates) {
		if (!known.has(c.id)) {
			known.add(c.id);
			seen.push({ id: c.id, t: c.t });
		}
	}
	seen.sort((a, b) => b.t - a.t);
	const forgotten = seen.splice(SEEN_MAX);
	if (forgotten.length > 0) {
		const newestForgotten = Math.max(...forgotten.map((entry) => entry.t));
		state.floor = Math.max(state.floor as number, newestForgotten + 1);
	}
	state.seen = seen;
	return fresh.sort((a, b) => a.t - b.t);
}
