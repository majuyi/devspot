# 04 · Engine specification

> **What Opus needs to know.** `packages/engine` is a CLI (`pnpm engine <command>`) that runs
> seven pure stages over a list of sources and writes results through one loader. Fetchers and
> adapters return values and never touch the database. Every source has a recorded HTTP
> fixture and a golden output; the test suite runs with the network hard-disabled. Health is
> computed after every run and written to `Source`. The whole engine runs in one GitHub Actions
> job every two hours.

## 1. Stages and contracts

Types come from `@devspot/schema`. Each stage is a function in its own file with unit tests.

```
sources: Source[]
   │
   ▼  fetch(source, http): Promise<FetchResult>        // stage 1
   │     FetchResult = { items: RawItemInput[], httpStatus?: number, validators?: Validators, error?: string }
   ▼  dedupe(source, items, db): Promise<DedupeResult> // stage 2
   │     DedupeResult = { newItems: RawItem[], changedItems: RawItem[], unchanged: number }
   ▼  extract(rawItem, org, opts): Promise<OpportunityDraft>   // stage 3 (rules, then optional llm)
   ▼  validate(draft): Result<OpportunityInput, ZodError>      // stage 4
   ▼  load(input, ctx): Promise<{ id, status, created: boolean }> // stage 5, the only DB writer
   ▼  verify(opportunity, http): Promise<VerifyResult>         // stage 6, separate command
   ▼  health(source, run): SourceHealthUpdate                  // stage 7
```

### Stage 1 · Fetch

Dispatch on `Source.kind`:

| kind | Implementation | Produces one RawItemInput per |
|---|---|---|
| `feed` | `fetchers/feed.ts`: GET with conditional headers (`If-None-Match`, `If-Modified-Since` from `Source.etag` and `Source.lastModified`), parse with feedsmith, map entries | feed entry, text = entry content or summary, stripped of HTML |
| `sitemap` | `fetchers/sitemap.ts`: GET sitemap or sitemap index, keep URLs matching the source's `include` glob, diff against known `RawItem.canonicalUrl`, fetch only new URLs, extract readable text with a Readability-style extractor | new URL |
| `html` | `fetchers/html.ts` looks up `Source.adapter` in `adapters/index.ts` and calls `adapter.fetch(source, http)` | whatever the adapter returns |
| `api` | same as `html` with a JSON-speaking adapter | same |
| `manual` | no-op; items arrive through `/admin/new` (M2.10) or `/submit` (M4.3) | never |

