import { OpportunityKind } from "@devspot/schema";
import { triage } from "@/admin/actions";
import {
  listDuplicateGroups,
  listQueue,
  listSubmissions,
  organizationOptions,
  PAGE_SIZE,
  parseQueue,
  type QueueFilters,
  queueHref,
  STATUSES,
  TABS,
  type Tab,
  tabCounts,
  troubledSources,
} from "@/admin/data";
import { requireAdmin } from "@/admin/session";
import { buttonClass, StatusBadge } from "@/components/blocks";
import { REPO_URL } from "@/data/site";
import { KIND_LABEL } from "@/ui/kind";
import { registryPath, SOURCE_KIND_LABEL } from "@/ui/org";
import { ago } from "@/ui/status";
import { formatDate } from "@/ui/time";

const TAB_LABEL: Record<Tab, string> = {
  review: "In review",
  submissions: "Submissions",
  duplicates: "Duplicates",
  sources: "Sources erroring",
  all: "All",
};

const INPUT = "h-10 rounded-tile border border-line bg-surface px-2.5 text-[14px] text-fg";
const CELL = "border-t border-line px-2.5 py-2 text-left align-top";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * The review queue (docs/01 §4). The tab, search, filters and page are all in the URL, and
 * each item link carries that URL along, so an action returns to the same view.
 */
