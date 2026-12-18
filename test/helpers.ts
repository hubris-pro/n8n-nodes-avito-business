import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestOptions,
	IPollFunctions,
	IWebhookFunctions,
} from 'n8n-workflow';
import { vi } from 'vitest';
import type { CatalogField, CatalogOperation } from '../nodes/shared/catalog/types';
import type { ParameterSource } from '../nodes/shared/request';

export interface Call {
	/** "credential": httpRequestWithAuthentication; "http": helpers.httpRequest (the node's own token). */
	via: 'credential' | 'http';
	credential?: string;
	method: string;
	url: string;
	/** Path without host and query, e.g. /core/v1/accounts/self. */
	path: string;
	/** Query parameters as the URL carries them; a repeated key gives a list. */
	query: Record<string, string | string[]>;
	/** Request body: objects as sent, JSON strings parsed. */
	body: unknown;
	headers: IDataObject;
	options: IHttpRequestOptions;
	/** Third argument of httpRequestWithAuthentication. */
	additional?: IDataObject;
}

export interface FakeResponse {
	statusCode?: number;
	headers?: IDataObject;
	body?: unknown;
}

export type Responder = (call: Call) => FakeResponse | Promise<FakeResponse>;

export interface FakeOptions {
	timezone?: string;
	mode?: string;
	webhookUrl?: string;
	staticData?: IDataObject;
	input?: IDataObject[];
	continueOnFail?: boolean;
	/** Credential values; merged over the defaults. */
	credentials?: IDataObject;
	/** Answers of requests the node sends itself with `helpers.httpRequest`; defaults to `respond`. */
	own?: Responder;
	/** Answer of POST /token; defaults to a fresh token. */
	token?: Responder;
	/** Webhook pieces: the request object (headers, optional `rawBody` Buffer) and the webhook name. */
	request?: IDataObject;
	webhookName?: string;
	bodyData?: IDataObject;
}

export interface FakeResponseObject {
	status: ReturnType<typeof vi.fn>;
	json: ReturnType<typeof vi.fn>;
}

export const TOKEN_PATH = '/token';

function parseBody(body: unknown): unknown {
	if (typeof body !== 'string') return body;
	try {
		return JSON.parse(body);
	} catch {
		return body;
	}
}

function queryOf(url: URL): Record<string, string | string[]> {
	const query: Record<string, string | string[]> = {};
	for (const key of new Set(url.searchParams.keys())) {
		const all = url.searchParams.getAll(key);
		query[key] = all.length > 1 ? all : all[0];
	}
	return query;
}

function toCall(
	via: Call['via'],
	request: IHttpRequestOptions,
	credential?: string,
	additional?: IDataObject,
): Call {
	const url = new URL(String(request.url));
	return {
		via,
		credential,
		method: String(request.method ?? 'GET'),
		url: String(request.url),
		path: url.pathname,
		query: queryOf(url),
		body: parseBody(request.body),
		headers: (request.headers ?? {}) as IDataObject,
		options: request,
		additional,
	};
}

const asResponse = (response: FakeResponse) => ({
	statusCode: response.statusCode ?? 200,
	headers: response.headers ?? {},
	body: response.body,
});

const defaultToken: Responder = () => ({
	statusCode: 200,
	body: { access_token: 'own-token', expires_in: 86400, token_type: 'Bearer' },
});

/**
 * Fake n8n context. Parameters come from a map; the Avito API is replaced by `respond`; only the
 * HTTP helpers are mocked. It serves execute, poll, hook and webhook functions alike.
 *
 * `calls` lists the API requests (both through the credential and the node's own token), in order;
 * requests to POST /token go to `tokenCalls`.
 */
