/** What an Avito error answer says. */
export interface AvitoErrorInfo {
	message?: string;
	code?: number | string;
	details: string[];
}

type Obj = Record<string, unknown>;

export const isObj = (value: unknown): value is Obj =>
	!!value && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value);

const text = (value: unknown): string | undefined => {
	if (typeof value === 'string') return value.trim() || undefined;
	if (typeof value === 'number') return String(value);
	return undefined;
};

/** Parse JSON from a string or buffer body; other bodies are returned as they are. */
export function parseBody(body: unknown): unknown {
	if (Buffer.isBuffer(body) || body instanceof ArrayBuffer) {
		body = Buffer.from(body as Buffer).toString('utf8');
	}
	if (typeof body !== 'string') return body;
	const trimmed = body.trim();
	if (!trimmed) return undefined;
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return trimmed;
	}
}

/** Plain text of an HTML error page (gateways answer with one). */
function htmlText(body: string): string {
	const title = /<title>([^<]*)<\/title>/i.exec(body)?.[1];
	const plain = (title ?? body.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
	return plain.slice(0, 300);
}

function detailLine(item: unknown, key?: string): string | undefined {
	if (typeof item === 'string') return key && !/^\d+$/.test(key) ? `${key}: ${item}` : item;
	if (Array.isArray(item)) {
		const lines = item.map((i) => detailLine(i)).filter(Boolean);
		return lines.length ? `${key ? `${key}: ` : ''}${lines.join('; ')}` : undefined;
	}
	if (!isObj(item)) return undefined;
	const main =
		text(item.message) ??
		text(item.description) ??
		text(item.error_description) ??
		text(item.error) ??
		text(item.value);
	const field = text(item.field) ?? text(item.path) ?? text(item.name) ?? key;
	const code = text(item.code);
	const line = [field && !/^\d+$/.test(field) ? `${field}:` : undefined, main, code && main ? `(${code})` : undefined]
		.filter(Boolean)
		.join(' ');
	return main ? line : JSON.stringify(item).slice(0, 300);
}

/** Lines of an `errors` value: a list, or an object of field → message. */
function errorLines(errors: unknown): string[] {
	if (Array.isArray(errors)) return errors.map((e) => detailLine(e)).filter((l): l is string => !!l);
	if (isObj(errors)) {
		return Object.entries(errors)
			.map(([key, value]) => detailLine(value, key))
			.filter((l): l is string => !!l);
	}
	const single = text(errors);
	return single ? [single] : [];
}

/**
 * Avito answers errors in several shapes, depending on the API section:
 * `{ result: { status: false, message } }`, `{ error: { code, message } }`, `{ errors: [...] }`,
 * `{ message, code }`, OAuth's `{ error, error_description }`, and plain text or HTML from gateways.
 */
export function describeAvitoError(rawBody: unknown): AvitoErrorInfo {
	const parsed = parseBody(rawBody);
	if (typeof parsed === 'string') {
		const plain = /<\/?[a-z][\s\S]*>/i.test(parsed) ? htmlText(parsed) : parsed.slice(0, 500);
		return { message: plain || undefined, details: [] };
	}
	if (!isObj(parsed)) return { details: [] };
	const nested = isObj(parsed.error)
		? parsed.error
		: isObj(parsed.result) && parsed.result.status === false
			? parsed.result
			: undefined;
	const body: Obj = nested ?? parsed;
	const details = [
		...errorLines(body.details),
		...errorLines(body.errors),
		...(nested ? errorLines(parsed.errors) : []),
		...errorLines(body.messages),
		// Validation errors per field: { fieldErrors: { items: "campaign requires items" } }, { fields: {…} }.
		...errorLines(body.fieldErrors),
		...errorLines(body.fields),
	];
	const message =
		text(body.message) ??
		text(parsed.error_description) ??
		text(body.error) ??
		text(body.title) ??
		text(body.detail) ??
		details.shift();
	const extra = [...new Set(details)].filter((line) => line !== message);
	const code =
		typeof body.code === 'number' || typeof body.code === 'string'
			? body.code
			: typeof parsed.error === 'string'
				? parsed.error
				: undefined;
	return { message, code, details: extra };
}

/** Avito does not accept the access token: it expired or the key was replaced. */
export function isTokenError(statusCode: number, rawBody: unknown): boolean {
	if (statusCode !== 401 && statusCode !== 403) return false;
	const message = (describeAvitoError(rawBody).message ?? '').toLowerCase();
	return /invalid access token|token (is )?(expired|invalid)|unauthori[sz]ed|no token/.test(message);
}

export interface HintContext {
	statusCode: number;
	message?: string;
	/** OAuth scopes that open the method. */
	scopes?: string[];
	/** Tariff or subscription the method needs. */
	tariff?: string;
	/** Other access the method needs: a connected service or a kind of account. */
	access?: string;
}

/** What the method needs, in one sentence, for 403 answers. */
export function accessNeeds({ scopes, tariff, access }: Omit<HintContext, 'statusCode'>): string {
	const parts: string[] = [];
	if (tariff) parts.push(`the ${tariff}`);
	if (access) parts.push(access);
	if (scopes?.length) parts.push(`the scope ${scopes.join(' or ')} for apps that use authorization code`);
	return parts.length ? `This method needs ${parts.join('; ')}.` : '';
}

/** What the user should do about an error, in plain words. */
export function errorHint(context: HintContext): string | undefined {
	const { statusCode, message = '' } = context;
	const m = message.toLowerCase();
	if (/invalid access token|token (is )?(expired|invalid)/.test(m)) {
		return 'Avito did not accept the access token even after getting a new one. Check the Client ID and Client Secret in the credential: Avito → Integrations and API (avito.ru/professionals/api).';
	}
	if (/unauthorized_client|invalid_client|client.*not authorized/.test(m)) {
		return 'Avito does not accept this Client ID and Client Secret. Copy them again from Avito → Integrations and API (avito.ru/professionals/api).';
	}
	if (/invalid x-projectid/.test(m)) {
		return 'Avito Advertising methods work only with a key created in the Avito Advertising account (Account → API, by an administrator), not with the key of an Avito profile.';
	}
	// Avito answers 401 "authorization required" also when the account lacks the service.
	if (statusCode === 401 || statusCode === 403 || /forbidden|access denied|permission/.test(m)) {
		const needs = accessNeeds(context);
		return [
			'Avito refused access to this method for the account.',
			needs,
			'Methods of a company work only with the key of the main company account, not of an employee.',
		]
			.filter(Boolean)
			.join(' ');
	}
	if (statusCode === 402) {
		const needs = accessNeeds(context);
		return needs || 'Avito needs a paid tariff or subscription for this, or money in the Avito wallet.';
	}
	if (statusCode === 404)
		return 'Not found. Check the IDs in the request. Avito also answers 404 when the method does not apply to this kind of account.';
	if (statusCode === 400 || statusCode === 422)
		return 'Avito rejected the request: correct the field the message names and run again.';
	return undefined;
}