export default async function Queue({ searchParams }: Props) {
  await requireAdmin();
  const f = parseQueue(await searchParams);
  const now = new Date();
  const listed = f.tab === "review" || f.tab === "all";
  const [counts, list, submissions, orgs, groups, sources] = await Promise.all([
    tabCounts(),
    listed ? listQueue(f) : null,
    f.tab === "submissions" ? listSubmissions() : null,
    f.tab === "all" ? organizationOptions() : [],
    f.tab === "duplicates" ? listDuplicateGroups() : null,
    f.tab === "sources" ? troubledSources() : null,
  ]);
  const here = queueHref(f);
  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;
  const pageHref = (page: number) => queueHref({ ...f, page } satisfies QueueFilters);

  return (
    <main className="flex flex-col gap-4 pt-4">
      <h1 className="sr-only">Review queue</h1>
      <nav aria-label="Queues" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <a
            key={t}
            href={queueHref({ tab: t })}
            aria-current={t === f.tab ? "page" : undefined}
            className={`flex h-10 items-center gap-2 rounded-chip px-3.5 text-[13px] font-semibold no-underline ${
              t === f.tab ? "bg-fg text-bg" : "border border-line hover:bg-raise"
            }`}
          >
            {TAB_LABEL[t]}
            <span className="text-date text-[12px] opacity-75">{counts[t]}</span>
          </a>
        ))}
      </nav>

      {f.tab === "all" ? (
        // biome-ignore lint/a11y/useSemanticElements: <search> is not yet in every browser
        <form action="/admin" method="get" role="search" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="tab" value="all" />
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Title, organisation or URL
            <input name="q" type="search" defaultValue={f.q} className={`${INPUT} w-[260px]`} />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Status
            <select name="status" defaultValue={f.status ?? ""} className={INPUT}>
              <option value="">Any</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Kind
            <select name="kind" defaultValue={f.kind ?? ""} className={INPUT}>
              <option value="">Any</option>
              {OpportunityKind.options.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Organisation
            <select name="org" defaultValue={f.org ?? ""} className={`${INPUT} max-w-[220px]`}>
              <option value="">Any</option>
              {orgs.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={`${buttonClass("secondary")} h-10`}>
            Filter
          </button>
          {f.q || f.status || f.kind || f.org ? (
            <a
              href={queueHref({ tab: "all" })}
              className="flex h-10 items-center text-[13px] underline"
            >
              Clear
            </a>
          ) : null}
        </form>
      ) : null}

      {list ? (
        <>
          <p className="m-0 text-[13px] text-muted" aria-live="polite">
            {list.total.toLocaleString("en-GB")} {list.total === 1 ? "item" : "items"}
            {f.tab === "review" ? ", least sure first" : ", last changed first"}
            {pages > 1 ? ` · page ${f.page} of ${pages}` : ""}
          </p>
          {list.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse border-b border-line text-[13px]">
                <caption className="sr-only">{TAB_LABEL[f.tab]}</caption>
                <thead>
                  <tr className="text-[12px] text-muted">
                    {["Title", "Organisation", "Kind", "Status", "Sure", "Date", "Changed"].map(
                      (h) => (
                        <th key={h} scope="col" className="px-2.5 py-2 text-left font-medium">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map((r) => {
                    const date = r.kind === "event" ? r.startsAt : r.deadlineAt;
                    return (
                      <tr key={r.id} className="hover:bg-raise">
                        <th scope="row" className={`${CELL} max-w-[340px] font-medium`}>
                          <a
                            href={`/admin/o/${r.id}?back=${encodeURIComponent(here)}`}
                            className="underline underline-offset-[3px]"
                          >
                            {r.title}
                          </a>
                        </th>
                        <td className={CELL}>{r.organization.name}</td>
                        <td className={CELL}>{r.kind ? KIND_LABEL[r.kind] : "Not set"}</td>
                        <td className={CELL}>
                          {r.status}
                          {r.sourceDeadlineAt ? (
                            <span className="block text-[12px] text-amber">
                              source deadline changed
                            </span>
                          ) : null}
                        </td>
                        <td className={`${CELL} text-date text-[13px]`}>
                          {r.confidence.toFixed(2)}
                        </td>
                        <td className={`${CELL} text-date text-[13px]`}>
                          {date ? formatDate(date, { time: true }) : r.deadlineKind}
                        </td>
                        <td className={`${CELL} text-date text-[13px]`}>
                          {ago(r.updatedAt.toISOString(), now)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-body m-0 text-muted">
              {f.tab === "review" ? "Nothing is waiting for review." : "Nothing matches."}
            </p>
          )}
          {pages > 1 ? (
            <nav aria-label="Pages" className="flex gap-3 text-[14px]">
              {f.page > 1 ? (
                <a href={pageHref(f.page - 1)} className="underline">
                  Previous
                </a>
              ) : null}
              {f.page < pages ? (
                <a href={pageHref(f.page + 1)} className="underline">
                  Next
                </a>
              ) : null}
            </nav>
          ) : null}
        </>
      ) : null}

      {groups ? (
        groups.length ? (
          <div className="flex flex-col gap-5">
            <p className="m-0 text-[13px] text-muted">
              Items that share an identity key: same organisation, the same title once years and
              cohort numbers are taken out, the same year. Open the copy and use "Mark duplicate
              of", or leave both if they are different opportunities.
            </p>
            {groups.map((g) => (
              <section key={g.key} aria-label={`Identity key ${g.key}`} className="flex flex-col">
                <h2 className="text-date m-0 border-b border-line pb-1.5 text-[12px] font-normal text-muted">
                  {g.key}
                </h2>
                <ul className="m-0 list-none p-0 text-[13px]">
                  {g.rows.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-baseline gap-x-3 border-b border-line py-2"
                    >
                      <a
                        href={`/admin/o/${r.id}?back=${encodeURIComponent(here)}`}
                        className="font-medium underline underline-offset-[3px]"
                      >
                        {r.title}
                      </a>
                      <span className="text-muted">
                        {r.organization.name} · {r.status} · {r.canonicalUrl}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="text-body m-0 text-muted">No two live items share an identity key.</p>
        )
      ) : null}

      {sources ? (
        sources.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse border-b border-line text-[13px]">
              <caption className="sr-only">Sources erroring or stale</caption>
              <thead>
                <tr className="text-[12px] text-muted">
                  {[
                    "Source",
                    "State",
                    "Failed in a row",
                    "Empty in a row",
                    "Last good read",
                    "Last error",
                  ].map((h) => (
                    <th key={h} scope="col" className="px-2.5 py-2 text-left font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sources.map((s) => {
                  const last = s.fetchRuns[0];
                  return (
                    <tr key={s.key}>
                      <th scope="row" className={`${CELL} font-medium`}>
                        <span className="flex flex-col gap-0.5">
                          <a
                            href={`${REPO_URL}/blob/main/${registryPath(s.organization.slug)}`}
                            target="_blank"
                            rel="noopener"
                            className="underline underline-offset-[3px]"
                          >
                            {s.organization.name}
                          </a>
                          <span className="text-date text-[12px] font-normal text-muted">
                            {s.key} · {SOURCE_KIND_LABEL[s.kind]}
                          </span>
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noopener"
                            className="text-date text-[12px] font-normal break-all text-muted underline"
                          >
                            {s.url}
                          </a>
                        </span>
                      </th>
                      <td className={CELL}>
                        <StatusBadge state={s.health} />
                      </td>
                      <td className={`${CELL} text-date text-[13px]`}>{s.consecutiveErrors}</td>
                      <td className={`${CELL} text-date text-[13px]`}>{s.consecutiveEmpty}</td>
                      <td className={`${CELL} text-date text-[13px]`}>
                        {s.lastOkAt ? ago(s.lastOkAt.toISOString(), now) : "never"}
                      </td>
                      <td className={`${CELL} max-w-[320px] break-words`}>
                        {last
                          ? `${last.httpStatus ? `HTTP ${last.httpStatus}. ` : ""}${(last.error ?? "No message.").slice(0, 300)} (${ago(last.startedAt.toISOString(), now)})`
                          : "No failed read on record"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-body m-0 text-muted">No source is erroring or stale.</p>
        )
      ) : null}

      {submissions ? (
        submissions.length ? (
          <ul className="m-0 flex list-none flex-col border-y border-line p-0 text-[13px]">
            {submissions.map((s, i) => (
              <li
                key={s.id}
                className={`flex flex-col gap-1 py-2.5 ${i ? "border-t border-line" : ""}`}
              >
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener"
                  className="text-date text-[13px] break-all underline"
                >
                  {s.url}
                </a>
                {s.note ? <span className="whitespace-pre-line">{s.note}</span> : null}
                <span className="text-muted">
                  {s.channel} · {ago(s.receivedAt.toISOString(), now)}
                  {s.senderHint ? ` · from "${s.senderHint}"` : null}
                </span>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={`/admin/new?${new URLSearchParams({ url: s.url, submission: s.id }).toString()}`}
                    className={`${buttonClass("primary")} h-9 text-[13px]`}
                  >
                    Create from this
                  </a>
                  {(
                    [
                      ["reject", "Not an opportunity"],
                      ["duplicate", "Already listed"],
                    ] as const
                  ).map(([outcome, label]) => (
                    <form key={outcome} action={triage}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="outcome" value={outcome} />
                      <input type="hidden" name="back" value={here} />
                      <button
                        type="submit"
                        className={`${buttonClass("secondary")} h-9 text-[13px]`}
                      >
                        {label}
                      </button>
                    </form>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body m-0 text-muted">
            No new submissions. Pages sent through /submit wait here.
          </p>
        )
      ) : null}
    </main>
  );
}