export function fakeContext(params: IDataObject, respond: Responder, options: FakeOptions = {}) {
	const calls: Call[] = [];
	const tokenCalls: Call[] = [];
	const staticData: IDataObject = options.staticData ?? {};
	const res: FakeResponseObject = { status: vi.fn(), json: vi.fn() };
	res.status.mockReturnValue(res);
	res.json.mockReturnValue(res);
	const credentials: IDataObject = {
		clientId: 'cid',
		clientSecret: 'secret',
		accessToken: 'stored',
		...(options.credentials ?? {}),
	};
	const helpers = {
		httpRequestWithAuthentication: vi.fn(
			async (credential: string, request: IHttpRequestOptions, additional?: IDataObject) => {
				const call = toCall('credential', request, credential, additional);
				calls.push(call);
				return asResponse(await respond(call));
			},
		),
		httpRequest: vi.fn(async (request: IHttpRequestOptions) => {
			const call = toCall('http', request);
			if (call.path === TOKEN_PATH) {
				tokenCalls.push(call);
				return asResponse(await (options.token ?? defaultToken)(call));
			}
			calls.push(call);
			return asResponse(await (options.own ?? respond)(call));
		}),
		returnJsonArray: (items: IDataObject | IDataObject[]) =>
			(Array.isArray(items) ? items : [items]).map((json) => ({ json })),
		assertBinaryData: vi.fn((_i: number, name: string) => ({
			fileName: `${name}.jpg`,
			mimeType: 'image/jpeg',
		})),
		getBinaryDataBuffer: vi.fn(async () => Buffer.from('file-bytes')),
		prepareBinaryData: vi.fn(async (buffer: Buffer, fileName: string, mimeType: string) => ({
			data: buffer.toString('base64'),
			fileName,
			mimeType,
		})),
	};
	const ctx = {
		getNode: () => ({
			id: '1',
			name: 'Avito',
			type: 'avito',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		// Execute functions call (name, itemIndex, fallback); the others call (name, fallback).
		getNodeParameter: (name: string, indexOrFallback?: unknown, fallback?: unknown) => {
			const value = params[name];
			if (value !== undefined) return value;
			return typeof indexOrFallback === 'number' ? fallback : indexOrFallback;
		},
		getCredentials: async () => ({ ...credentials }),
		getInputData: () => (options.input ?? [{}]).map((json) => ({ json })),
		continueOnFail: () => options.continueOnFail ?? false,
		getTimezone: () => options.timezone ?? 'Europe/Moscow',
		getWorkflowStaticData: () => staticData,
		getMode: () => options.mode ?? 'trigger',
		getNodeWebhookUrl: () => options.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getWebhookName: () => options.webhookName ?? 'default',
		getWorkflow: () => ({ id: 'wf1' }),
		getRequestObject: () => options.request ?? { headers: {} },
		getResponseObject: () => res,
		getBodyData: () => options.bodyData ?? {},
		helpers,
	};
	return {
		ctx: ctx as unknown as IExecuteFunctions & IPollFunctions & IHookFunctions & IWebhookFunctions,
		calls,
		tokenCalls,
		helpers,
		staticData,
		res,
	};
}

/** Answers keyed by "METHOD /path"; unknown requests fail the test. */
export function routes(
	map: Record<string, FakeResponse | ((call: Call) => FakeResponse)>,
): Responder {
	return (call) => {
		const entry = map[`${call.method} ${call.path}`];
		if (entry === undefined) throw new Error(`Unexpected request ${call.method} ${call.path}`);
		return typeof entry === 'function' ? entry(call) : entry;
	};
}

export const ok = (body: unknown): FakeResponse => ({ statusCode: 200, body });

/** The answer Avito gives for an expired access token. */
export const EXPIRED: FakeResponse = {
	statusCode: 403,
	body: { result: { status: false, message: 'invalid access token' } },
};

/** Calls to a path, in order. */
export const callsTo = (calls: Call[], path: string) => calls.filter((c) => c.path === path);

export const field = (partial: Partial<CatalogField> & Pick<CatalogField, 'name' | 'type'>) =>
	({
		displayName: partial.name,
		in: 'query',
		key: partial.name,
		default: '',
		...partial,
	}) as CatalogField;

export const operation = (partial: Partial<CatalogOperation> = {}): CatalogOperation =>
	({
		resource: 'thing',
		value: 'get',
		name: 'Get',
		action: 'Get a thing',
		description: 'Get a thing',
		method: 'GET',
		path: '/v1/thing',
		write: false,
		fields: [],
		...partial,
	}) as CatalogOperation;

/** A parameter source over a map, for tests of the request builder. */
export function source(
	values: Record<string, unknown>,
	timeZone = 'UTC',
): ParameterSource {
	return {
		get: (name, fallback) => (name in values ? values[name] : fallback),
		timeZone,
		fail: (message) => {
			throw new Error(message);
		},
	};
}

export interface Caught {
	name: string;
	message: string;
	description?: string;
	context: IDataObject;
}

/** The error a promise rejects with; fails the test when it resolves. */
export async function caught(promise: Promise<unknown>): Promise<Caught> {
	try {
		await promise;
	} catch (error) {
		return error as Caught;
	}
	throw new Error('expected the promise to reject');
}
