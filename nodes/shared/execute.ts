import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import type { AvitoRequest } from './api';
import { avitoBody, avitoRequest, selfAccountId } from './api';
import type { Catalog, CatalogField, CatalogOperation } from './catalog/types';
import { listOf, paginate } from './pagination';
import type { RequestParts } from './request';
import { buildRequest, fillSelfIds, getPath, parameterSource } from './request';

/** A hand-written operation; it may call `runOperation` for the generic part. */
export type OperationHandler = (
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
) => Promise<INodeExecutionData[]>;

const paired = (itemIndex: number, list: IDataObject[]): INodeExecutionData[] =>
	list.map((json) => ({ json, pairedItem: { item: itemIndex } }));

/** Turn a successful JSON answer into output items. */
export function answerItems(op: CatalogOperation, answer: unknown): IDataObject[] {
	if (op.list !== undefined) return listOf(answer, op);
	const value = op.unwrap ? getPath(answer, op.unwrap) : answer;
	if (Array.isArray(value)) {
		return value.map((v) =>
			v !== null && typeof v === 'object' ? (v as IDataObject) : { value: v },
		);
	}
	if (value === undefined || value === null || value === '') return [{ success: true }];
	if (typeof value !== 'object') return [{ result: value as string | number | boolean }];
	return [value as IDataObject];
}

/** The input binary data a binary field names, if the field names one. */
export async function inputFile(ctx: IExecuteFunctions, itemIndex: number, field: CatalogField) {
	const property = field.group
		? ((ctx.getNodeParameter(field.group, itemIndex, {}) as IDataObject)[field.name] as string)
		: (ctx.getNodeParameter(field.name, itemIndex, 'data') as string);
	if (!property) return undefined;
	const meta = ctx.helpers.assertBinaryData(itemIndex, property);
	const buffer = await ctx.helpers.getBinaryDataBuffer(itemIndex, property);
	return { buffer, mimeType: meta.mimeType, fileName: meta.fileName };
}

async function multipartBody(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	body: IDataObject | undefined,
): Promise<FormData> {
	const form = new FormData();
	for (const [key, value] of Object.entries(body ?? {})) {
		if (value === undefined || value === null) continue;
		form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
	}
	for (const field of op.fields.filter((f) => f.type === 'binary')) {
		const file = await inputFile(ctx, itemIndex, field);
		if (!file) {
			if (field.required) {
				throw new NodeOperationError(ctx.getNode(), `"${field.displayName}" is required.`, {
					itemIndex,
				});
			}
			continue;
		}
		form.append(
			field.key,
			new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }),
			file.fileName ?? 'file',
		);
	}
	return form;
}

/** The request of an operation with the account ID filled in. */
export async function resolveParts(
	ctx: IExecuteFunctions,
	itemIndex: number,
	parts: RequestParts,
): Promise<RequestParts> {
	if (!parts.selfIds.length) return parts;
	return fillSelfIds(parts, await selfAccountId(ctx, itemIndex));
}

/** The request fields that do not change between pages. */
export function requestBase(op: CatalogOperation, itemIndex: number): Omit<AvitoRequest, 'path'> {
	return {
		method: op.method,
		write: op.write,
		scopes: op.scopes,
		tariff: op.tariff,
		access: op.access,
		itemIndex,
	};
}

