# Review Desk

> **Company handover:** Start with [docs/COMPANY_HANDOVER.md](docs/COMPANY_HANDOVER.md) for the current architecture, local setup and standalone-hosting migration requirements. The original notes below describe earlier project stages and may be outdated. The source matches Sites version 23. No production database or credentials are included, and uploading this repository does not migrate the live app.

Owner-authorized review administration with durable Cloudflare D1 storage and a registry for multiple independent Shopify stores. The existing Lexar records and separate Lexar draft testing workspace are preserved.

## Managing stores

Use **Active store** above the page to select a store. **Add store** registers its display name, permanent `.myshopify.com` domain, and optional public website. Each store receives an immutable generated identifier, shown in Store connection. Duplicate domains are rejected, including concurrent registrations. Registration does not request or store Shopify credentials. Catalogs, imports, review source IDs, moderation, audit events and exports are scoped to the selected registered store. CSVs can leave `brand` empty to use the active store, or specify its exact identifier. Never reuse Lexar’s identifier for another store.

Selection survives refresh through the `store` URL parameter and a browser preference containing only the selected identifier. Switching clears filters, open reviews and unsubmitted CSV state; in-flight imports, moderation and catalog updates disable switching. All records remain server-side. Forty local store fixtures and identical product IDs in two stores are covered by integration checks.

Registration is **not Shopify installation or proof of store ownership**. Each Shopify admin must authorize its own app installation. The signed proxy resolves the registered Shopify domain to its immutable store identifier and requires that store’s server-side proxy secret (`SHOPIFY_PROXY_SECRET_<UPPERCASE_ID_WITH_UNDERSCORES>`). Registration does not provision credentials, OAuth, staff access, webhooks, or production storefront installation. Customer collection remains labelled Not connected. The connected sample preview is still restricted to Lexar’s existing test theme.

## What is implemented

- Bulk moderation with row selection, page selection, and up to 5,000 matching reviews across pages. The confirmation captures a versioned selection; processing uses batches of 100 and reports skipped stale/missing/unchanged rows. Stop halts after the current batch. Store authorization and CSRF checks apply to preview and apply requests.
- Permanent single and bulk deletion requires an explicit in-dashboard acknowledgment. Version checks protect changed records, and a scoped audit event remains without copying deleted review text. Reimporting a source CSV can recreate deleted reviews.
- The main inbox defaults to customer reviews. A separate review-type filter exposes fictional previews and all records; the old global fictional-record warning is removed. Fictional records are not deleted automatically. Select the fictional filter, select all matching records, and confirm deletion to remove them and their count.

- In-app user manual at `/manual`, including print/PDF layout, CSV field reference, moderation, export, and AI analysis guidance.

- Authenticated, owner-authorized workspace. Every review, product, import, export, and audit query is scoped to a server-selected brand.
- Search, product/rating/status/date filters, 25-row pagination, original dates, and complete streamed CSV exports.
- Import preview, per-record validation, duplicate detection, genuine-source confirmation, and atomic imports (up to 500 reviews / 3 MB per file).
- Moderation with version checks and an audit event in the same transaction. Original content and ratings cannot be silently edited.
- Public catalog sync and manual catalog JSON upload, without product or order writes. The manual upload path works when storefront protection blocks server-side public catalog requests.
- Signed Shopify app-proxy backend and downloadable product review section. Customer submissions enter the pending queue. Only approved reviews are returned publicly.
- No placeholder reviews, seeded customer records, fabricated dates, or verified-purchase claims.

## Activation boundary

### Dashboard publishing controls

**Store connection → Review publishing** now manages per-store publishing, display name and public website. New stores start paused. Migration `0002_steady_agent_brand` preserves the previous publishing state for existing registrations by enabling them during migration. Publishing pauses hide only this store’s approved-review feed; records and moderation states are unchanged. Owner authorization, CSRF checks and scoped audit events protect changes. The generated workspace identifier stays fixed. Change the Shopify address through confirmed reconnection in Store connection.

The public product feed records the last allowed-origin storefront request, at most once per minute per store, including while publishing is paused. This is an observation, not a Shopify authorization check or proof of a particular live theme. The dashboard provides product check links, last-request status, approved/pending counts, unmatched-approved warnings and a one-time theme installation download. Changing the public website clears the previous storefront observation. Publishing and metadata edits require no code changes or redeployment.

Theme installation remains a one-time Shopify admin operation when the theme does not already include the connected section. Automatic theme edits and customer submission collection still require separately authorized Shopify app access; the dashboard does not claim otherwise.

