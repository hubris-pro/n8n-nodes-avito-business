// Hand-made decisions the OpenAPI documents cannot give: which API sections go into the node,
// which resource an operation belongs to, what a method needs from the account, and fixes of the
// automatic detection. Keys that name nothing in the documents fail the build.

/**
 * Every section of the Avito API catalog must be listed: a new section fails the build until it is
 * decided. `include: false` needs a reason. `tariff` / `access` describe what every method of the
 * section needs from the Avito account (shown in the operation list, the form and 403 errors).
 */
export const SECTIONS = {
	item: { include: true },
	user: { include: true },
	autoload: { include: true, tariff: 'Avito tariff that includes autoload (Extended subscription or higher)' },
	// Without the subscription Avito still lists chats, takes image uploads and webhook subscriptions,
	// but answers 402 for the messages of most chats (live checks, December 2026).
	messenger: {
		include: true,
		tariff: 'Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services)',
	},
	ratings: { include: true },
	'order-management': {
		include: true,
		access: 'orders with Avito Delivery or pickup enabled for the account',
	},
	'stock-management': {
		include: true,
		access: 'stock management enabled for the account (sellers with Avito Delivery)',
	},
	promotion: { include: true },
	cpxpromo: { include: true, access: 'pay-per-target-action (CPA) promotion in the category of the listing' },
	trxpromo: { include: true, access: 'commission promotion (TrxPromo) available for the listing' },
	autostrategy: { include: true },
	auction: { include: true, access: 'the CPA auction in the category of the listing' },
	cpa: { include: true, access: 'pay-per-target-action (CPA) enabled for the account' },
	calltracking: { include: true, access: 'Avito call tracking enabled for the account' },
	'tariff-composition': { include: true },
	carservice: { include: true, access: 'online booking for car services enabled for the account' },
	safedeal: { include: true, access: 'Safe Deal for business services enabled for the account' },
	'accounts-hierarchy': { include: true, access: 'a company account with employees (account hierarchy)' },
	'sbc-gateway': { include: true, access: 'discount mailings in the messenger (beta) enabled for the account' },
	job: { include: true, tariff: 'Maximum subscription in Avito Jobs' },
	str: { include: true, access: 'short-term rent listings on the account' },
	'realty-reports': { include: true, access: 'real estate listings on the account' },
	'digital-goods': { include: true, access: 'digital goods selling enabled for the account' },
	ads: {
		include: true,
		access: 'an Avito Advertising account and a key created on its API tab (not the key of the Avito profile)',
	},
	auth: { include: false, reason: 'token methods are used by the credential itself' },
	autoteka: {
		include: false,
		reason: 'a separate service on its own host (pro.autoteka.ru) with its own keys and paid reports',
	},
	'delivery-sandbox': {
		include: false,
		reason: 'API for delivery companies; part of its methods are called by Avito on their side',
	},
	'avito-promo': { include: false, reason: 'API for advertising agencies with an agency contract' },
	rkf: {
		include: false,
		reason: 'API of the Russian Kynological Federation that verifies dog breeders; sellers cannot use it',
	},
};