/** Run a catalog operation for one input item. */
export async function runOperation(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	partsOverride?: RequestParts,
): Promise<INodeExecutionData[]> {
	const parts = await resolveParts(
		ctx,
		itemIndex,
		partsOverride ?? buildRequest(op, parameterSource(ctx, itemIndex)),
	);
	const base = requestBase(op, itemIndex);
	const toRequest = (p: RequestParts): AvitoRequest => ({
		...base,
		path: p.path,
		query: p.query,
		headers: p.headers,
		body: p.body,
	});

	if (op.page) {
		const returnAll = ctx.getNodeParameter('returnAll', itemIndex, false) as boolean;
		const limit = returnAll ? 0 : (ctx.getNodeParameter('limit', itemIndex, 50) as number);
		const list = await paginate(
			op,
			parts,
			async (page) => await avitoBody(ctx, toRequest(page)),
			returnAll,
			limit,
		);
		return paired(itemIndex, list);
	}

	if (op.output?.kind === 'binary') {
		const response = await avitoRequest<Buffer>(ctx, { ...toRequest(parts), binary: true });
		return [await fileItem(ctx, itemIndex, op, Buffer.from(response.body), response.headers)];
	}

	const request = toRequest(parts);
	if (op.contentType === 'multipart') {
		request.body = await multipartBody(ctx, itemIndex, op, parts.body);
	}
	const answer = await avitoBody<unknown>(ctx, request);
	return paired(itemIndex, answerItems(op, answer));
}

/** File name from a Content-Disposition header, when Avito sends one. */
export function fileNameFromHeaders(headers: IDataObject | undefined): string | undefined {
	const raw = Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === 'content-disposition')?.[1];
	if (typeof raw !== 'string') return undefined;
	const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(raw)?.[1];
	if (star) {
		try {
			return decodeURIComponent(star.trim().replace(/^"|"$/g, ''));
		} catch {
			// fall through to the plain name
		}
	}
	return /filename="?([^";]+)"?/i.exec(raw)?.[1]?.trim() || undefined;
}

/** An output item with a file in the binary field the user chose. */
export async function fileItem(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	buffer: Buffer,
	headers?: IDataObject,
): Promise<INodeExecutionData> {
	const property = ctx.getNodeParameter('binaryPropertyName', itemIndex, 'data') as string;
	const headerType = String(
		Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '',
	)
		.split(';')[0]
		.trim();
	const mime =
		headerType && headerType !== 'application/octet-stream'
			? headerType
			: (op.output?.mime ?? 'application/octet-stream');
	const name = fileNameFromHeaders(headers) ?? op.output?.fileName ?? 'file';
	const binary = await ctx.helpers.prepareBinaryData(buffer, name, mime);
	return {
		json: { fileName: name, mimeType: mime, fileSize: buffer.length },
		binary: { [property]: binary },
		pairedItem: { item: itemIndex },
	};
}

/**
 * `execute` of the catalog node: one handler per operation, generic unless hand-written. Handlers
 * are found by the catalog's `custom` name, then by "resource.operation".
 */
export async function executeCatalog(
	ctx: IExecuteFunctions,
	catalog: Catalog,
	handlers: Record<string, OperationHandler> = {},
): Promise<INodeExecutionData[][]> {
	const items = ctx.getInputData();
	const resource = ctx.getNodeParameter('resource', 0) as string;
	const operation = ctx.getNodeParameter('operation', 0) as string;
	const op = catalog.operations.find((o) => o.resource === resource && o.value === operation);
	if (!op) {
		throw new NodeOperationError(ctx.getNode(), `Unsupported operation: ${resource}.${operation}`);
	}
	const handler =
		(op.custom ? handlers[op.custom] : undefined) ?? handlers[`${resource}.${operation}`];
	const returnData: INodeExecutionData[] = [];
	for (let i = 0; i < items.length; i++) {
		try {
			returnData.push(...(handler ? await handler(ctx, i, op) : await runOperation(ctx, i, op)));
		} catch (error) {
			if (ctx.continueOnFail()) {
				returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
				continue;
			}
			const known = error instanceof NodeApiError || error instanceof NodeOperationError;
			const wrapped = known
				? (error as NodeApiError | NodeOperationError)
				: new NodeOperationError(ctx.getNode(), error as Error, { itemIndex: i });
			if (wrapped.context.itemIndex === undefined) wrapped.context.itemIndex = i;
			throw wrapped;
		}
	}
	return [returnData];
}
