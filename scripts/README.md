# End-to-end scripts

Checks of the Avito node and triggers against a real n8n instance and the real Avito API. They are not part of the npm package.

Install the package into the n8n instance first, then set:

| Variable | Meaning |
| --- | --- |
| `N8N_URL` | Address of the n8n instance |
| `N8N_E2E_EMAIL`, `N8N_E2E_PASSWORD` | Owner account of that instance |
| `AVITO_KEY_FILE` | File with two lines: Client ID, then Client Secret |
| `ONLY` | Optional: regular expression; runs only the matching checks |
| `PAUSE_MS` | Optional: pause between checks of `e2e-ops.mjs`, 600 ms by default |

`node scripts/e2e-ops.mjs` tests the credential, collects IDs of the account (an item, a chat, a review, a category) and runs every operation of the node, filling required fields with those IDs or with well-formed IDs no object has. `MODE` picks what runs: empty for every operation that only reads, `write` for every operation that changes data, with made-up IDs only, so Avito refuses them and nothing changes. Methods that create something or spend money without naming an existing object, change account settings or subscriptions never run here.

Each check ends as PASS (data), DONE (a write Avito accepted, with per-item errors for made-up IDs), NOTF (made-up ID, Avito refused the object), NODATA (the account has no such data), PAID (the account lacks the tariff or subscription), ACCT (Avito refuses the method for this account: the service is not enabled or the account has no such objects), SKIP (not run automatically) or FAIL.

`node scripts/e2e-scenarios.mjs` makes the real writes the account owner allowed and undoes each at once: a reply to a review (then deleted), the price of an item set to the price it has, an image uploaded to the messenger, and a message to a test chat when `TEST_CHAT_ID` is set.

`node scripts/e2e-triggers.mjs` runs the poll trigger for every event (a manual run, then an active workflow polling every minute) and the webhook trigger for every source: activation subscribes the URL, a forged notification is refused, for the messenger a ping and the account's own message are ignored and an incoming message starts the workflow, deactivation removes the subscription, subscriptions of other services stay untouched.

`node scripts/gen/build-catalog.mjs` rebuilds `nodes/shared/catalog/avito.json` from `.specs/avito-dump.json` (not in the repository). Take the dump in a browser on `https://www.avito.ru/developers/api-catalog`: `GET /web/1/openapi/list`, then `GET /web/1/openapi/info/<slug>` for every section, saved as `{ list, info: { <slug>: { status, text } } }`. `node scripts/gen/readme.mjs` then rewrites the generated tables of the README.

The scripts read the keys from the file and do not print them.