/** Resources of the node. First matching rule wins: `paths` (regular expressions), then `section`. */
export const RESOURCES = [
	{ value: 'account', name: 'Account', section: 'user' },
	{ value: 'itemStatistics', name: 'Item Statistics', paths: [/^\/stats\//, /\/calls\/stats\/$/] },
	{ value: 'vas', name: 'Paid Service (VAS)', paths: [/\/vas(_packages)?\/?$/, /\/vas\/prices$/] },
	{ value: 'item', name: 'Item', section: 'item' },
	{
		value: 'autoloadReport',
		name: 'Autoload Report',
		paths: [/^\/autoload\/v\d\/reports/, /^\/autoload\/v4\/uploads/],
	},
	{ value: 'autoload', name: 'Autoload', section: 'autoload' },
	{
		value: 'messengerWebhook',
		name: 'Messenger Webhook',
		paths: [/^\/messenger\/v\d\/(subscriptions|webhook)/],
	},
	{
		value: 'message',
		name: 'Message',
		paths: [/\/messages(\/|$)/, /\/uploadImages$/, /\/getVoiceFiles$/],
	},
	{ value: 'chat', name: 'Chat', section: 'messenger' },
	{ value: 'rating', name: 'Rating', paths: [/^\/ratings\/v1\/info$/] },
	{ value: 'review', name: 'Review', section: 'ratings' },
	{ value: 'orderLabel', name: 'Order Label', paths: [/^\/order-management\/1\/orders\/labels/] },
	{ value: 'order', name: 'Order', section: 'order-management' },
	{ value: 'stock', name: 'Stock', section: 'stock-management' },
	{ value: 'promotion', name: 'Promotion', section: 'promotion' },
	{ value: 'targetActionPrice', name: 'Target Action Price', section: 'cpxpromo' },
	{ value: 'trxPromotion', name: 'Commission Promotion', section: 'trxpromo' },
	{ value: 'autostrategy', name: 'Autostrategy', section: 'autostrategy' },
	{ value: 'cpaAuction', name: 'CPA Auction', section: 'auction' },
	{ value: 'cpa', name: 'CPA Target Action', section: 'cpa' },
	{ value: 'callTracking', name: 'Call Tracking', section: 'calltracking' },
	{ value: 'tariff', name: 'Tariff', section: 'tariff-composition' },
	{ value: 'accountHierarchy', name: 'Account Hierarchy', section: 'accounts-hierarchy' },
	{ value: 'specialOffer', name: 'Discount Mailing', section: 'sbc-gateway' },
	{ value: 'jobWebhook', name: 'Job Application Webhook', paths: [/^\/job\/v1\/applications\/webhooks?$/] },
	{ value: 'jobApplication', name: 'Job Application', paths: [/^\/job\/v\d\/applications\//] },
	{ value: 'jobResume', name: 'Job Resume', paths: [/^\/job\/v\d\/resumes/] },
	{ value: 'jobDictionary', name: 'Job Dictionary', paths: [/^\/job\/v\d\/vacancy\/dict/] },
	{ value: 'jobVacancy', name: 'Job Vacancy', section: 'job' },
	{ value: 'shortTermRent', name: 'Short-Term Rent', section: 'str' },
	{ value: 'realtyAnalytics', name: 'Real Estate Analytics', section: 'realty-reports' },
	{ value: 'digitalGoodsOrder', name: 'Digital Goods Order', section: 'digital-goods' },
	{ value: 'carServiceBooking', name: 'Car Service Booking', section: 'carservice' },
	{ value: 'safeDeal', name: 'Safe Deal Order', section: 'safedeal' },
	{
		value: 'adsCampaign',
		name: 'Advertising Campaign',
		paths: [/^\/ads\/v1\/account\/\{accountID\}\/(campaigns|creatives|groups?)/],
	},
	{ value: 'adsAccount', name: 'Advertising Account', section: 'ads' },
];

/** Words written in a fixed way in display names. */
export const WORDS = {
	id: 'ID',
	ids: 'IDs',
	url: 'URL',
	urls: 'URLs',
	uri: 'URI',
	vas: 'VAS',
	cpa: 'CPA',
	cpx: 'CPX',
	trx: 'TRX',
	bbip: 'BBIP',
	uuid: 'UUID',
	api: 'API',
	utc: 'UTC',
	inn: 'INN',
	vin: 'VIN',
	pdf: 'PDF',
	sku: 'SKU',
	avito: 'Avito',
	http: 'HTTP',
	ah: 'AH',
	u2i: 'U2I',
	u2u: 'U2U',
	a2u: 'A2U',
};

/**
 * Header parameters: `false` drops one (the credential, the gateway or an outdated header handles
 * it), an object turns it into a field. Unknown headers fail the build.
 */
export const HEADERS = {
	authorization: false,
	'content-type': false,
	'x-oauth-scopes': false,
	'x-oauth-flow': false,
	'x-authenticated-userid': false,
	'if-modified-since': false,
	'if-none-match': false,
	// Replaced by X-Employee-Of.
	'x-is-employee': false,
	'x-employee-of': {
		name: 'employeeOf',
		displayName: 'Employee Of (Company ID)',
		description: 'ID of the company an employee works for. Set it when the credential belongs to an employee of the company.',
	},
	'x-ah-employee-id': {
		name: 'employeeId',
		displayName: 'Employee ID',
		description: 'ID of the employee of the company the request is made for.',
	},
	'x-source': {
		name: 'requestSource',
		displayName: 'Request Source',
		description: 'Name of the client that sends the request; Avito requires it for CPA methods.',
		default: 'n8n',
	},
};

/**
 * Fixes and decisions per method, keyed by "METHOD /path". Fields:
 * - exclude: reason the method is left out;
 * - resource, name, value, action: naming;
 * - write: true/false when the summary misleads the read/write detection;
 * - tariff, access, charges: what the method needs, whether it spends money;
 * - deprecated: why, and what replaces it (required for every method Avito marks as deprecated);
 * - page: paging (false turns the detection off), list / unwrap: what becomes the output items;
 * - output: a file answer; custom: a hand-written handler;
 * - fields: per field key, changes of the generated field (e.g. { csv: true }).
 */
/** Avito lists the campaign types only in the description. */
const CAMPAIGN_TYPE = {
	type: 'options',
	options: [
		{ name: 'Autopilot (AP)', value: 'AP', description: 'Promotes every car on sale' },
		{ name: 'Autostrategy (AS)', value: 'AS', description: 'Promotes a set number of cars on sale' },
	],
	// AP needs no items and no dates, so the default gives a working request.
	default: 'AP',
};

const AUTOLOAD_REPORTS_SUNSET =
	'Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4).';

export const OPERATIONS = {
	// ----- what Avito checks beyond its documents (found by live checks)
	'GET /autoload/v1/user-docs/tree': { tariff: false },
	'GET /autoload/v1/user-docs/node/{node_slug}/fields': { tariff: false },
	'POST /cpa/v1/phonesInfoFromChats': { fields: { dateTimeFrom: { type: 'dateTime', dateFormat: 'dateTime' } } },
	'POST /order-management/1/order/checkConfirmationCode': {
		fields: { confirmCode: { required: true }, parcelID: { required: true } },
	},
	'POST /promotion/v1/items/services/orders/status': { fields: { orderId: { required: true } } },
	'GET /job/v2/vacancies': { pagePatch: { min: 10 } },
	'POST /autostrategy/v1/budget': { fields: { campaignType: CAMPAIGN_TYPE } },
	'POST /autostrategy/v1/campaign/create': { fields: { campaignType: CAMPAIGN_TYPE } },
	// ----- new sections (December 2026)
	'GET /job/v1/resume/professions': { name: 'List Professions', value: 'listProfessions', tariff: false },
	'GET /job/v1/geography': { name: 'Get Geography Directory', value: 'getGeographyDirectory', tariff: false },
	'GET /job/v2/vacancy/dict/{field}/dependencies': { name: 'Get Values by Profession', value: 'getValuesByProfession' },
	'GET /carservice/v1/bookings': {
		name: 'List Bookings',
		value: 'listBookings',
		// Newest first; "last" is the ID of the last booking of the previous page.
		page: { kind: 'cursor', in: 'query', key: 'last', sizeKey: 'limit', nextFrom: 'id', list: '' },
	},
	'GET /carservice/v1/bookings/{bookingId}/info': { name: 'Get Booking', value: 'getBooking' },
	'POST /carservice/v1/bookings/{bookingId}': { name: 'Update Booking', value: 'updateBooking', action: 'Update the status and data of a booking request' },
	'GET /carservice/v1/bookings/sub/cert': { name: 'Get Webhook Public Key', value: 'getWebhookPublicKey' },
	'POST /carservice/v1/bookings/sub/subscribe': { name: 'Subscribe to Bookings (Webhook)', value: 'subscribe' },
	'POST /carservice/v1/bookings/sub/unsubscribe': { name: 'Unsubscribe From Bookings (Webhook)', value: 'unsubscribe' },
	'POST /carservice/v1/settings': { name: 'Update Settings', value: 'updateSettings', action: 'Turn online booking and the robot call on or off' },
	'POST /safedeal/1/webhook': { name: 'Subscribe to Status Changes (Webhook)', value: 'subscribe' },
	'POST /safedeal/1/webhook/unsubscribe': { name: 'Unsubscribe From Status Changes (Webhook)', value: 'unsubscribe' },
	'GET /ads/v1/account/{accountID}/entity-tree': { name: 'Get Entity Tree', value: 'getEntityTree', action: 'Get the tree of campaigns, ad groups and creatives' },
	'GET /ads/v1/account/{accountID}/pixel/counters': { name: 'List Counters', value: 'listCounters' },
	'GET /ads/v1/account/{accountID}/pixel/counters/{counterID}/goals': { name: 'List Counter Goals', value: 'listCounterGoals' },
	// ----- naming of long or unclear summaries
	'GET /core/v1/accounts/self': { name: 'Get Account', value: 'getAccount', action: 'Get the account of the credential' },
	'GET /core/v1/accounts/{user_id}/balance/': { name: 'Get Wallet Balance', value: 'getWalletBalance' },
	'POST /core/v1/accounts/operations_history/': { name: 'Get Operations History', value: 'getOperationsHistory' },
	'POST /stats/v1/accounts/{user_id}/items': { name: 'Get Item Statistics', value: 'getItemStatistics' },
	'POST /stats/v2/accounts/{user_id}/items': { name: 'Get Profile Statistics', value: 'getProfileStatistics' },
	'POST /stats/v2/accounts/{user_id}/spendings': {
		name: 'Get Spending Statistics',
		value: 'getSpendingStatistics',
		// Avito lists the spending types only in the description.
		fields: {
			spendingTypes: {
				type: 'multiOptions',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Commission', value: 'commission' },
					{ name: 'Placement', value: 'presence' },
					{ name: 'Promotion', value: 'promotion' },
					{ name: 'Other', value: 'rest' },
				],
			},
		},
	},
	'POST /core/v1/accounts/{user_id}/calls/stats/': { name: 'Get Call Statistics', value: 'getCallStatistics' },
	'POST /core/v1/accounts/{userId}/vas/prices': { name: 'Get Prices', value: 'getPrices', action: 'Get prices of promotion services and available badges' },
	'PUT /core/v1/accounts/{user_id}/items/{item_id}/vas': {
		name: 'Apply Service',
		value: 'applyService',
		charges: true,
		deprecated: 'Avito no longer supports it; use Apply Services (v2).',
	},
	'PUT /core/v2/accounts/{user_id}/items/{item_id}/vas_packages': {
		name: 'Apply Service Package',
		value: 'applyServicePackage',
		charges: true,
		deprecated: 'Avito no longer supports it; use Apply Services (v2).',
	},
	'PUT /core/v2/items/{itemId}/vas/': { name: 'Apply Services (v2)', value: 'applyServicesV2', charges: true },
	'GET /core/v1/items': { name: 'List Items', value: 'listItems' },
	'GET /core/v1/accounts/{user_id}/items/{item_id}/': { name: 'Get Item', value: 'getItem' },
	'POST /core/v1/items/{item_id}/update_price': { name: 'Update Price', value: 'updatePrice' },
	'POST /autoload/v2/profile': { name: 'Create or Update Profile (v2)', value: 'createOrUpdateProfileV2' },
	'GET /autoload/v2/profile': { name: 'Get Profile (v2)', value: 'getProfileV2' },
	'GET /order-management/1/orders/labels/{taskID}/download': { name: 'Download Labels', value: 'downloadLabels', action: 'Download the PDF file with labels' },
	'POST /order-management/1/orders/labels': { name: 'Create Labels', value: 'createLabels', action: 'Start generating labels for up to 100 orders' },
	'POST /order-management/1/orders/labels/extended': { name: 'Create Labels (Up to 1000)', value: 'createLabelsExtended', action: 'Start generating labels for up to 1000 orders' },
	'GET /ratings/v1/reviews': { name: 'List Reviews', value: 'listReviews', action: 'List active reviews about the account' },
	'POST /ratings/v1/answers': { name: 'Reply', value: 'reply', action: 'Reply to a review' },
	'DELETE /ratings/v1/answers/{answer_id}': { name: 'Delete Reply', value: 'deleteReply', action: 'Delete the reply to a review' },
	'GET /ratings/v1/info': { name: 'Get Rating', value: 'getRating' },
	'PUT /promotion/v1/items/services/bbip/orders/create': { name: 'BBIP: Apply Promotion', value: 'bbipApplyPromotion', charges: true },
	'POST /promotion/v1/items/services/bbip/suggests/get': { name: 'BBIP: Get Budget Options', value: 'bbipGetBudgetOptions', write: false },
	'POST /promotion/v1/items/services/bbip/forecasts/get': { name: 'BBIP: Get Forecast', value: 'bbipGetForecast', write: false },
	'POST /cpxpromo/1/getPromotionsByItemIds': { name: 'Get Prices for Items', value: 'getPricesForItems', action: 'Get current target action prices and budgets of items' },
	'GET /cpxpromo/1/getBids/{itemId}': { name: 'Get Bids for Item', value: 'getBidsForItem', action: 'Get current and available target action prices of an item' },
	'POST /cpxpromo/1/setAuto': { name: 'Set Automatic Price', value: 'setAutomaticPrice', charges: true },
	'POST /cpxpromo/1/setManual': { name: 'Set Manual Price', value: 'setManualPrice', charges: true },
	'POST /cpxpromo/1/remove': { name: 'Stop Promotion', value: 'stopPromotion' },
	'GET /trx-promo/1/commissions': {
		exclude:
			'Avito takes the item IDs only as the JSON body of a GET request, and n8n never sends a body with GET (checked: query and POST are refused)',
	},
	'POST /trx-promo/1/apply': { charges: true },
	'POST /autostrategy/v1/campaign/create': { charges: true },
	'POST /autostrategy/v1/campaign/edit': { charges: true },
	'POST /autostrategy/v1/campaign/info': { name: 'Get Campaign', value: 'getCampaign' },
	'POST /auction/1/bids': { name: 'Save Bids', value: 'saveBids', charges: true },
	'GET /auction/1/bids': { name: 'Get Bids', value: 'getBids' },
	'POST /cpa/v1/createComplaint': { name: 'Create Call Complaint', value: 'createCallComplaint' },
	'POST /cpa/v1/createComplaintByActionId': { name: 'Create Complaint by Action ID', value: 'createComplaintByActionId' },
	'GET /api/1/partner/tariff/info': {
		name: 'Get Real Estate Tariff',
		value: 'getRealEstateTariff',
		access: 'a real estate tariff',
	},
	'GET /tariff/info/1': {
		name: 'Get Transport Tariff',
		value: 'getTransportTariff',
		access: 'a tariff of the Transport category (other accounts get 404)',
	},
	'POST /linkItemsV1': { name: 'Link Items to Employee', value: 'linkItemsToEmployee', action: 'Attach items to an employee or move them between employees' },
	'GET /getAhInfoV1': { name: 'Get Hierarchy Info', value: 'getHierarchyInfo' },
	'GET /checkAhUserV2': { name: 'Check User Status (v2)', value: 'checkUserStatusV2' },
	'GET /getEmployeesV1': { name: 'List Employees', value: 'listEmployees' },
	'GET /listCompanyPhonesV1': { name: 'List Company Phones', value: 'listCompanyPhones' },
	'POST /special-offers/v1/multiConfirm': { name: 'Send and Pay for Mailing', value: 'sendAndPay', charges: true },
	'POST /job/v1/vacancies': { name: 'Publish Vacancy (v1)', value: 'publishVacancyV1', charges: true },
	'POST /job/v2/vacancies': { name: 'Publish Vacancy (v2)', value: 'publishVacancyV2', charges: true },
	'POST /job/v1/vacancies/{vacancy_id}/prolongate': { charges: true },
	'GET /job/v1/resumes/{resume_id}/contacts/': { name: 'Get Contacts', value: 'getContacts', charges: true, action: 'Get the contacts of an applicant (spends a contact view)' },
	'GET /job/v2/resumes/{resume_id}': { name: 'Get Resume', value: 'getResume' },
	'GET /job/v1/applications/get_ids': { name: 'List Application IDs', value: 'listApplicationIds' },
	'POST /job/v1/applications/get_by_ids': { name: 'Get Applications', value: 'getApplications' },
	'GET /job/v1/applications/get_states': { name: 'List Statuses', value: 'listStatuses' },
	'GET /realty/v1/accounts/{user_id}/items/{item_id}/bookings': { name: 'List Bookings', value: 'listBookings' },
	'POST /realty/v1/report/create/{itemId}': { name: 'Get Report', value: 'getReport' },
	'GET /realty/v1/marketPriceCorrespondence/{itemId}/{price}': {
		name: 'Check Price Against Market',
		value: 'checkPriceAgainstMarket',
		// Avito answers "Недоступно в текущем тарифе" without it.
		tariff: 'real estate tariff with market price analytics',
	},
	'POST /ads/v1/account/{accountID}': { exclude: 'creates an account in the Avito Advertising sandbox only' },
	'POST /ads/v1/account/{accountID}/bonus-transfer': { name: 'Transfer Bonuses', value: 'transferBonuses', charges: true, action: 'Transfer bonuses between the parent account and a child account' },
	'POST /ads/v1/account/{accountID}/funds-transfer': { name: 'Transfer Funds', value: 'transferFunds', charges: true, action: 'Transfer money between the parent account and a child account' },
	'POST /ads/v1/account/{accountID}/create-nonpayer-child-account': { name: 'Create Child Account', value: 'createChildAccount' },
	'POST /ads/v1/account/{accountID}/group/{groupID}/change-budget': { charges: true },
	'POST /ads/v1/account/{accountID}/group/{groupID}/change-price': { charges: true },
	// ----- deprecated methods
	'GET /autoload/v1/profile': {
		deprecated: 'use Get Profile (v2): it returns feeds_data instead of upload_url.',
		name: 'Get Profile (v1)',
		value: 'getProfileV1',
	},
	'POST /autoload/v1/profile': {
		deprecated: 'use Create or Update Profile (v2): it takes feeds_data instead of upload_url.',
		name: 'Create or Update Profile (v1)',
		value: 'createOrUpdateProfileV1',
	},
	'GET /autoload/v2/reports': { deprecated: AUTOLOAD_REPORTS_SUNSET },
	'GET /autoload/v2/reports/items': { deprecated: AUTOLOAD_REPORTS_SUNSET },
	'GET /autoload/v2/reports/last_completed_report': {
		deprecated: AUTOLOAD_REPORTS_SUNSET,
		name: 'Get Last Completed Report (v2)',
		value: 'getLastCompletedReportV2',
	},
	'GET /autoload/v2/reports/{report_id}': {
		deprecated: AUTOLOAD_REPORTS_SUNSET,
		name: 'Get Report (v2)',
		value: 'getReportV2',
	},
	'GET /autoload/v2/reports/{report_id}/items': { deprecated: AUTOLOAD_REPORTS_SUNSET },
	'GET /autoload/v2/reports/{report_id}/items/fees': { deprecated: AUTOLOAD_REPORTS_SUNSET },
	'GET /autoload/v3/reports/last_completed_report': {
		deprecated: AUTOLOAD_REPORTS_SUNSET,
		name: 'Get Last Completed Report (v3)',
		value: 'getLastCompletedReportV3',
	},
	'GET /autoload/v3/reports/{report_id}': {
		deprecated: AUTOLOAD_REPORTS_SUNSET,
		name: 'Get Report (v3)',
		value: 'getReportV3',
	},
	'GET /checkAhUserV1': {
		deprecated: 'use Check User Status (v2) or Get Hierarchy Info.',
		name: 'Check User Status (v1)',
		value: 'checkUserStatusV1',
	},
	'GET /cpa/v1/call/{call_id}': {
		deprecated: 'use Call Tracking → Get Call Record.',
	},
	'POST /cpa/v1/chatsByTime': {
		deprecated: 'use Get Chats by Time (v2).',
		name: 'Get Chats by Time (v1)',
		value: 'getChatsByTimeV1',
	},
	'POST /cpa/v2/balanceInfo': {
		deprecated: 'use Get Balance (v3).',
		name: 'Get Balance (v2)',
		value: 'getBalanceV2',
	},
	'POST /cpa/v2/callById': {
		deprecated: 'use Call Tracking → Get Call.',
	},
	'POST /promotion/v1/items/services/get': {
		deprecated: 'use List Promotion Services (v2).',
		name: 'List Promotion Services (v1)',
		value: 'listPromotionServicesV1',
	},
};