### Publishing approved customer reviews

The read-only `/api/storefront-reviews` endpoint resolves a registered `.myshopify.com` domain to its store scope, and returns only approved records with source `import` or `storefront`. It excludes fictional, demo and draft records. `REVIEW_DESK_REVIEWS_PUBLIC=1` activates this endpoint. Its product response contains public author, rating, body and original date fields only, with 25-row pagination. Without `product_id`, it returns only the product metadata and counts that have approved customer reviews. Browser origins must match the registered storefront or Shopify domain. This feed does not grant Shopify account access or enable customer submissions.

`public/shopify/connected-product-reviews.liquid` connects the existing product section while retaining its original markup as a fallback. The saved original section is visible for products without approved customer reviews. When approved records exist for the current store and product, the connected view replaces the fallback visually and polls every five seconds while visible. Previously loaded customer reviews remain visible during a transient feed failure. Returning the last published record to pending/rejected restores the fallback. The theme editor checkbox **Show approved Review Desk reviews** disables the connected view.

This read-only publishing path does not require an app proxy or Shopify app installation; signed Shopify setup is still required for the separate customer-submission flow below. Imported approval alone cannot update a theme that has not installed the connected section.

### Main-workspace fictional previews

Sample CSVs can now be confirmed in the main workspace as **fictional previews**. Detection selects the appropriate acknowledgment instead of disabling confirmation. The server stores them with source `fictional_preview`, starts them pending, and prefixes the body with an explicit fiction label when missing. A genuine-review confirmation cannot substitute for the fiction acknowledgment. All records in a mixed sample import are treated as fictional.

`public/demo/lexar-main-fictional-preview-reviews.csv` contains ten explicitly labelled TB-500 examples. Genuine-review exports and the signed genuine storefront proxy exclude these records. `preview_only=1` exports fictional records explicitly. The separate, read-only `/api/fictional-preview` feed returns only approved fictional records for a registered Shopify domain and product, permits its registered storefront origin, and includes no private moderation fields.

`public/shopify/fictional-preview-reviews.liquid` displays that feed with a prominent fiction notice and a fiction label on every card. It is hidden until there are approved records and updates every five seconds while visible. Its **Show fictional preview reviews** section setting hides the entire feature. Installation on the Lexar live theme was explicitly requested for this preview; this is not genuine customer review collection.

### Connected draft testing

`/draft` is an owner-authorized, server-persisted testing workspace. Its `lexar-draft` storage scope keeps sample imports, moderation, audit events, exports, and catalog records separate from the `lexar` genuine review scope. Creating it copies the existing Lexar catalog metadata only. Uploading a catalog there does not write to Shopify or product metafields.

Import `public/demo/lexar-demo-one-product-reviews.csv`, acknowledge samples, then approve one record. A read-only `/api/storefront-preview?product_id=...` endpoint returns only approved draft samples and public display fields, with an explicit sample flag. Set `REVIEW_DESK_DRAFT_PUBLIC=1` to enable that endpoint; keep the Site's current audience until the owner explicitly authorizes public ingress. Pin `REVIEW_DESK_OWNER_ID` to the existing primary workspace owner before changing audience. All administrative APIs still require ChatGPT identity, owner authorization, and CSRF checks for writes.

Install `public/shopify/lexar-draft-reviews.liquid` as `sections/rv-product-reviews.liquid` **only** on unpublished theme `test` / `146981748787`. Verify its role immediately before uploading; never pass `--allow-live`. The section is guarded by that exact ID and `theme.role == 'unpublished'`. It reads the public sample feed every five seconds while visible, includes a persistent sample notice, and never submits or writes data. Rejecting or returning a review to pending removes it on the next refresh. Up to the latest 50 approved samples are displayed. No Shopify app, API token, or app proxy is required for this read-only draft test.

The previous CSV snapshot generator is superseded by this connected section; running it and pushing its output would replace the connection with a snapshot again. This test setup does not activate genuine customer review collection or modify the live theme.

### Demo walkthrough

`/demo` uses a separate browser-local dataset with 30 positive sample reviews and ordinary reviewer names. A persistent demo banner and demo detail labels identify the samples. Moderation, CSV import preview/apply, filtering, pagination, activity, catalog actions, and complete CSV exports operate only in browser storage. The demo transport has no fetch or live-API fallback. Reset demo restores the prepared samples; Start empty allows rehearsing the CSV import. Demo exports are labelled by filename and source. Recognized demo CSVs are rejected by the live import endpoint, even if a genuine-data confirmation is supplied.

