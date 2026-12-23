# Changelog

## 0.2.0

- **Breaking:** the **Avito API** credential is replaced by **Avito OAuth2 API**, built on n8n's own OAuth2 credential with the client credentials grant. Create it with the same Client ID and Client Secret and select it in the Avito nodes and triggers.
- n8n now gets, keeps and renews the access tokens; the node's own token code is removed.
- After the keys of a credential are changed to another account, the node looks up the account ID again.

## 0.1.3

- The messenger operations are marked **(Paid Tariff)** again: without the Messenger API subscription Avito lists chats and takes webhook subscriptions, but answers 402 for the messages of most chats.
- A 402 error names the tariff or subscription the method needs.

## 0.1.2

- Triggers repeat a read after a server error (after 1 and 3 s), as the node does: Avito's gateways answer 502/504 now and then. They still never wait on 429.

## 0.1.1

- Paid Service (VAS) → Apply Service and Apply Service Package are marked deprecated: Avito says in their descriptions that it no longer supports them; use Apply Services (v2).
- The catalog generator also reads deprecation from the text of a method description.

## 0.1.0

- First release: the **Avito** node for the Avito Business API (209 operations in 36 resources), built from the official Avito API catalog of December 2026, with English texts for every operation and field.
- **Avito API** credential with the Client ID and Client Secret: the node gets access tokens itself and renews them when Avito refuses an expired one (Avito answers 403, not 401); the credential test reads the account.
- **Avito Trigger** (webhooks): messenger, job applications, digital goods orders, car service bookings and Safe Deal orders; secrets and signatures are checked; deactivation removes the subscription.
- **Avito Poll Trigger**: reviews, orders, chat messages, autoload uploads, calls, target actions, job applications, digital goods orders, wallet operations, car service bookings and short-term rent bookings.
- Operations that need a paid tariff, spend money or are deprecated are marked in their names; 403 errors name the tariff, service or scope; 429 is retried with growing pauses up to a minute.
