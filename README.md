# Supplier feed to Shopify catalog sync

> **Demo project.** Spec work built to show how I approach product imports, inventory sync and Admin API integrations. It uses a fictional supplier ("Alder & Finch") and runs against a mock Shopify server in this repository. It has not been run against a real store.

A Node.js 24 + TypeScript tool that reads a supplier CSV/JSON feed, compares it with what is in the Shopify store, and applies only the differences through the Admin GraphQL API: new products with variants, price updates, stock per location, and archiving of discontinued products. Every run starts as a readable change plan (dry run), and every run is kept in a history page with its errors and a retry button.

**API version:** the mutations are modeled on Admin GraphQL **2026-10** (the latest stable version on shopify.dev when this was written); verify on a development store before going live. The mock mirrors the response shapes I use (`userErrors`, `extensions.cost`, `THROTTLED`, `bulkOperationRunMutation`), but it is my model of the API, not Shopify itself.

## How it works

```mermaid
flowchart LR
  F[Supplier feed<br/>CSV or JSON] --> P[Parse and validate<br/>duplicate SKU, bad price]
  S[(Shopify store<br/>products, variants,<br/>inventory per location)] -->|products query, paginated| D
  P --> D[Diff engine<br/>match by SKU]
  D --> PL[Change plan<br/>new / changed / unchanged / archive]
  PL -->|dry run| H[(Run history)]
  PL -->|apply| O[Operations]
  O -->|small runs| T[Throttled client<br/>cost aware, backoff]
  O -->|large runs| B[Bulk mode<br/>JSONL upload,<br/>bulkOperationRunMutation]
  T --> A[Admin GraphQL API]
  B --> A
  A --> H
  H -->|retry failed only| D
```

**What a run does**

1. Reads the feed and rejects it with all problems listed at once (duplicate SKUs, missing SKU, negative price or stock).
2. Reads every product, variant and inventory level from the store (`products` query, cursor pagination).
3. Builds the change plan. Products are matched by handle and variants by **SKU** (case and whitespace ignored), never by position or option text.
4. In dry-run mode it stops here and stores the plan. No mutation is sent.
5. On apply it turns the plan into operations and sends them. Failures are recorded per operation and the run continues.

| Change | Mutation |
| --- | --- |
| New product with options, variants, images, stock | `productSet` |
| Title, vendor, type, tags | `productUpdate` |
| Price on existing variants | `productVariantsBulkUpdate` |
| New variant on an existing product | `productVariantsBulkCreate` |
| Stock per location | `inventorySetQuantities` (name `available`, with `changeFromQuantity` and an `@idempotent` key) |
| Discontinued / removed from feed | `productUpdate` with status `ARCHIVED` (never deleted) |
| Large runs | `stagedUploadsCreate`, then `bulkOperationRunMutation` with a JSONL file, polled until `COMPLETED` |

**Rules worth knowing**

- Retail price = wholesale price x markup, rounded with a configurable rule (`ending-99`, `ending-95`, `nearest-half`, `none`) and a minimum price. Integer cents are used internally, so there is no floating point drift.
- Stock is compared per location. The feed columns `stock_main_warehouse` and `stock_retail_store` map to the store locations "Main Warehouse" and "Retail Store" by name. Stock writes carry the quantity that was read, so a change made in the admin in the meantime is reported as stale instead of being overwritten.
- Re-running the same feed produces an empty plan and sends no write calls.
- Throttling: every response carries `extensions.cost`. On `THROTTLED` the client waits for the bucket to refill (or exponential backoff, whichever is longer), up to 6 retries, and can pace itself before the bucket runs dry. Throttle counts and wait time are shown on each run.
- Retry: "Retry failed" starts a new run limited to the products that failed. It re-reads the store first, so work that already succeeded is not repeated.
- Bulk mode switches on above 30 write operations, or with `--bulk`.

## Run it

Requires Node.js 24 or newer. No Shopify store or keys are needed.

```bash
npm install
npm run fixtures            # regenerate the fictional feed and starting store (already committed)

# command line
node src/cli.ts sync                  # dry run: prints the change plan
node src/cli.ts sync --apply          # apply it
node src/cli.ts sync --apply --bulk   # apply through a bulk operation
node src/cli.ts retry run-002         # retry only what failed in run-002
node src/cli.ts history
node src/cli.ts reset                 # back to the 36-product starting store (add --empty for an empty store)

# web UI: run history, change plan, retry
npm run serve                         # http://127.0.0.1:3000
```

The starting store has 36 products. Against the 40-product feed the first dry run shows 7 new products, 15 changed (56 repriced variants, 58 stock lines, 2 new variants, 3 field changes), 5 to archive (2 flagged discontinued in the feed, 3 no longer listed) and 16 unchanged. One new product is set up to fail once in the mock (an image URL that returns 404), so the first apply shows an error and a retry.

To point the same code at a development store, copy `.env.example` to `.env`, set `SHOP` and `ADMIN_TOKEN`, and run the CLI with `--real` (the shell must export those variables). The real adapter only sends the same GraphQL documents over HTTPS; treat that path as untested until you have run it on a development store.

## Screenshots

Change plan from a dry run (nothing written):

![Change plan](docs/screenshots/01-change-plan-dry-run.png)

Run history with the dry run, a partly failed apply, its retry and a no-op re-run:

![Run history](docs/screenshots/02-run-history.png)

An apply with one failed product and the retry button:

![Run with an error](docs/screenshots/03-run-with-error-and-retry.png)

## Tests

```bash
npm test          # 37 unit and integration tests (node:test)
npm run typecheck
npm run test:e2e  # Playwright, one worker
```

Last run: 37 of 37 unit/integration tests pass, 1 of 1 Playwright test passes, `tsc --noEmit` is clean.

Covered: diff engine (new, changed, unchanged, discontinued, archived), variant matching by SKU, price rounding rules and the minimum price, inventory per location and stale compare quantities, throttle backoff (waits, cap, retry limit, pacing, mock bucket), dry run sends no write calls and leaves the store untouched, an idempotent re-run changes nothing, error handling and retry, bulk mode (upload, polling, per-line results, automatic switch), and the run-history page after a dry run, an apply with an error, a retry and a no-op apply.

## Project layout

```
src/diff.ts            diff engine and change plan
src/operations.ts      plan to GraphQL operations
src/sync.ts            run orchestration, direct and bulk execution
src/shopify/mock.ts    mock Admin GraphQL server (cost, throttling, userErrors, bulk operations)
src/shopify/real.ts    real adapter (SHOP, ADMIN_TOKEN)
src/shopify/client.ts  throttle-aware client
src/web/               run history and change plan pages
data/                  fictional feed (CSV and JSON) and store snapshots
test/, e2e/            unit and browser tests
```

## Limits of this demo

- Mutations are modeled on the docs for Admin GraphQL 2026-10 and have not been run against a real store. Field names such as the `inventoryItem.sku` and `availableQuantity` inputs of `productVariantsBulkCreate` should be checked on a development store.
- Images are placeholder URLs on `example.com`. A real run needs reachable image URLs.
- The mock keeps products, variants and stock only. It does not model collections, metafields, markets or webhooks.
- Existing products are updated field by field; a variant that exists in the store but not in the feed is left alone and reported as a warning.

## License

MIT. Author: Hoang Buu.
