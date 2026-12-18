/** Shape of nodes/shared/catalog/avito.json, written by scripts/gen/build-catalog.mjs. */

export type FieldType =
	| 'string'
	| 'number'
	| 'boolean'
	| 'options'
	| 'multiOptions'
	| 'dateTime'
	| 'stringList'
	| 'numberList'
	| 'json'
	| 'fixedCollection'
	| 'binary';

/** Where a field goes in the request. */
export type FieldLocation = 'path' | 'query' | 'header' | 'body';

/** How a date field is sent: "2026-12-18", RFC 3339, or Unix seconds. */
export type DateFormat = 'date' | 'dateTime' | 'unix';

export interface FieldOption {
	name: string;
	value: string | number;
	description?: string;
}

export interface CatalogField {
	/** Parameter name in the node; one name means one field type across the whole node. */
	name: string;
	displayName: string;
	type: FieldType;
	in: FieldLocation;
	/** Name of the path, query or header parameter; dotted path in the body ("filter.byUpdateTime.from"); key of an item for children. */
	key: string;
	required?: boolean;
	/** Collection the field lives in when it is optional ("additionalFields", "filters", …). */
	group?: string;
	description?: string;
	default: unknown;
	options?: FieldOption[];
	integer?: boolean;
	dateFormat?: DateFormat;
	jsonKind?: 'array' | 'object';
	example?: unknown;
	/** Fields of one item of a list of objects (type fixedCollection). */
	children?: CatalogField[];
	/** The item field is required by Avito. */
	itemRequired?: boolean;
	/** The account ID in the path: left empty, it is the account of the credential. */
	selfId?: boolean;
	/** A list query parameter Avito takes as one comma-separated value. */
	csv?: boolean;
}

export interface CatalogGroup {
	name: string;
	displayName: string;
}

export type PageKind = 'page' | 'offset' | 'cursor';

export interface CatalogPage {
	kind: PageKind;
	/** Where the paging parameters go. */
	in: 'query' | 'body';
	/** Key of the page size ("limit", "per_page", "perPage"). */
	sizeKey?: string;
	/** Key of the page number, offset or cursor ("page", "offset", "cursor"). */
	key: string;
	max?: number;
	min?: number;
	/** Number of the first page for kind "page": 0 or 1. */
	firstPage?: number;
	/** Answer path of the next cursor. */
	next?: string;
	/** Element key whose value in the last element is the next cursor. */
	nextFrom?: string;
	/** Answer path of "there is a next page". */
	hasNext?: string;
	/** Answer path of the total number of elements. */
	total?: string;
	/** Answer path of the number of pages. */
	pageCount?: string;
	/** Largest offset Avito accepts. */
	maxOffset?: number;
}

export interface CatalogOutput {
	kind: 'binary';
	mime: string;
	fileName: string;
}

export interface CatalogOperation {
	resource: string;
	value: string;
	name: string;
	action: string;
	description: string;
	method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	/** Path with {parameters}, e.g. "/core/v1/accounts/{user_id}/balance/". */
	path: string;
	/** Changes data: never repeated after a server error. */
	write: boolean;
	/** OAuth scopes that open the method (authorization code flow). */
	scopes?: string[];
	/** Tariff or subscription the method needs, e.g. "Maximum tariff". */
	tariff?: string;
	/** Where else access comes from: a connected service or a kind of account. */
	access?: string;
	/** The call spends money from the Avito wallet or the promotion budget. */
	charges?: boolean;
	/** Why the method is deprecated and what replaces it. */
	deprecated?: string;
	beta?: boolean;
	/** Requests per minute Avito allows for the method. */
	rateLimit?: number;
	contentType?: 'json' | 'multipart';
	groups?: CatalogGroup[];
	fields: CatalogField[];
	page?: CatalogPage;
	/** Answer path of the list that becomes the output items ("" for an answer that is a list). */
	list?: string;
	/** Wrap scalar list elements as `{ [listKey]: value }`. */
	listKey?: string;
	/** Output this answer field instead of the whole answer. */
	unwrap?: string;
	output?: CatalogOutput;
	/** Hand-written handler in the node replaces the generic one. */
	custom?: string;
	/** Objects Avito requires in the body even when empty: sent as `{}` when nothing fills them. */
	objects?: string[];
}

export interface CatalogResource {
	value: string;
	name: string;
	/** What the whole resource needs, shown in the resource list. */
	note?: string;
}

export interface Catalog {
	node: string;
	source: string;
	resources: CatalogResource[];
	operations: CatalogOperation[];
}