`http` is `HttpClient` in `src/http.ts`, an undici `Dispatcher`-backed wrapper with: one
request per second per host (or the host's `Crawl-delay` when longer), a 20s timeout, 3
retries with jitter on 5xx and network errors (timeouts included), no retry on 4xx, a fixed
`User-Agent: devspot-bot/0.1 (+https://github.com/majuyi/devspot)` (the contact URL becomes
`https://<site>/about#bot` when the site ships in M2.12), and `robots.txt` checked and cached
per host for 24 hours, matched against the `devspot-bot` group. Per RFC 9309, a 4xx
`robots.txt` means no rules and a 5xx or unreachable one means disallow everything. Redirects
are followed (5 hops) with `robots.txt` checked on every hop. A disallowed path raises
`RobotsDisallowed` and the run records it. `get` returns any status, so the feed fetcher can
read a 304; `text` and `json` throw `HttpStatusError` on non-2xx and `HttpRequestFailed` when
retries run out.

The feed fetcher (built in M1.3) takes the source's last `validators` (`etag`, `lastModified`)
and sends them as `If-None-Match` and `If-Modified-Since`. A 304 returns no items, the same
validators and `httpStatus: 304`; a 200 returns the response's validators for the caller to
store. feedsmith 2.x reads RSS 2.0, Atom, RDF and JSON Feed. Per entry:

- `url`: the entry's link (Atom: the `alternate` link), else an RSS `guid` or Atom `id`
  that is itself an absolute http(s) URL. Entries without one are dropped.
- `text`: `content:encoded`, Atom `content` or JSON `content_html`, falling back to the
  summary or description, then the title. HTML becomes plain text with one blank line
  between blocks (paragraphs, headings), list items as `- ` lines and `<br>` as a newline,
  because the rules extractor reads "first paragraph" and "the block under a Requirements
  heading" from that structure. Scripts, styles and images are dropped. WordPress's "The
  post … appeared first on …" trailer is removed.
- `meta.links`: `{ text, href }` for every link in the content, resolved and deduplicated,
  for the `applyUrl` rule (`05` §2). A textless link that wraps only an image is dropped.
  `meta.categories`: the entry's categories or tags.
- `publishedAt`: `pubDate`, Atom `published` (else `updated`) or JSON `date_published`, as
  ISO 8601 UTC; an unparseable date is left out rather than guessed.

The sitemap fetcher (built in M1.4) reads a `<urlset>`, or a `<sitemapindex>` one level
down (at most 10 children; point the source at the child sitemap when an index is bigger).
It keeps URLs that match the source's `include` glob, matched against the whole URL (`*`
stays within a path segment, `**` crosses segments, `?` is one character), and drops those
in `knownUrls`, which the caller loads from the source's `RawItem.canonicalUrl` because
fetchers never read the database. It fetches the 20 newest by `<lastmod>`; the rest wait for
the next run. Each page goes through Readability (navigation, footers and asides removed
first; the whole body if Readability finds no article) and then the same HTML-to-text as
feeds, so `text` and `meta.links` have one shape. `meta.lastmod` keeps the sitemap date;
`publishedAt` is set only from the page's own published-time metadata. A page that returns
an HTTP error or that `robots.txt` disallows is skipped and named in `FetchResult.error`.

### Adapter contract

```ts
// packages/engine/src/adapters/<org-slug>.ts
import type { Adapter } from "../adapter";

const adapter: Adapter = {
  key: "hng",                                   // matches Source.adapter
  async fetch(source, http) {
    const html = await http.text(source.url);
    // ...cheerio...
    return [{ url, title, text, publishedAt, meta }];
  },
};
export default adapter;
```

