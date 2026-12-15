# 08 · Milestones

> **What Opus needs to know.** Work is organized as milestones M0 to M5, each a list of
> tasks sized for one focused session. Do tasks in order inside a milestone; do not start the
> next milestone until the current gate passes. Each task names its spec section, its files,
> and its acceptance check. "Done" means the acceptance check passes in CI, the docs were
> updated if behaviour changed, and the task is ticked here in the same PR. A task that turns
> out to need a decision not covered by `docs/` stops and gets an ADR first.

Registry research is a parallel, non-code track owned by Dami: interview 15 to 20 people who
got something good in the last year ("where did you first hear about it?"), enumerate the
organizations, and add YAML files as they are confirmed. Target 20 organizations by the end
of M1; at M5 the gate counts what readers in Nigeria see, not organizations (ADR 0020).

## M0 · Foundation

Gate: `pnpm check` is green from a clean clone against an empty database; adding an organization
YAML with a mistake fails validation with a clear message; the schema package emits JSON
Schema; the Prisma schema migrates.

- [x] **M0.1 Workspace scaffold.** Root `package.json` (`packageManager: pnpm@10`, scripts
  `ci`, `dev`, `lint`, `typecheck`, `test`, `build`, `engine`, `db:*`), `pnpm-workspace.yaml`,
  `turbo.json` (tasks `build`, `typecheck`, `test` with `dependsOn: ["^build"]`; lint is
  `biome check .`, run first by `pnpm check`, not a Turbo task),
  `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `moduleResolution: bundler`,
  `verbatimModuleSyntax`), `biome.json`, `.gitignore`, `.editorconfig`, `.nvmrc` (22).
  Spec: `02` §2–3. Check: `pnpm install` and `pnpm lint` run with no packages yet.
- [x] **M0.2 `@devspot/schema`.** Enums, `CITIES`, `TAGS`, `OrganizationYaml`,
  `RawItemInput`, `OpportunityDraft`, `OpportunityInput`, `OpportunityDto`, `Preferences`,
  `ApiListParams`, `OpportunitySnapshot`, `OrganizationSnapshot`, `SnapshotFile`; `scripts/emit-json-schema.ts` writing to `docs/schema/`.
  Spec: `03` §3. Check: `pnpm --filter @devspot/schema test` covers each schema with a valid
  and an invalid case; three JSON Schema files exist after `build`.
- [x] **M0.3 `@devspot/db`.** Prisma 7 schema from `03` §2, `prisma.config.ts`, client with
  `@prisma/adapter-pg`, first migration, `enum-parity.test.ts`, `docker-compose.yml` with a
  Postgres 17 service for local dev. Check: `prisma validate`; `migrate deploy` on the Docker
  database; parity test passes.
- [x] **M0.4 Registry format and sync.** `registry/organizations/` with 10 seed files
  (suggested: hng, outreachy, gsoc, mlh, devpost, paystack, flutterwave, ingressive-for-good,
  altschool, gdg-lagos; verify each URL by hand and mark `kind: manual` where no feed or
  stable page exists yet), `scripts/sync-registry.ts` in `db`, `pnpm registry:check`. Spec:
  `04` §5. Check: sync creates 10 organizations and their sources; a second run is a no-op;
  a malformed file fails with the path and field.
- [x] **M0.5 CI.** `.github/workflows/ci.yml` with a Postgres service, running
  `pnpm check` (lint, typecheck, test, build, `prisma validate`). Spec: `02` §5, `09` §5.
  Check: green on the PR.
- [x] **M0.6 Repo hygiene.** `README.md` (what, quick start, links into docs), `LICENSE`
  (Apache-2.0), `CONTRIBUTING.md` (already written; verify commands match),
  `SECURITY.md` (GitHub private vulnerability reporting; email arrives in M5.1),
  `CHANGELOG.md` (Keep a Changelog, `Unreleased`).
  Check: links resolve; `pnpm` commands in README run.

## M1 · Engine core

Gate: 20 organizations yield real opportunities through the pipeline into the database;
`pnpm --filter @devspot/engine test` passes with the network disabled and every source has
a fixture; a deliberately broken source shows `erroring` on the health report and fails
the Actions job.

Passed 2026-11-03. 22 of 26 organizations yield in production (engine run 41669004994);
every registry source has an adapter or fetcher and a fixture. A temporary source on a
throwaway branch, a feed that answers 404, failed three dispatched runs (41732663921,
41732785430, 41733178067): the third reported it `erroring` in the run summary and failed the
job. Its rows were then deleted from production and the branch removed.

- [x] **M1.1 HTTP client and robots.** `src/http.ts` over undici with per-host rate limit,
  timeout, retries, user agent, `robots.txt` cache; `RobotsDisallowed` error. Spec: `04` §1.
  Check: unit tests with a `MockAgent` for retry, rate limit timing, robots deny.
- [x] **M1.2 Record and replay.** `src/fixtures/{record,replay}.ts`, credential scrubbing,
  `UnexpectedNetworkAccess`, vitest setup that installs the replay dispatcher globally,
  `engine record` and `engine replay` commands. Spec: `04` §3. Check: recording a source
  writes `http.json.gz` and `expected.json`; replay with a missing key throws; a body
  containing `Bearer abc` is refused.
- [x] **M1.3 Feed fetcher.** feedsmith-based, conditional headers, HTML stripping to text.
  Spec: `04` §1. Check: fixtures for three real feeds (record them), golden output tests.
- [x] **M1.4 Sitemap fetcher.** Sitemap and index parsing, `include` glob, readable-text
  extraction. Check: fixture for one real sitemap source.
- [x] **M1.5 Adapter loader and two adapters.** `src/adapter.ts` contract, `fetchers/html.ts`,
  adapters for `hng` and one more org without a feed, with fixtures. Check: enumeration test
  fails if an adapter has no fixture.
- [x] **M1.6 Dedupe.** URL canonicalization, content hash, `RawItem` upsert semantics. Spec:
  `04` §1 stage 2. Check: table tests for canonicalization; upsert behaviour tests against
  the Docker database.
- [x] **M1.7 Rules extractor.** `extract/rules.ts` per `05` §1 with table-driven tests (10+
  cases per field, negatives included). Check: eval harness skeleton `engine eval` runs on
  20 hand-labelled items with reported accuracy.
- [x] **M1.8 Validate and load.** `identityKey`, slug generation, publish rule at M1
  threshold, reviewed-row protection, duplicate handling. Spec: `04` §1 stage 5, `03` §4.
  Check: invariant tests 3, 4, 6 pass.
- [x] **M1.9 Verify and health.** `engine verify`, health counters and state computation,
  run summary JSON. Spec: `04` §1 stages 6–7. Check: state transitions tested; a 500 source
  reaches `erroring` after 3 runs.
- [x] **M1.10 CLI and run orchestration.** `engine run` with flags, per-source isolation
  (one failing source never stops the run), JSON lines logging. Check: `--dry-run` against
  a fixture prints drafts; exit code 1 when a source turns `erroring`.
- [x] **M1.11 Actions.** `engine.yml`, `keepalive.yml`, `backup.yml`, `migrate.yml`; the
  `engine` database role in Supabase; secrets set. Spec: `09`. Check: manual dispatch of each
  succeeds; `/status` (M2) will read the results, so for now confirm `FetchRun` rows appear.
- [x] **M1.12 Registry to 20.** Add and verify 10 more organizations with fixtures. Check:
  gate condition on yield.

## M2 · Web app v1

Gate: every public route exists and meets the performance budget; every published
opportunity has a canonical URL that unfurls on WhatsApp; filters are URL-encodable;
`/admin` works end to end; the app is deployed on Vercel and the engine's revalidate call
refreshes it.

Passed 2026-11-20 on https://devspot-brown.vercel.app. Every public route in scope (`/`,
`/opportunities`, `/o/[slug]`, `/org`, `/org/[slug]`, `/events`, `/calendar`, `/feed`,
`/status`, `/about`, `/contribute`) answers 200 with its content in the HTML and meets
`01` §6 in light and dark: Performance 97–100, Accessibility, Best practices and SEO 100
(`/feed` is `noindex` by design), CLS 0. All 28 published open opportunities have a page,
Open Graph tags with the deadline and a 1200×630 share image; Dami saw one preview in
WhatsApp. Filters are links and GET forms, and a pasted URL reproduces the view (tests).
`/admin`: Dami signed in on the live site; every action, `/admin/new` and the duplicate
check ran as the `admin` role in tests and on the built app (not on production data). The
engine's refresh call changed the home page 22 seconds later (M2.12). `/submit` (M4) and the
`/api` docs page (M4.5) belong to later milestones.

- [x] **M2.1a App scaffold.** `apps/web` with Next.js 16 and Tailwind 4, building in CI, so
  the data layer and API can start before the design is chosen. Check: `pnpm check` builds it.
- [x] **M2.1b Tokens and layout.** Tokens from `07` §2–§4 (Claude Design pass, agreed
  2026-11-11), Geist and Geist Mono self-hosted, root layout with header and footer,
  `/dev/tokens`. Check: Lighthouse mobile on an empty page: Performance 95+ (98 measured;
  the rest is Next's own JS), Accessibility 100, SEO 100, CLS 0. Changed from 100/100/100
  on 2026-11-11.
- [x] **M2.2 Components.** The inventory in `07` §5 as files, plus `/dev/components`. Check:
  axe clean; each component has a render test. CalendarGrid moves to M2.7, NigeriaMap to
  M2.4b and ShareImage to M2.5, where their data and routes exist (agreed 2026-11-12).
- [x] **M2.3 Data access layer.** `apps/web/src/data/*.ts` query functions returning DTOs
  (`06` §2), shared by pages and API. Check: unit tests against the Docker database with
  seeded rows.
- [x] **M2.4 Home and browse.** `/` and `/opportunities` per `01` §3, filter bar, search,
  cursor pagination. Check: acceptance items in `01`. The map band, its three figures and
  the home place pills are M2.4b; "Save as my feed" is M2.8 (agreed 2026-11-16).
- [x] **M2.4b Home map.** The band on `/`: the static NigeriaMap, the three figures and the
  place pills (`07` §5), server rendered from `openCountsByCity`, no client JS. Check: the map renders with JavaScript
  off; dot sizes and colours match a seeded set; axe clean.
- [x] **M2.5 Opportunity page.** `/o/[slug]`, JSON-LD, `opengraph-image`, `.ics`, related
  items, closed banner, 404 for review items, the ShareImage design. Check: tags, image
  (1200×630, under 100 KB) and `.ics` verified locally; the unfurl test in a WhatsApp or
  Facebook debugger needs a public URL and moves to M2.12 (agreed 2026-11-16).
- [x] **M2.6 Organizations.** `/org`, `/org/[slug]`, health dots. Check: registry file link
  resolves.
- [x] **M2.7 Events list and calendar.** `/events` list view, `/calendar` month grid,
  `/calendar.ics`, and the CalendarGrid component. Check: `.ics` validates; month navigation keeps the URL in sync.
- [x] **M2.8 Feed and preferences.** `/feed`, `POST /api/prefs`, query-string precedence,
  share link. Spec: `01` §2. Check: acceptance items.
- [x] **M2.9 Status page.** `/status` from `Source` and `FetchRun`. Check: matches
  `engine health` output.
- [x] **M2.10a Admin core.** Login, the proxy guard, the In review, All and Submissions tabs,
  the review form with Publish, Publish and next, Save, Reject and Unpublish, the
  `opportunity_events` history and the `admin` database role (ADR 0016), JSON logging. Spec:
  `01` §4, `02` §7. Check: unauthenticated requests to `/admin/*` and `/api/admin/*` are
  redirected or 401. Split from M2.10 (agreed 2026-11-16).
- [x] **M2.10b Admin, new items and duplicates.** `/admin/new` for hand-entered
  opportunities, "Mark duplicate of", the Duplicates and Sources erroring tabs. Check: an
  item created at `/admin/new` for Paystack publishes and a duplicate `canonicalUrl` is
  refused.
- [x] **M2.11 API v1.** Route handlers per `06` §3, DTO validation tests, rate limiting,
  OpenAPI document. The `/api` page is M4.5. Check: acceptance items in `06`.
- [x] **M2.12 Deploy.** Vercel project, env vars, `POST /api/revalidate` wired from
  `engine.yml`, `NEXT_PUBLIC_SITE_URL`. Check: an engine run changes the home page within a
  minute; an opportunity URL unfurls with its image, title and deadline in a WhatsApp
  preview or the Facebook sharing debugger (from M2.5).
- [x] **M2.13 Performance pass.** Bundle analysis, font check, CLS audit on real devices.
  Check: `01` §6 budget met on every route. The JavaScript budget was amended to what Next.js
  allows (agreed 2026-11-20); a placeholder favicon until the brand at M5.
- [x] **M2.14 About and Contribute.** `/about` and `/contribute`, the static pages `01` §3
  lists but no task scheduled; the footer's API link points at the OpenAPI document until
  M4.5. Check: no footer link returns 404 on the live site; the copy is approved by Dami
  (added 2026-11-20).

## M3 · Extraction and trust

Gate: on the 100-item eval set, deadline exact match 90%+ where stated and kind accuracy
90%+; zero eligibility-word violations; fewer than 1 in 5 published items corrected during one
week of live review.

- [x] **M3.1 Eval set to 100.** Hand-label from real fixtures; store under
  `packages/engine/test/eval/`. Check: `engine eval` reports on all 100.
- [x] **M3.2 Rules to the gate.** Fix the deadline formats the rules miss on the eval set,
  each with a unit test from the real text; never guess a date (ADR 0017). Check: `engine
  eval` deadline exact match 90%+ where stated; eval floors raised.
- [x] **M3.3 Confidence and thresholds.** Weighted overall confidence and the publish
  threshold for rules drafts (`05` §2 "Confidence and thresholds", without the LLM
  comparison). Check: unit tests.
- [x] **M3.4 Review queue polish.** Evidence highlighting, ignore list on reject, duplicate
  merge and split. Check: a rejected `not-an-opportunity` URL is not re-queued after a
  content change.
- [x] **M3.5 Live week.** Rules only (ADR 0017). Review daily for a week, log
  corrections. Check: gate numbers recorded in the PR that closes M3. Done 2026-11-28: 0
  of 129 published items corrected (`docs/benchmarks/2026-W47.md`).

## M4 · Events, map, submissions

Gate: 30+ in-person events on the map, under their city or at their venue, with no wrong
pin (agreed 2026-11-28 with the events-map board); a submission from `/submit`
reaches the admin queue and can be published; OpenAPI validates; the weekly snapshot release
exists.

- [x] **M4.1 Geocoding.** `engine geocode`: Nominatim with a 1 request per second limit,
  cache by normalized address in `Opportunity.geoSource`, manual override in admin. Under
  Nominatim's usage policy (ADR 0021); pins only for a street or finer, near the city and in
  the page's own words. Most pins are on the named street rather than the building.
- [x] **M4.2 Map view.** MapLibre GL, OpenFreeMap style, clustering, viewport list, city
  recenter, mobile sheet. Spec: `01` §3 Events, `07` §7. Check: JS budget for the map route
  under 250 KB gzipped; other routes unchanged. Built as the board (agreed 2026-11-28): the
  outline is server-rendered and MapLibre loads only on zoom. `/events` first load 178 KB
  gzipped (was 176); other routes unchanged; the zoom then fetches 328 KB.
- [x] **M4.3 Submit.** `/submit`, `POST /api/submit`, honeypot, rate limit, duplicate
  detection, admin tab. Check: acceptance items. Taken first in M4 (agreed 2026-11-28): it
  adds Nigerian items while the map waits for 30 in-person events.
- [x] **M4.4 Snapshot.** `engine snapshot`, `snapshot.yml`, release assets, schema
  validation. Check: `06` §5. The first release appears on the first Sunday run, or a
  manual run of `snapshot.yml`, after merge.
- [x] **M4.5 API docs page.** `/api` with the OpenAPI renderer. Check: renders offline
  from `docs/schema/openapi.json`. Rendered on the server from the same document, with no
  script (`06` §4).

## M5 · Launch

Gate: name and domain live; in one 30-day window at least 40 open items located in Nigeria
or from a Nigerian organisation published, from at least 15 organisations, and every enabled
source that is not `manual` produced an item in the last 90 days or is marked seasonal in
its notes (ADR 0020); one merged PR from someone Dami did not ask;
the weekly benchmark shows at least five items in a month that YouthOp and Opportunity Desk
did not list.

- [ ] **M5.1 Name.** Decide, buy the domain, rename the package scope and wordmark, update
  `NEXT_PUBLIC_SITE_URL`, redirects from the Vercel URL, `security@<domain>` forwarding
  and its address in `SECURITY.md`.
- [ ] **M5.2 SEO.** Sitemap, robots, canonical tags, structured data validation, Search
  Console.
- [ ] **M5.3 Contribution on-ramp.** Good-first-issue labels generated from `/status`,
  issue templates (`add-organization`, `broken-source`, `wrong-data`), PR template.
- [ ] **M5.4 Registry for Nigerian coverage.** With fixtures. Taken ahead of M4 (agreed
  2026-11-26). Done when the M5 gate's Nigerian count holds (ADR 0020); the number of
  organizations is not a target. GDG chapters are added only if they held an event in the
  last 12 months.
- [ ] **M5.5 Benchmark process.** A weekly checklist and a `docs/benchmarks/YYYY-WW.md`
  entry format, reporting the gate's Nigerian count (ADR 0020); the `/status` coverage
  section reads from it.
- [ ] **M5.6 Launch post and channels.** Announce in the communities that were interviewed
  in the registry research.

## Later (decide after M5, each needs an ADR)

Weekly digest email (Resend, preferences-driven, `engine digest`), WhatsApp forward-in
number (Business API webhook to `Submission` with `channel: whatsapp`), Telegram channel
bot reading the API, Ghana and Kenya (cities, organizations, `country` filter in the UI),
Supabase Auth for a second reviewer, TypeScript 7, Prisma 8. LLM extraction (`05` §2), when
there is a budget for it (ADR 0017).
