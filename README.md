# n8n-nodes-avito-business

[Русская версия](README.ru.md)

n8n community node for the [Avito Business API](https://www.avito.ru/developers/api-catalog). It covers the API an Avito business account can use: items and their statistics, prices, the account and its wallet, autoload, messenger, reviews and rating, orders, labels and stocks, promotion services, target action prices, autostrategies, CPA and call tracking, tariffs, the account hierarchy, discount mailings, Avito Jobs (vacancies, applications, resumes), short-term rent, real estate analytics, digital goods, online booking for car services, Safe Deal and Avito Advertising — <!-- generated:count -->
209 operations in 36 resources
<!-- /generated:count -->.

A webhook trigger starts workflows on new chat messages, job applications, digital goods orders, car service bookings and Safe Deal orders; a polling trigger watches reviews, orders, autoload uploads, calls, target actions, bookings and wallet operations that Avito does not push.

The Avito node works on its own in a workflow and as a tool of the n8n AI Agent.

- [Installation](#installation)
- [Credentials](#credentials)
- [Node](#node)
- [Triggers](#triggers)
- [Tariffs and access](#tariffs-and-access)
- [Operations that spend money](#operations-that-spend-money)
- [Deprecated operations](#deprecated-operations)
- [Limits, retries and errors](#limits-retries-and-errors)
- [Examples](#examples)
- [Compatibility](#compatibility)

## Installation

In n8n open **Settings → Community Nodes → Install**, enter `n8n-nodes-avito-business` and confirm. See the [n8n guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

The node and the triggers use one credential, **Avito OAuth2 API**, with the Client ID and the Client Secret of the account:

1. Sign in to Avito with the main account of the business (not an employee: Avito refuses many methods to employee keys).
2. Open **Integrations and API** ([avito.ru/professionals/api](https://www.avito.ru/professionals/api), «Интеграции и API») and copy the **Client ID** and the **Client Secret**.
3. In n8n create an **Avito OAuth2 API** credential, paste both and save: n8n gets an access token and tests it by reading the account (`GET /core/v1/accounts/self`).

Avito shows the keys only to an account with a tariff. Any plan will do, also the pay-per-view plan without a subscription. The messenger needs the Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services): without it Avito still lists chats and takes webhook subscriptions, but answers 402 for the messages of most chats.

The credential is n8n's built-in OAuth2 with the client credentials grant: n8n gets the access token, keeps it with the credential and renews it when Avito refuses an expired one. An Avito token lives 24 hours.

**Updating from 0.1.x:** the old **Avito API** credential is gone. Create an **Avito OAuth2 API** credential with the same Client ID and Client Secret and select it in the Avito nodes.

Most operations take a **User ID** (the Avito account). Leave it empty or 0 to use the account of the credential.

Apps that act for other Avito accounts use the authorization code flow and OAuth scopes; the description of every operation names its scope:

<!-- generated:scopes -->
| Scope | Resources |
| --- | --- |
| `ah:access` | Account Hierarchy |
| `carservice:booking` | Car Service Booking |
| `cpa-auction:bids` | CPA Auction |
| `cpxpromo:edit` | Target Action Price |
| `cpxpromo:read` | Target Action Price |
| `items:apply_bbip` | Promotion |
| `items:apply_vas` | Paid Service (VAS) |
| `items:info` | Item, Item Statistics, Paid Service (VAS), Promotion |
| `job:applications` | Job Application, Job Application Webhook |
| `job:cv` | Job Resume, Job Vacancy |
| `job:vacancy` | Job Dictionary, Job Vacancy |
| `job:write` | Job Vacancy |
| `messenger:read` | Chat, Message, Messenger Webhook |
| `messenger:write` | Chat, Message |
| `ratings:read` | Rating, Review |
| `ratings:write` | Review |
| `short_term_rent:read` | Short-Term Rent |
| `short_term_rent:write` | Short-Term Rent |
| `special_offers:sending` | Discount Mailing |
| `stats:read` | Item Statistics |
| `trx:apply` | Commission Promotion |
| `trx:cancel` | Commission Promotion |
| `user_balance:read` | Account |
| `user_operations:read` | Account |
| `user:read` | Account |
<!-- /generated:scopes -->

## Node

**Avito** is one node for the whole API; pick a resource, then an operation.

<!-- generated:resources -->
| Resource | Operations |
| --- | --- |
| Account | Get Account, Get Operations History, Get Wallet Balance |
| Account Hierarchy | Check User Status (v1), Check User Status (v2), Get Hierarchy Info, Link Items to Employee, List Company Phones, List Employees, List Items by Employee |
| Advertising Account | Add User to Account, Create Advertiser, Create Child Account, Create Counter, Create Counter Goal, Create Initial Contract, Get Account Balance by ID, Get Account by ID, Get Entity Tree, List Account Users, List Advertisers by Filters, List Child Accounts, List Child Accounts with Balances, List Contracts by Filters, List Counter Goals, List Counters, Remove User from Account, Transfer Bonuses, Transfer Funds, Update Counter Goal, Update Counter Settings, Update User Role in Account |
| Advertising Campaign | Get Campaign Ad Group Statistics, Get Campaign Creative Statistics, Get Campaign Statistics, List Campaigns by Filters, List Creatives by Filters, List Groups by Filters, Update Group Budget, Update Group Price |
| Autoload | Create or Update Profile (v1), Create or Update Profile (v2), Get Avito Item IDs, Get Category Fields, Get Category Tree, Get Item IDs from File, Get Profile (v1), Get Profile (v2), Upload File by Link |
| Autoload Report | Get Current Upload, Get Items by ID in Autoload, Get Last Completed Report (v2), Get Last Completed Report (v3), Get Last Successfully Completed Upload, Get Report (v2), Get Report (v3), Get Upload History, List All Items from a Specific Upload, List Autoload Reports, List Charges for Items in a Specific Upload, List Items of Current Upload, List Items of Last Successfully Completed Upload |
| Autostrategy | Calculate Campaign Budget, Create Campaign, Get Campaign, Get Campaign Statistics, List Campaigns, Stop Campaign, Update Campaign |
| Call Tracking | Get Call Recording by ID, Get Call by ID, List Calls by Time |
| Car Service Booking | Get Booking, Get Webhook Public Key, List Bookings, Subscribe to Bookings (Webhook), Unsubscribe From Bookings (Webhook), Update Booking, Update Settings |
| Chat | Add User to Blacklist, Get Chat, List Chats, Mark Chat as Read |
| Commission Promotion | Start Promotion, Stop Promotion |
| CPA Auction | Get Bids, Save Bids |
| CPA Target Action | Create Call Complaint, Create Complaint by Action ID, Get Balance, Get Balance (v2), Get Call, Get Call Recording, Get Chat, Get Chats by Time (v1), Get Phone Numbers from Target Chats, List Calls by Time, List Chats by Time |
| Digital Goods Order | Calculate Special Offer Price, Cancel Order as Seller, Create Personal Offer, Escalate Dispute to Arbitration, Get Order Status History, Get Order by ID, Get Payout Link for Order, List Orders, Send Digital Goods to Buyer, Subscribe to Order Notifications, Unsubscribe from Order Notifications |
| Discount Mailing | Create Mailing, Get Information About Items, Get Statistics, Get Tariff Information, Send and Pay for Mailing |
| Item | Get Item, List Items, Update Price |
| Item Statistics | Get Call Statistics, Get Item Statistics, Get Profile Statistics, Get Spending Statistics |
| Job Application | Change Application Status, Change Application Statuses in Batch, Get Applications, List Application IDs, List Statuses |
| Job Application Webhook | Get Subscriptions Info (webhook), List Subscriptions (webhook), Subscribe to Application Notifications (webhook), Unsubscribe from Application Notifications (webhook) |
| Job Dictionary | Get Available Dictionary Values by Dictionary ID, Get Values by Profession, List Available Dictionaries |
| Job Resume | Get Contacts, Get Resume, Search Resumes |
| Job Vacancy | Auto-renew Vacancy (v2), Edit Vacancy, Get Geography Directory, Get Vacancies Data, Get Vacancy Data, Get Vacancy Publication Status (v2), List Professions, Publish Vacancy (v1), Publish Vacancy (v2), Reactivate Vacancy, Search Vacancies, Stop Vacancy Publication, Update Vacancy (v2) |
| Message | Delete Message, Get Voice Messages, List Messages (v3), Send Message, Send Message with Image, Upload Images |
| Messenger Webhook | List Subscriptions (webhooks), Subscribe to Notifications (webhooks) (v3), Unsubscribe from Notifications (webhooks) |
| Order | Check Order Confirmation Code, Get Available Courier Arrival Time Slots, List Orders, Prepare Order with Pickup, Select Russian Post Branch for Receiving a Return, Select an Available Courier Arrival Time Slot, Transfer Chestny ZNAK Marking, Transfer Tracking Number, Update Order Status |
| Order Label | Create Labels, Create Labels (Up to 1000), Download Labels |
| Paid Service (VAS) | Apply Service, Apply Service Package, Apply Services (v2), Get Prices |
| Promotion | BBIP: Apply Promotion, BBIP: Get Budget Options, BBIP: Get Forecast, Get Promotion Service Types Dictionary, Get Request Status, List Promotion Services, List Promotion Services (v1), List Requests |
| Rating | Get Rating |
| Real Estate Analytics | Check Price Against Market, Get Report |
| Review | Delete Reply, List Reviews, Reply |
| Safe Deal Order | Change Order Status, Create Order, Get Order, Subscribe to Status Changes (Webhook), Unsubscribe From Status Changes (Webhook), Update Order Terms, Upload Attachment |
| Short-Term Rent | Fill Availability Calendar of a Property, Fill Property Availability with and Without Quotas, List Bookings, Set Base Parameters, Update Parameters for Selected Periods |
| Stock | Get Stock, Update Stock |
| Target Action Price | Get Bids for Item, Get Prices for Items, Set Automatic Price, Set Manual Price, Stop Promotion |
| Tariff | Get Real Estate Tariff, Get Transport Tariff |
<!-- /generated:resources -->

List operations have **Return All** and **Limit** and read page after page for you. Files (order labels) come out in a binary field.

## Triggers

**Avito Trigger** (webhooks) subscribes its URL at Avito when the workflow is activated and removes the subscription when it is deactivated (a subscription that is already gone counts as removed):

- **Messenger**: every new message in Avito chats. "Only Incoming Messages" (on by default) skips messages the account itself sends, so a workflow that replies does not trigger itself; "Message Types" keeps only some types.
- **Job Applications**: new and updated applications to vacancies (Maximum subscription in Avito Jobs). The trigger gives Avito a random secret and accepts only requests with it in `X-Secret`.
- **Digital Goods Orders**: status changes of digital goods orders, checked by the secret in `X-Secret`.
- **Car Service Bookings**: new booking requests of a car service; the RSA-PSS signature is checked with Avito's public key (kept as long as Avito allows).
- **Safe Deal Orders**: status changes of Safe Deal orders for business services; the HMAC-SHA256 signature is checked with the secret Avito gives.

For digital goods, car service bookings and Safe Deal, Avito keeps one webhook per account: activation replaces a URL another service may have set, and deactivation removes it. For the sources that send only an ID, "Load Details" (on by default) loads the application, order or booking.

**Avito Poll Trigger** checks Avito on the schedule you set: New Review, New Order, Order Status Changed, New Chat Message, Autoload Upload Finished, New Call (Call Tracking), New CPA Call, New CPA Chat, New Job Application, New Digital Goods Order, New Wallet Operation, New Car Service Booking, New Booking. The first poll after activation only remembers what is there; later polls return what is new. A manual run shows the latest element, or nothing when there is none yet.

## Tariffs and access

Some methods work only with a paid tariff. They are marked **(Paid Tariff)** in the operation list, and the form shows a notice:

<!-- generated:tariff -->
| Resource | Operation | What it needs |
| --- | --- | --- |
| Autoload | Create or Update Profile (v1) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload | Create or Update Profile (v2) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload | Get Avito Item IDs | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload | Get Item IDs from File | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload | Get Profile (v1) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload | Get Profile (v2) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload | Upload File by Link | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Current Upload | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Items by ID in Autoload | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Last Completed Report (v2) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Last Completed Report (v3) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Last Successfully Completed Upload | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Report (v2) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Report (v3) | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | Get Upload History | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | List All Items from a Specific Upload | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | List Autoload Reports | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | List Charges for Items in a Specific Upload | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | List Items of Current Upload | Avito tariff that includes autoload (Extended subscription or higher) |
| Autoload Report | List Items of Last Successfully Completed Upload | Avito tariff that includes autoload (Extended subscription or higher) |
| Chat | Add User to Blacklist | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Chat | Get Chat | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Chat | List Chats | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Chat | Mark Chat as Read | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Job Application | Change Application Status | Maximum subscription in Avito Jobs |
| Job Application | Change Application Statuses in Batch | Maximum subscription in Avito Jobs |
| Job Application | Get Applications | Maximum subscription in Avito Jobs |
| Job Application | List Application IDs | Maximum subscription in Avito Jobs |
| Job Application | List Statuses | Maximum subscription in Avito Jobs |
| Job Application Webhook | Get Subscriptions Info (webhook) | Maximum subscription in Avito Jobs |
| Job Application Webhook | List Subscriptions (webhook) | Maximum subscription in Avito Jobs |
| Job Application Webhook | Subscribe to Application Notifications (webhook) | Maximum subscription in Avito Jobs |
| Job Application Webhook | Unsubscribe from Application Notifications (webhook) | Maximum subscription in Avito Jobs |
| Job Dictionary | Get Available Dictionary Values by Dictionary ID | Maximum subscription in Avito Jobs |
| Job Dictionary | Get Values by Profession | Maximum subscription in Avito Jobs |
| Job Dictionary | List Available Dictionaries | Maximum subscription in Avito Jobs |
| Job Resume | Get Contacts | Maximum subscription in Avito Jobs |
| Job Resume | Get Resume | Maximum subscription in Avito Jobs |
| Job Resume | Search Resumes | Maximum subscription in Avito Jobs |
| Job Vacancy | Auto-renew Vacancy (v2) | Maximum subscription in Avito Jobs |
| Job Vacancy | Edit Vacancy | Maximum subscription in Avito Jobs |
| Job Vacancy | Get Vacancies Data | Maximum subscription in Avito Jobs |
| Job Vacancy | Get Vacancy Data | Maximum subscription in Avito Jobs |
| Job Vacancy | Get Vacancy Publication Status (v2) | Maximum subscription in Avito Jobs |
| Job Vacancy | Publish Vacancy (v1) | Maximum subscription in Avito Jobs |
| Job Vacancy | Publish Vacancy (v2) | Maximum subscription in Avito Jobs |
| Job Vacancy | Reactivate Vacancy | Maximum subscription in Avito Jobs |
| Job Vacancy | Search Vacancies | Maximum subscription in Avito Jobs |
| Job Vacancy | Stop Vacancy Publication | Maximum subscription in Avito Jobs |
| Job Vacancy | Update Vacancy (v2) | Maximum subscription in Avito Jobs |
| Message | Delete Message | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Message | Get Voice Messages | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Message | List Messages (v3) | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Message | Send Message | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Message | Send Message with Image | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Message | Upload Images | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Messenger Webhook | List Subscriptions (webhooks) | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Messenger Webhook | Subscribe to Notifications (webhooks) (v3) | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Messenger Webhook | Unsubscribe from Notifications (webhooks) | Messenger API subscription (Maximum for goods and jobs; Extended or Maximum for services) |
| Real Estate Analytics | Check Price Against Market | real estate tariff with market price analytics |
<!-- /generated:tariff -->

Other sections work only for some kinds of accounts or when a service is enabled; the form says what each needs, and a 403 error repeats it:

<!-- generated:access -->
| Resource | What every operation needs |
| --- | --- |
| Account Hierarchy | a company account with employees (account hierarchy) |
| Advertising Account | an Avito Advertising account and a key created on its API tab (not the key of the Avito profile) |
| Advertising Campaign | an Avito Advertising account and a key created on its API tab (not the key of the Avito profile) |
| Call Tracking | Avito call tracking enabled for the account |
| Car Service Booking | online booking for car services enabled for the account |
| Commission Promotion | commission promotion (TrxPromo) available for the listing |
| CPA Auction | the CPA auction in the category of the listing |
| CPA Target Action | pay-per-target-action (CPA) enabled for the account |
| Digital Goods Order | digital goods selling enabled for the account |
| Discount Mailing | discount mailings in the messenger (beta) enabled for the account |
| Order | orders with Avito Delivery or pickup enabled for the account |
| Order Label | orders with Avito Delivery or pickup enabled for the account |
| Real Estate Analytics | real estate listings on the account |
| Safe Deal Order | Safe Deal for business services enabled for the account |
| Short-Term Rent | short-term rent listings on the account |
| Stock | stock management enabled for the account (sellers with Avito Delivery) |
| Target Action Price | pay-per-target-action (CPA) promotion in the category of the listing |
| Tariff | a real estate tariff; a tariff of the Transport category (other accounts get 404) |
<!-- /generated:access -->

## Operations that spend money

These operations spend money from the Avito wallet or the promotion budget, or move money between accounts. They are marked **(Charges Balance)** in the operation list and in the form:

<!-- generated:charges -->
| Resource | Operation | Method |
| --- | --- | --- |
| Advertising Account | Transfer Bonuses | `POST /ads/v1/account/{accountID}/bonus-transfer` |
| Advertising Account | Transfer Funds | `POST /ads/v1/account/{accountID}/funds-transfer` |
| Advertising Campaign | Update Group Budget | `POST /ads/v1/account/{accountID}/group/{groupID}/change-budget` |
| Advertising Campaign | Update Group Price | `POST /ads/v1/account/{accountID}/group/{groupID}/change-price` |
| Autostrategy | Create Campaign | `POST /autostrategy/v1/campaign/create` |
| Autostrategy | Update Campaign | `POST /autostrategy/v1/campaign/edit` |
| Commission Promotion | Start Promotion | `POST /trx-promo/1/apply` |
| CPA Auction | Save Bids | `POST /auction/1/bids` |
| Discount Mailing | Send and Pay for Mailing | `POST /special-offers/v1/multiConfirm` |
| Job Resume | Get Contacts | `GET /job/v1/resumes/{resume_id}/contacts/` |
| Job Vacancy | Publish Vacancy (v1) | `POST /job/v1/vacancies` |
| Job Vacancy | Publish Vacancy (v2) | `POST /job/v2/vacancies` |
| Job Vacancy | Reactivate Vacancy | `POST /job/v1/vacancies/{vacancy_id}/prolongate` |
| Paid Service (VAS) | Apply Service | `PUT /core/v1/accounts/{user_id}/items/{item_id}/vas` |
| Paid Service (VAS) | Apply Service Package | `PUT /core/v2/accounts/{user_id}/items/{item_id}/vas_packages` |
| Paid Service (VAS) | Apply Services (v2) | `PUT /core/v2/items/{itemId}/vas/` |
| Promotion | BBIP: Apply Promotion | `PUT /promotion/v1/items/services/bbip/orders/create` |
| Target Action Price | Set Automatic Price | `POST /cpxpromo/1/setAuto` |
| Target Action Price | Set Manual Price | `POST /cpxpromo/1/setManual` |
<!-- /generated:charges -->

## Deprecated operations

Avito marks these methods as deprecated; they are marked **(Deprecated)** and say what replaces them:

<!-- generated:deprecated -->
| Resource | Operation | Note |
| --- | --- | --- |
| Account Hierarchy | Check User Status (v1) | use Check User Status (v2) or Get Hierarchy Info. |
| Autoload | Create or Update Profile (v1) | use Create or Update Profile (v2): it takes feeds_data instead of upload_url. |
| Autoload | Get Profile (v1) | use Get Profile (v2): it returns feeds_data instead of upload_url. |
| Autoload Report | Get Items by ID in Autoload | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | Get Last Completed Report (v2) | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | Get Last Completed Report (v3) | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | Get Report (v2) | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | Get Report (v3) | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | List All Items from a Specific Upload | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | List Autoload Reports | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| Autoload Report | List Charges for Items in a Specific Upload | Avito returns less data since 8 September 2026 and turns the method off on 8 March 2027. Use the Autoload Report operations based on uploads (v4). |
| CPA Target Action | Get Balance (v2) | use Get Balance (v3). |
| CPA Target Action | Get Call | use Call Tracking → Get Call. |
| CPA Target Action | Get Call Recording | use Call Tracking → Get Call Record. |
| CPA Target Action | Get Chats by Time (v1) | use Get Chats by Time (v2). |
| Paid Service (VAS) | Apply Service | Avito no longer supports it; use Apply Services (v2). |
| Paid Service (VAS) | Apply Service Package | Avito no longer supports it; use Apply Services (v2). |
| Promotion | List Promotion Services (v1) | use List Promotion Services (v2). |
<!-- /generated:deprecated -->

## Limits, retries and errors

- Avito limits requests per minute for each method; the description of an operation gives the limit when Avito documents it. On HTTP 429 the node waits (the `Retry-After` header when Avito sends it) and repeats with growing pauses up to a minute; when Avito asks to wait longer, the node stops with the time to wait. Triggers never wait: they report the limit and advise a longer poll interval.
- Requests that only read are repeated twice after a server error (5xx); requests that change data never are.
- Errors show Avito's message once, with advice: for 403 the tariff, service or scope the method needs; for 404 what to check.

## Examples

- Answer new Avito chat messages with an AI Agent: **Avito Trigger** (Messenger) → **AI Agent** with the **Avito** node as a tool → **Avito → Message → Send Message**.
- Reply to new reviews: **Avito Poll Trigger** (New Review) → AI text → **Avito → Review → Reply**.
- Daily statistics report: **Schedule Trigger** → **Avito → Item Statistics → Get Profile Statistics** → Google Sheets.
- Keep stocks in sync: your warehouse → **Avito → Stock → Update Stock**.

## Compatibility

Built with `@n8n/node-cli` and tested on n8n 2.50. Needs Node.js 22 or newer. No runtime dependencies.

## Maintainer

[Wildbots](https://wildbots.ru), the team behind Hubris. Issues and ideas: [GitHub](https://github.com/hubris-pro/n8n-nodes-avito-business/issues).

## License

[MIT](LICENSE.md)