Sample data must never be published or represented as genuine customer feedback. The demo remains behind the existing Site sign-in; it does not change the Site audience or Shopify integration.

The default hosted Site is owner-private. It is an administration app, not an anonymously accessible customer review endpoint. Customer collection is intentionally shown as **Not connected**.

Before activating the storefront widget:

1. Open the private app and create the owner workspace.
2. Sync Lexar's catalog. Import only authentic historical reviews, if available.
3. Register the Shopify app and configure `/apps/brand-reviews` to forward to a publicly reachable `/api/shopify/proxy` backend.
4. Set `SHOPIFY_PROXY_SECRET_LEXAR` in the backend environment. Never place the secret in theme code or browser JavaScript.
5. Preserve protected admin routes and owner authorization if deploying the backend to public ingress. A private Sites dispatch gate does not allow anonymous Shopify proxy requests; changing audience requires explicit approval.
6. Test a customer submission, moderation, brand/product isolation, and a complete export. Only then install `public/shopify/lexar-reviews.liquid` and replace the placeholder section.

Purchase verification and automated review-request emails are not enabled. The original 143 hard-coded theme reviews remain outside this app and are not imported.

## Local development

Node >=22.13 is required. Install the dependencies, generate migrations with `npm run db:generate`, and build with `npm run build`.

Apply each local migration once:

```
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_heavy_salo.sql
```

Run `npm run dev -- --hostname 127.0.0.1 --port 5173`. Local sign-in is available at `/signin-with-chatgpt?return_to=/`; the mock identity exists only on loopback development requests and is not included in production.

Run `node tests/api.integration.mjs` against that local server. Tests refuse non-loopback URLs and create clearly labelled local fixture records. Runtime database files and environment files are ignored and are not published.

Hosting identity and D1 bindings are in `.openai/hosting.json`. Hosted migrations are applied by the Sites deployment workflow. Never replay or edit applied migrations.

Review dates can be corrected individually in review details or through **Edit date** in the bulk toolbar (selected/page/all matching, up to 5,000 records). Set one YYYY-MM-DD date or clear it. Each change increments the record version and logs previous/new dates in scoped activity; status, content, received date and import fingerprint stay unchanged. Exports, date filters, and approved public feeds use the corrected date. No production dates are changed by deploying this feature.


Brand families now group independent Shopify stores. The top-left **Brand** and **Store** selectors use the existing immutable store scope for every catalog, review, import, export, audit and publishing request. Legacy stores retain the constant default family Lexar. New stores choose a family; each store can change its family in Store connection without changing Shopify identity. On mobile the selectors appear above the inbox.

**Connect Bionova Florida** is an owner-authorized, CSRF-protected, idempotent POST setup action. It registers mbsebz-nt.myshopify.com under Bionova, sets https://bionovaflorida.com for a new registration, loads 22 public catalog products captured 2026-11-21, and enables approved-review publishing. It never imports testimonials or writes to Shopify. Existing registrations keep their display name and public website. Setup is a single transaction and records the signed-in actor. No seed data is placed in migrations.

The live Bionova theme has a review snippet inside main-product, after product information/features and before recommendations, with merchant settings for visibility and heading. The reusable public/shopify/bionova-product-reviews.liquid is a standalone section for other Bionova themes. Both derive the permanent Shopify address and product ID in Liquid, show approved customer reviews only, preserve calendar dates, paginate, refresh while visible, retain loaded reviews on transient failures, and never invent review counts or ratings.


Store reconnection and imported-text editing

Owner-only, CSRF-protected POST /api/connection/reconnect requires the new domain, expected current domain and explicit confirmation. The atomic compare-and-swap updates brands and registered_stores, pauses publishing, clears observed storefront activity, and logs old/new addresses. The immutable workspace ID, catalogs, review rows, approvals, dates, source IDs and fingerprints stay unchanged. Duplicate addresses and stale concurrent updates fail without partial changes. No Shopify writes occur. The Bionova preset cannot recreate an old workspace after a manual reconnect.

POST /api/reviews/edit edits imported review bodies with per-store authorization and version checks. Approval status stays unchanged; public feeds and exports use the saved body. Activity stores previous/current text. Original import fingerprints/source IDs stay fixed, preventing original CSV reimports from duplicating edited reviews. Fictional source and labels remain. Deploying these controls does not reconnect stores or mutate production reviews; test fixtures use the local DB only.


