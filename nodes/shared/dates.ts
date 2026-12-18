const NAIVE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

/** Offset of a time zone from UTC at an instant, in milliseconds. */
function zoneOffsetMs(instant: number, timeZone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
	}).formatToParts(new Date(instant));
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	const local = Date.UTC(
		get('year'),
		get('month') - 1,
		get('day'),
		get('hour'),
		get('minute'),
		get('second'),
	);
	return local - Math.floor(instant / 1000) * 1000;
}

/**
 * Milliseconds since the epoch for a date from a parameter. A date without an offset
 * ("2026-12-01T10:00:00" or "2026-12-01") is read in the workflow time zone, like n8n does;
 * numbers are unix seconds (or milliseconds when they are that large).
 */
export function toEpochMs(value: unknown, timeZone: string): number | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	if (value instanceof Date) return value.getTime();
	const text = String(value).trim();
	if (typeof value === 'number' || /^\d+$/.test(text)) {
		const n = Number(text);
		return n > 1e12 ? n : n * 1000;
	}
	const naive = NAIVE_DATE.exec(text);
	if (!naive) {
		const parsed = new Date(text).getTime();
		return Number.isNaN(parsed) ? undefined : parsed;
	}
	const [, y, mo, d, h = '0', mi = '0', s = '0'] = naive;
	const wallClock = Date.UTC(
		Number(y),
		Number(mo) - 1,
		Number(d),
		Number(h),
		Number(mi),
		Number(s),
	);
	// The offset depends on the instant, so correct the first guess once (matters near DST changes).
	const guess = wallClock - zoneOffsetMs(wallClock, timeZone);
	return wallClock - zoneOffsetMs(guess, timeZone);
}

/** ISO 8601 in UTC, as Avito expects for date-time fields. */
export function toIsoUtc(value: unknown, timeZone: string): string | undefined {
	const ms = toEpochMs(value, timeZone);
	return ms === undefined ? undefined : new Date(ms).toISOString();
}

/** "YYYY-MM-DD" of the date in the workflow time zone, for date-only fields. */
export function toDateOnly(value: unknown, timeZone: string): string | undefined {
	const text = typeof value === 'string' ? value.trim() : '';
	if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
	const ms = toEpochMs(value, timeZone);
	if (ms === undefined) return undefined;
	const local = new Date(ms + zoneOffsetMs(ms, timeZone));
	return local.toISOString().slice(0, 10);
}

/** Unix seconds, for fields Avito takes as a timestamp. */
export function toUnixSeconds(value: unknown, timeZone: string): number | undefined {
	const ms = toEpochMs(value, timeZone);
	return ms === undefined ? undefined : Math.floor(ms / 1000);
}