Rules for adapters: return every currently listed item, do not filter by date, do not
extract structure beyond `title`, `text`, `publishedAt` and `meta`, do not import `db`, do
not call the LLM. One file per organization, or per hosted platform when many organizations
publish through the same one (`bamboohr` serves any BambooHR careers board; the registry
source's `url` names the company). A recorded fixture is part of the definition of done.

Built in M1.5. Each adapter is listed in `adapters/index.ts`, a static map, so a missing
import fails the build rather than a run. `fetchers/html.ts` checks every returned item
against `RawItemInput` and throws `AdapterOutputInvalid` naming the item and field; a
registry `adapter` with no entry throws `AdapterNotFound`. An adapter that cannot find what
it reads (no container, a changed API shape) throws `AdapterLayoutChanged` rather than
returning nothing, so `/status` shows a broken source instead of a quiet one. When the
listing gives more than a title, `text` is built from its fields; fields that change every
day (time left, registration counts) stay out of `text` so the content hash moves only when
the opportunity does.

An adapter that needs a request per item does what the sitemap fetcher does: it skips
`knownUrls` and fetches a capped number of new items per run. The devpost adapter lists open
and upcoming online hackathons, then opens at most 10 new ones for the deadline line (with
its time zone) and "Who can participate", country exclusions spelled out from the tooltip or
the modal that holds them.

The bamboohr adapter reads `https://<company>.bamboohr.com/careers/list`, asks the
source's filter, then opens at most 15 new roles per run at `/careers/<id>/detail` for the
description, department, employment type, location and posting date.

The workable adapter reads the public widget list
(`https://apply.workable.com/api/v1/widget/accounts/<company>`, which has departments,
countries and levels but no descriptions), asks the filter, then opens at most 15 new roles
per run at `/api/v2/accounts/<company>/jobs/<shortcode>` for the description, requirements,
benefits and on-site, hybrid or remote. It sets `meta.department`, `meta.country` and
`meta.level`.

The greenhouse adapter reads the public board API
(`https://boards-api.greenhouse.io/v1/boards/<board>/jobs`, titles and locations only), asks
the filter on title and on the country the location names last ("Remote, Lagos, Nigeria"),
then opens at most 15 new roles per run at `/jobs/<id>` for the description (escaped twice
by the API) and department. A stated `application_deadline` is written as a `Deadline:`
line. It sets `meta.department` and `meta.country`.

**Roles that leave the board (ADR 0018 E).** An adapter that reads a complete list may return
`{ items, listed }` instead of an array: `listed` is the URL of every role on the board now,
filtered, already known or over the cap included. The bamboohr, greenhouse and workable adapters do.
After a fetch with no error note, the run hands `listed` to the loader's `closeRemoved`: an
open row (`published` or `review`) from that source whose URL is not listed is closed with
reason `removed-from-listing`, and a row closed that way whose URL is listed again goes back
to the status it had before. Both write an `opportunity_events` row (actor `engine`). A
partial fetch says nothing about what has gone, so nothing closes. `source.finished` counts
`removed` and `reopened`. Careers boards rarely state a closing date, so this is how a filled
role leaves the site; verify (stage 6) cannot see it, since a removed role often redirects to
the board.

The zindi adapter reads `api.zindi.world/v1/competitions`, which lists open competitions
first and reports `open_count`, so it reads pages until it has them all (at most 5). Each new
one costs a request for its description pages and rules ("Who can compete"). Start, end and
entry-close instants are written as "13 December 2026, 12:00 UTC" so the rules read them
exactly; when entries close before the end, `Deadline:` is the entry close.

The bevy adapter reads a chapter page on a Bevy community site (gdg.community.dev). robots.txt
disallows `/api/`, so it reads the server-rendered `__NEXT_DATA__`: the chapter page lists up
to four upcoming events, and each new event's own page gives the venue, the end time and
whether it is virtual. A stated venue wins over the virtual flag, which Bevy sets on
in-person DevFests with external registration. The pages are 500 to 750 KB, over the
fixture body limit; they are kept gzipped.

The luma adapter reads a community's Luma calendar through its public listing
(`api.lu.ma/calendar/get-items?calendar_api_id=<cal-…>&period=future`; robots.txt disallows
only `/insights/`): each upcoming event's name, start and end, whether it is online, and its
venue. Each new event's page on luma.com gives the description, a ProseMirror document in
`__NEXT_DATA__`. The source's filter is asked by country first, so a global calendar can be
kept to Nigeria. Many Nigerian communities post from an organiser's personal calendar; that
calendar is the community's own page.

The mlh adapter reads a season page (mlh.com/seasons/<year>/events), which renders every
event as JSON in `<script data-page="app">`. MLH's own event pages have no description, so
items come from the listing alone: name, start and end in UTC, location, focus and diversity
focus. Only online (`digital`) and hybrid events are kept; in-person ones are campus events
abroad. The item URL is the event's own site. MLH states when an event runs, not when
registration closes, so the deadline is `unknown`.

The outreachy adapter reads `outreachy.org/apply/project-selection/`, one page about the
current round, and returns one item (as hng does). The timeline has two deadlines, and only
the initial application deadline is one a new applicant can meet: the final application is
open only to those whose initial application was approved. So the initial one becomes the
`Deadline:` line and the final one is written in words the rules do not read as a deadline;
otherwise a closed round would show the final date as open. The notice above the round
("Initial applications are closed") is kept, which verify also reads. A timeline without an
initial deadline throws `AdapterLayoutChanged`.

The google-accelerator adapter reads a Google for Startups Accelerator page
(`startup.google.com/programs/accelerator/<region>/`), one item per page; each round is
posted on the same page, and ADR 0019 reopens the row when a later one is. The visible
timeline puts each date before its label, so the dates come from its "Add to calendar"
links (`text` names the step, `dates` gives the day): "Applications Close" is the
`Deadline:` line, "Applications Open" and any other step keep their names. Only the page's
description and its sentence on how sessions run are kept, because the alumni list names
countries; when that sentence says remote and in-person, a `Location: Hybrid` line is
added. A page without a title throws `AdapterLayoutChanged`; one without a timeline (between
rounds) gives an item with no date.

### Item filter

A job board lists every role an employer has, and most are outside the audience (docs/00
§2: software, data, design and product, 0 to 2 years). A source can say which items it
keeps:

```yaml
filter:
  departments: [Engineering, Data Science]                 # optional
  titles: [engineer, developer, data scientist, designer]  # optional
  texts: [apply, deadline]                                 # optional
  countries: [NG]                                          # optional
  seniority: early                                         # default; or any
```

`departments` matches `meta.department` (set by the adapter) case-insensitively; `titles`
matches keywords as whole words in the title, case-insensitively, as text rather than
patterns. With either set, an item is kept when its department or its title matches; an
item with no department can still match by title. `texts` matches keywords the same way in
the item's text, for a blog whose calls to apply have no telling title (CcHub's "Turn your
creative talent into a paying business"); any of departments, titles and texts matching
keeps the item. An adapter asking before it fetches detail has no text yet, so a `texts`
filter keeps the item at that point and decides after fetch. Employers file roles inconsistently
(Flutterwave lists "Data Scientist, Risk" under Risk), so titles usually do the work.
`countries` drops items whose `meta.country` (ISO alpha-2, set by the adapter) is not listed
and keeps items that state no country; employers post one role per country, and the launch
is Nigeria only (ADR 0011). `seniority: early` drops an item whose title, or level when the
board states one (`meta.level`, such as Workable's "Mid-Senior level"), names Senior, Sr,
Lead, Principal, Head, Manager, Director, VP, Chief, Staff or Architect, unless the title or
level also names Intern, Graduate, Junior, Jr, Entry-level, Trainee, Associate or
Apprentice. `engine run` and `--dry-run` apply it right after fetch, before `--limit` and
dedupe, so a dropped item is never stored; the `source.finished` log line counts them as
`filtered`. Adapters still return every listed item, so fixtures stay complete, with one
exception: an adapter that spends a request per item reads `source.filter` and asks
`itemMatcher` before fetching detail, because a dropped role is never stored and would
otherwise use up the per-run cap on every run. The filter is
stored as `Source.filter` (JSON); a stored value that fails to parse fails the source
(`InvalidItemFilter`) rather than letting it run unfiltered.

### Stage 2 · Dedupe

- Canonicalize URL: lowercase host, strip `utm_*`, `fbclid`, `ref`, trailing slash, fragment;
  keep the query otherwise.
- `contentHash = sha256(normalize(text))` where normalize collapses whitespace and strips
  dates in "last updated" patterns.
- Upsert `RawItem` by `(sourceId, canonicalUrl)`: new → create; same hash → bump
  `lastSeenAt`, `seenCount`; different hash → update text and hash and mark changed.
- Output: new and changed items only. Unchanged items cost nothing downstream.

Built in M1.6: `src/dedupe.ts` (pure: `canonicalizeUrl`, `normalizeText`, `contentHash`) and
`src/raw-items.ts` (`upsertRawItems(db, sourceId, items)`, one transaction per batch).
Tracking parameters are matched case-insensitively (`utm_*`, `fbclid`, `ref`; not
`referrer`), and the rest of the query is kept byte for byte, order included. Items in one
batch that share a canonical URL collapse to the first. "Last updated" means the labels
*last updated*, *last modified*, *last reviewed*, *updated on* and *page updated* followed
by a date within 30 characters; a deadline sentence is never touched. On a changed hash,
title, text, meta and `publishedAt` are all replaced; on the same hash, none of them are,
even if the title moved. The result is `{ found, fresh: [{ status, rawItem }], unchanged }`,
which M1.10 turns into `FetchRun.nFound`, `nNew` and `nChanged`. The sitemap fetcher
canonicalizes sitemap URLs before checking them against `knownUrls`, which hold canonical
URLs.

### Stage 3 · Extract

See `docs/05-extraction-spec.md`. Rules always run. LLM runs when `EXTRACTION_LLM=1` and the
budget allows. Output is an `OpportunityDraft` with `fieldConfidence`.

### Stage 4 · Validate

`OpportunityInput.safeParse` with the organization context merged in. Failures are logged
with the field path and counted on the run; they never throw. A draft with no `kind` or
`locationMode` passes and goes to review (decided 2026-11-01): a real opportunity the rules
could not place must reach a person, because its raw item is not retried until the page
changes.

### Stage 5 · Load

- Compute `identityKey = slugify(org.slug + " " + normalizeTitle(title) + " " + cycleYear)`,
  where `normalizeTitle` strips years, cohort numbers and punctuation, and `cycleYear` is the
  year of `deadlineAt ?? startsAt ?? firstSeenAt`.
- If an `Opportunity` with the same `canonicalUrl` exists: update mutable fields (title, kind,
  dates, location, requirements, summary, tags, extracted, confidence) unless `reviewedAt` is set, in
  which case only `lastVerifiedAt` changes. Reviewed rows are never overwritten by the machine.
- Else if one with the same `identityKey` exists: create with `duplicateOfId` pointing at it
  and `status = review` (a reviewer decides).
- Else create. Status is `published` when invariant 3 in `docs/03-data-model.md` holds,
  otherwise `review`.
- Slug generation as in the product spec. Collisions get a 4-char suffix. `slugify`,
  `normalizeTitle`, `identityKey` and `baseSlug` live in `@devspot/schema` and `uniqueSlug` in
  `@devspot/db`, so `/admin/new` computes the same keys for a hand-entered item.

Built in M1.8: `src/validate.ts` (`validateDraft`) and `src/load.ts` (`load`, the only writer
of `Opportunity`). `normalizeTitle` drops years, numbered cohorts, batches, seasons, editions,
classes and intakes, and a trailing number; two cycles in one year therefore share an
`identityKey` and the later one waits for a reviewer. `identityKey` and `slug` are set once.
A second row with the same key points at the earliest original, so duplicates never chain.
On an update, an unreviewed row also gets `lastVerifiedAt`, fields the page no longer states
are cleared, and status moves between `review` and `published` so invariant 3 holds for the
row's life; `closed` never reopens (except a role closed as `removed-from-listing` that its
board lists again, above, and a new round on the same page, below) and a duplicate stays in
`review`. A listing already more
than 24 hours past its date (invariant 7) is created or moved to `closed` with reason
`date-passed`, never published; reviewed rows are left to the maintainer. Rules alone publish only
with `deadlineAt` or `startsAt`, so a rolling item goes to review, with one exception: an
employer's job or internship with no deadline stated (ADR 0018 E; the run passes the
organization's category to the loader as `orgCategory`). The title part of a slug is
cut to 60 characters at a word; the collision suffix comes from the URL.
- A changed page that changes the stated deadline writes an `opportunity_events` row (actor
  `engine`, action `deadlineChanged`, `{ deadlineAt: { from, to } }`) in the same
  transaction as the update. When one date became another, `previousDeadlineAt` and
  `deadlineChangedAt` are set, which the public pages show as "Deadline moved". A deadline
  newly stated or removed is recorded but is not a move.
- A reviewed row keeps the maintainer's deadline. When its page states a different date,
  the loader sets `sourceDeadlineAt` and records the event once, which lists the row in the
  admin review tab while it stays live; when the page agrees again, the flag is cleared. A
  page that states no deadline is not taken as a change on a reviewed row.
- A new round on the same page (ADR 0019): an unreviewed row closed `date-passed` whose
  page now states a deadline (or, with none, a start) later than the stored one (or the
  row stores none, when the page showed no dates between rounds) and not over reopens. Its status comes from the publish rule as for a new item, `statusReason`,
  `closedAt` and the "moved" columns are cleared, `publishedAt` becomes now when it
  publishes, and one event (`published` or `edited`, note "A new round on the same page.")
  keeps the earlier round's dates. Rows a maintainer reviewed, closed or rejected, copies
  and roles closed `removed-from-listing` are left alone.

### Stage 6 · Verify (command `engine verify`)

For published opportunities where `deadlineAt` is within the next 3 days or passed within the
last 14, or `lastVerifiedAt` is older than 7 days: re-fetch `canonicalUrl`. Mark `closed` when
the response is 404 or 410, when the text matches a closed-signal list ("applications are
closed", "registration has ended", "no longer accepting"), or when `deadlineAt`/`endsAt` is
more than 24 hours in the past. Otherwise set `lastVerifiedAt`. Never reopen automatically.

Built in M1.9: `src/verify.ts`, writing through `applyVerification` in `src/load.ts`. Invariant
7 is checked first, with no request, and the pass also picks up any older past date. An event
is over at `endsAt`, else `startsAt`, else `deadlineAt`, so a one-day meetup closes; anything
else at `deadlineAt`, else `endsAt`. Reviewed rows close too: a past date is not the machine's
opinion. Any other non-2xx, a network failure or a `robots.txt` refusal changes nothing and is
counted as unreachable. Closing records the reason in `statusReason`. Rows waiting in review
close on the same rule, from their dates alone and with no request, so the review queue holds
only items that are still live (counted as `closedInReview`).

### Stage 7 · Health

After each run, per source:

- `consecutiveErrors`: reset on ok, else increment.
- `consecutiveEmpty`: reset when `nNew > 0`, else increment.
- `baselineWeeklyYield = 0.8 * previous + 0.2 * (nNew scaled to a week)` once a source is
  past `new`.
- **State** (computed, shown on `/status`): `healthy` if ok and (yielded in 30 days or baseline
  under 0.5/week); `stale` if `consecutiveEmpty >= 24` (two days at the two-hourly
  schedule) and baseline over 1/week; `erroring` if `consecutiveErrors >= 9`; `new` if fewer
  than 12 runs. The counts were 8, 3 and 4 at a six-hourly schedule and were tripled with it
  (2026-11-20): GitHub starts only about half the scheduled runs, so in practice an alert
  still comes after about a day and a half of failure, as before.
- Alerts: the run's summary lists every `stale` and `erroring` source. In Actions, the job
  fails (exit 1) when a source turns `erroring`, so the maintainer gets an email.

Built in M1.9: `health` and `runSummary` in `src/health.ts`; `sourceHealth` in
`packages/schema` because `/status` needs it too. States are checked worst first, so `erroring`
beats `new`, as a source failing from its first run must. A source that fits none of the rules
above (one or two errors, or a quiet spell short of `stale`) is `healthy`. One run scales to a
week as `nNew * 84`, the two-hourly schedule. A failed run counts as empty but leaves the baseline
alone.

## 2. CLI

```
pnpm engine run [--source <key>] [--org <slug>] [--dry-run] [--llm] [--limit N]
pnpm engine verify [--all]
pnpm engine reextract [--source <key>] [--dry-run]   # re-score stored items with today's rules
pnpm engine health
pnpm engine snapshot --out <dir>
pnpm engine record --source <key>          # record fixture from the live network
pnpm engine replay --source <key>          # run fetch+extract against the fixture, print diff
pnpm engine registry:check                 # validate all YAML, report feeds found on watch pages
pnpm engine eval                           # score the rules extractor on the labelled eval set
```

`--dry-run` prints drafts and skips the loader. All commands log JSON lines to stdout and a
human summary to stderr.

Built in M1.10: `src/run.ts` and `src/dry-run.ts`. `run` syncs the registry, then takes each
enabled source in turn; a failure is written to its `FetchRun` and the next source starts.
The exit code is 1 only on the run a source turns `erroring`, not on every run after.
`--limit N` is items per source, cut before dedupe so nothing is stored unread. `--dry-run`
reads the registry, needs no database and sees every item as new. A source whose adapter is
not written yet is skipped and logged, because it would otherwise fail the job for good.
`geocode` (M4.1, ADR 0021, `src/geocode.ts`) runs after each engine run and pins in-person
items in review or published that name a venue and a city. It asks Nominatim under its
usage policy (one request a second, our User-Agent, every answer kept; `USAGE_POLICY_ORIGINS`
in `src/http.ts` is the one exception to robots.txt): the venue and address together, then
each alone, with the city added. A venue that only repeats the city ("Kano") is not asked:
its pin would be the city's centre. An answer is used only when it is a street or finer
(place rank 26+), within 30 km of the item's city, and named in the page's own words (every
word of the place found is in the venue or address asked about); otherwise the item is
stored `unfound` and not asked again until its venue changes. An address another item has
an answer for is not asked again. The loader clears the engine's answer when a page names
another venue; a maintainer's pin (`manual`) is never replaced or cleared. At most 20 new
addresses a run. On production's 8 in-person venues (2026-11-28) it placed 4, each on the
street the page names, refused 1 wrong match (another university in Osogbo), and asked
nothing for 2 that only name their city.

`--llm` arrives with the LLM extractor. `snapshot` (M4.4, `src/snapshot.ts`) needs `SITE_URL`
and writes the files of `06` §5 with the API's own DTO mappers, which live in `@devspot/db`
so the two cannot drift. An item stored by
dedupe that then fails validation or loading is logged, and waits for its page to change.

`reextract` (M3.5, `src/reextract.ts`) runs extract, validate and load again over the text
already in `RawItem`, fetching nothing: dedupe only passes new or changed pages on, so rows
scored by older rules keep their old scores until their page changes. It skips rows the loader
leaves to people (reviewed, rejected, closed, flagged as a copy) and loads raw items with no
row yet. Year-less dates resolve against `firstSeenAt`, as they did on the run that stored the
item; the loader's clock is now, so a listing already over closes. `--dry-run` writes nothing
and prints each status the pass would change, with totals. It shares the loader's status
decision (`statusFor`), so the preview and the write cannot disagree. Run it after a rules
change that should reach stored items, from the Engine workflow's `task` input
(`reextract-preview`, then `reextract`).

## 3. Record and replay fixtures

Copied from CLIST's design.

- `pnpm engine record --source hng/site` runs the fetcher with an `HttpClient` whose
  `onExchange` hook captures every response (robots.txt included) and writes
  `packages/engine/test/fixtures/hng__site/http.json.gz` (`GET <url>` → status, headers,
  body, in order) and `expected.json` (the validated `RawItemInput[]`; the rules extractor's
  `OpportunityDraft[]` joins it in M1.7). Sources are read from the registry YAML, so no
  database is needed.
- Recording drops `Set-Cookie`, `Cookie` and `Authorization` headers, masks any other header
  value matching a credential pattern (`CREDENTIAL_PATTERNS` in `src/fixtures/record.ts`:
  bearer tokens, `api_key=`-style pairs, AWS, GitHub and Anthropic keys, JWTs), and refuses
  to write anything if a body matches, throwing `FixtureContainsCredential` with the URL and
  offset.
- Tests construct `http` from a `ReplayDispatcher` over the fixture. A request with no
  recorded key throws `UnexpectedNetworkAccess` (never retried, never mistaken for an
  unreachable robots.txt). The engine's vitest `setupFiles` installs `NoNetworkDispatcher`
  as undici's global dispatcher, so even a stray `fetch()` fails; nothing can reach the
  network. A source with no fixture throws `FixtureMissing`.
- `pnpm engine replay --source <key>` prints a unified diff of actual vs expected and exits 1
  on difference. `--update` rewrites `expected.json` after a human looks at the diff.
- Fixture size: keep bodies under 300 KB each; truncate HTML after the relevant container in
  the adapter's `fetch` before recording where possible.
- Every `Source` with kind `feed`, `sitemap`, `html` or `api` must have a fixture; a test
  enumerates the registry and fails for any missing one, and for any adapter in
  `adapters/index.ts` without one. Sources whose adapter is not written yet are named in
  that test, so the list only shrinks on purpose.

## 4. Scheduling (GitHub Actions)

`engine.yml`:

```yaml
on:
  # Every two hours comes from a pg_cron job that dispatches with trigger=pg_cron (09 §5);
  # this daily schedule is the backup. A gate job skips automatic runs within 90 minutes of
  # a successful one.
  schedule: [{ cron: "47 9 * * *" }]
  workflow_dispatch:
    inputs: { source: { type: string, required: false }, trigger: { type: string, required: false } }
concurrency: { group: engine, cancel-in-progress: false }
jobs:
  run:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - checkout; setup-node 22 with pnpm cache; corepack enable; pnpm install --frozen-lockfile
      - run: pnpm turbo build --filter "@devspot/engine^..."   # schema dist, Prisma client
      - run: pnpm engine run ${{ inputs.source && format('--source {0}', inputs.source) }}   # syncs the registry first
        env: { DATABASE_URL: ${{ secrets.ENGINE_DATABASE_URL }}, EXTRACTION_LLM: ${{ vars.EXTRACTION_LLM }}, ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }} }
      - run: pnpm engine verify             # also after a failed run
      - run: curl -fsS -X POST "$SITE/api/revalidate" -H "x-revalidate-secret: $SECRET"   # from M2
      - upload-artifact: engine-log (the JSON lines)
```

The job exits non-zero when any source becomes `erroring`, which emails the maintainer.

## 5. Registry sync

`registry/organizations/<slug>.yaml`:

```yaml
slug: hng
name: HNG Tech
category: trainingProvider
homepageUrl: https://hng.tech
country: NG
city: lagos            # optional
description: >
  Africa's largest remote internship programme, running cohorts several times a year.
sources:
  - name: site
    kind: html
    url: https://hng.tech/internship
    adapter: hng
    cadence: quarterly
  - name: blog
    kind: feed
    url: https://blog.hng.tech/feed
    cadence: rolling
```

`pnpm db:sync-registry` validates every file with `validateRegistry` (the same check as
`pnpm registry:check`: `OrganizationYaml`, slug matches file name, no duplicates) and writes
nothing if any file fails, throwing `RegistryValidationError` with one `file: field: message`
line per problem. It then computes the file hash,
upserts `Organization` and `Source` by slug and key, disables sources removed from the file,
and never deletes rows (history stays). It runs at the start of `engine run` (`syncRegistry` in `@devspot/db/registry`) and in CI as a
check.

## 6. Observability

- Every run writes a `FetchRun` per source and a JSON summary line:
  `{ run: id, sources: n, ok: n, errors: n, new: n, changed: n, published: n, review: n, stale: [...], erroring: [...] }`.
- `/status` renders from `Source` and the latest `FetchRun`s.
- No external logging service in v1. Actions logs are retained 90 days.

## Acceptance

- [ ] `pnpm --filter @devspot/engine test` passes with the network disabled and covers every registry source with a fixture.
- [ ] `pnpm engine run --dry-run --source <any feed source>` prints drafts from the live network locally.
- [ ] Deleting a fixture makes the enumeration test fail with the source key in the message.
- [ ] A source whose URL returns 500 three runs in a row shows `erroring` on `/status` and fails the Actions job.
- [ ] Grep of `packages/engine/src/fetchers` and `src/adapters` for `@devspot/db` finds nothing.