The Active store dropdown now filters to the current brand family, matching the sidebar and mobile selectors. Review-type select, search, product/rating controls and Dates share a 44px height and align at their bottom edge. New-store theme setup instructions are visible when no storefront request has been observed, explicitly distinguish publishing from theme installation, and include the reusable Bionova section download plus Shopify template steps. No review records or Shopify themes are changed by this dashboard release.


Connection save verification and reversible removal

- Fixed same-domain connection updates: changing only the public website now writes it instead of returning a silent no-op. Website-only changes preserve publishing state. Client saves read back the connection and compare persisted fields before confirming success; dirty drafts survive polling, both website forms synchronize, and save-specific loaders plus owner feedback show pending/success/failure.
- Store deletion is permanent. Owner-only GET stores/delete-preview returns fresh record counts. POST stores/delete requires the current Shopify address and explicit data-loss acknowledgment, then atomically deletes reviews, products, import batches, activity, rate limits, registry and store identity. Other stores and the workspace owner are preserved. No Shopify products or metafields are modified.
- Previously removed stores remain available only for explicit permanent deletion through GET stores/inactive. No restore action is available. The old connection/remove and stores/restore endpoints return 410 so cached clients cannot accidentally delete data under the former preservation promise. Migration 0004 remains immutable for legacy records.
- A deleted Shopify address can be registered again with a new internal ID and empty catalog/review history. The last-store empty state still allows adding stores. Deploying this feature does not delete production records; deletion occurs only after the owner confirms a particular store.

### Old PC theme connection

The owner-only stores/connect-oldpc preset prepares dtcnc7-vc.myshopify.com (burnabypeptides.store) under Old PC with a 55-product read-only snapshot. It preserves existing review records, is idempotent, and rejects reconnection of a moved or legacy-removed workspace. Activation uses the signed-in dashboard owner session. No embedded theme testimonials are imported automatically.

The Old PC connector in public/shopify updates existing product review cards, per-product ratings/counts, collection-card ratings and the hero summary. The public product index now includes per-product average plus a weighted overall average and total for approved catalog-linked customer reviews only. Fictional, pending and unlinked records are excluded. Disabled feeds retain their original contract. Each cloned theme supplies shop.permanent_domain rather than a hard-coded store or brand. See public/shopify/oldpc-installation.txt for installation and fallback behavior.

### Persistent brand choices and Burnaby public-domain update (2026-11-30)

Schema-only migration 0005 adds brand_families. Family choices combine that registry with existing workspace families and the three supported theme families. Store registration, explicit family changes and permanent store deletion retain family names transactionally. Deleting all stores in a family leaves an empty brand selector state with Add store; it does not restore store data. Empty family selection survives refresh and sends no invalid review requests.

Burnaby now uses https://burnabypeptides.com. The legacy setup endpoint defaults new registrations to that domain; its automatic UI card was removed so an empty Old PC brand cannot silently lead back to the initial Burnaby setup. Existing stale Burnaby connections show Update Burnaby website, which uses the existing website-only update path to preserve IDs, reviews, catalogs, approvals and publishing state. Future public-domain changes use Public store website / Save store details. This release does not automatically rewrite existing production store data; the owner applies that setting through the authenticated dashboard.

### Old PC original carousels and homepage selection (2026-11-30)

The Old PC connector V2 fills clones of the theme’s own review cards in the existing animated tracks, preserving original CSS/masks/widths. Product reviews load every feed page automatically, without the V1 scrollbar or Show more button. The homepage bp-reviews-marquee is connected through data-oldpc-home-reviews and data-oldpc-section-id; its eyebrow text alone gets data-oldpc-home-label. The public featured=1 feed selects up to 12 approved catalog-linked customer reviews from the current store. A validated ids list keeps that selection stable across polling; withdrawn records are replaced and edits appear. No purchase-verification badges or locations are fabricated.

The same Liquid snippet now renders once before </head>, using head-valid script/style tags and an initial pending state. Generated ratings and embedded review tracks stay hidden until real data is rendered; initial failures never reveal template testimonials, while later failures retain the last approved display. Whole-number averages omit trailing .0. The updated PDF and kit describe the four-file upgrade and full ten-file installation. No live records are changed by this release.

Old PC V2.1 tolerates surrounding whitespace in rendered store/product/section identifiers. A real installation exposed PDF-copy formatting that padded data-shop and removed hyphens from CSS selectors. The revised PDF directs operators to copy the supplied JS/Liquid files from the ZIP rather than the PDF, and includes a short JSON settings-group file. Three isolated connector regression tests cover whitespace/case normalization; the affected store's product and homepage carousels were verified against its live approved feed. No review records or store registration were changed.
