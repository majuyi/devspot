import { findCity, type OpportunityDto } from "@devspot/schema";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ListEnding } from "@/components/blocks";
import { EventsMap } from "@/components/events-map";
import { PlacePill } from "@/components/filters";
import { BandHeader } from "@/components/headers";
import { NigeriaMap } from "@/components/nigeria-map";
import { RowList } from "@/components/row-list";
import { OpportunityRow } from "@/components/rows";
import { InvalidCursor } from "@/data/cursor";
import { countEvents, eventPlaces, listEvents } from "@/data/events";
import {
  calendarHref,
  EVENT_WINDOWS,
  type EventWindow,
  eventDayLabel,
  eventsHref,
  parseCalendarParams,
  parseEventWindow,
} from "@/ui/calendar";
import { MAP_HEIGHT, MAP_WIDTH, PILL_HEIGHT, placePills, project } from "@/ui/map";
import { watDay } from "@/ui/time";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const cityName = (slug: string) => findCity(slug)?.name ?? slug;
const plural = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "event" : "events"}`;
const pct = (v: number, of: number) => `${((100 * v) / of).toFixed(2)}%`;

const WINDOW_LABEL: Record<EventWindow | "all", string> = {
  week: "This week",
  month: "This month",
  all: "All dates",
};

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  const p = parseCalendarParams(sp, new Date());
  return {
    title: p.city ? `Events in ${cityName(p.city)}` : "Events",
    description: "Upcoming tech events in Nigeria and online, by start date.",
    alternates: { canonical: eventsHref({ city: p.city, tags: p.tags }) },
    robots: sp.cursor || sp.when ? { index: false, follow: true } : undefined,
  };
}

/**
 * `/events` (docs/01 §3, board "Events map", M4.2): the map band, then upcoming events by
 * start, a band per day. The URL is the whole state and every control is a link; the map's
 * outline, dots and city pills are drawn here, and only zooming in loads a tile map.
 */
export default async function Events({ searchParams }: Props) {
  const sp = await searchParams;
  const now = new Date();
  const p = parseCalendarParams(sp, now);
  const when = parseEventWindow(sp.when);
  const cursor = (Array.isArray(sp.cursor) ? sp.cursor[0] : sp.cursor) || undefined;
  const to = when
    ? new Date(now.getTime() + EVENT_WINDOWS[when] * 86_400_000).toISOString()
    : undefined;
  const filters = { city: p.city, tags: p.tags.length ? p.tags : undefined, to };

  const [list, total, all, map] = await Promise.all([
    listEvents({ ...filters, cursor }, { now }).catch((e: unknown) => {
      if (e instanceof InvalidCursor) return null;
      throw e;
    }),
    countEvents(filters, { now }),
    p.city ? countEvents({ ...filters, city: undefined }, { now }) : null,
    eventPlaces({ now, to }),
  ]);
  if (!list) redirect(eventsHref({ city: p.city, tags: p.tags, when }));

  const serverNow = now.toISOString();
  const today = watDay(now);
  // An event that started before today is under way; those share one band.
  const dayOf = (o: OpportunityDto) => Math.max(today - 1, watDay(new Date(o.startsAt ?? now)));
  let previous: number | undefined;

  const here = { city: p.city, tags: p.tags, when };
  const { placed, overflow } = placePills(
    map.places.flatMap((c) => {
      const place = findCity(c.city);
      return place ? [{ ...c, name: place.name, ...project(place.lat, place.lng) }] : [];
    }),
  );
  const toggle = (city: string) =>
    eventsHref({ ...here, city: city === p.city ? undefined : (city as typeof p.city) });
  const extra = [
    ...overflow,
    // A city chosen in the URL that has nothing on the map still gets its pill, selected.
    ...(p.city && !map.places.some((c) => c.city === p.city) ? [{ city: p.city, count: 0 }] : []),
  ];

  const outline = (
    <div className="relative mx-auto aspect-[320/284] w-full max-w-[320px] lg:max-w-[480px]">
      <NigeriaMap
        places={map.places.map((c) => ({
          city: c.city,
          count: c.count,
          tone: c.soon ? "amber" : "none",
        }))}
        className="absolute inset-0 size-full"
      />
      {placed.map((c) => (
        <Link
          key={c.city}
          href={toggle(c.city)}
          aria-current={c.city === p.city ? "true" : undefined}
          style={{
            left: pct(c.left, MAP_WIDTH),
            top: pct(c.top, MAP_HEIGHT),
            height: PILL_HEIGHT,
          }}
          className={`absolute flex items-center gap-1.5 whitespace-nowrap rounded-pill border pr-[11px] pl-[9px] text-[12.5px] font-medium no-underline ${
            c.city === p.city
              ? "border-fg bg-fg text-bg"
              : "border-line bg-surface text-fg hover:bg-raise"
          }`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full ${c.soon ? "bg-amber" : "bg-muted"}`}
          />
          {c.name}
          <span className="text-date text-[12.5px] opacity-75">
            <span className="sr-only">, </span>
            {c.count}
            <span className="sr-only"> {c.count === 1 ? "event" : "events"}</span>
          </span>
        </Link>
      ))}
    </div>
  );

  return (
    <main className="mx-auto max-w-content lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,560px)] lg:gap-6 lg:px-6 lg:pt-5">
      <section
        aria-label="Events by city"
        className="flex flex-col gap-2.5 bg-sea px-5 pt-3 pb-10 lg:sticky lg:top-4 lg:self-start lg:rounded-sheet lg:p-5"
      >
        <nav aria-label="Dates" className="flex gap-2">
          {(["week", "month", "all"] as const).map((w) => {
            const selected = (when ?? "all") === w;
            return (
              <Link
                key={w}
                href={eventsHref({ ...here, when: w === "all" ? undefined : w, cursor: undefined })}
                aria-current={selected ? "true" : undefined}
                className={`flex h-9 items-center rounded-pill border px-3 text-[13px] no-underline ${
                  selected
                    ? "border-fg bg-fg font-semibold text-bg"
                    : "border-line bg-surface font-medium text-fg"
                }`}
              >
                {WINDOW_LABEL[w]}
              </Link>
            );
          })}
        </nav>
        <EventsMap outline={outline} events={map.events} city={p.city} />
        {extra.length ? (
          <nav aria-label="More places" className="flex flex-wrap gap-2">
            {extra.map((c) => (
              <PlacePill
                key={c.city}
                name={cityName(c.city)}
                count={c.count}
                href={toggle(c.city)}
                selected={c.city === p.city}
                noun={c.count === 1 ? "event" : "events"}
              />
            ))}
          </nav>
        ) : null}
        <p className="m-0 text-[12px] text-muted">
          Online events are not on the map; they are in the list.
        </p>
      </section>

      <div className="relative -mt-5 rounded-t-sheet border-t border-line bg-bg lg:mt-0 lg:rounded-none lg:border-0">
        <div className="flex items-baseline justify-between gap-3 px-4 pt-5 pb-1">
          <h1 className="text-page-title m-0">
            {p.city ? `${cityName(p.city)} · ${plural(total)}` : plural(total)}
          </h1>
          {p.city && all !== null ? (
            <Link
              href={eventsHref({ tags: p.tags, when }) as Route}
              className="shrink-0 text-[13px] text-muted"
            >
              Show all {all.toLocaleString("en-GB")}
            </Link>
          ) : null}
        </div>
        <p className="m-0 px-4 pb-3 text-[13px] text-muted" aria-live="polite">
          {[
            p.city ? "Upcoming here, nationwide and online" : "Upcoming",
            ...(when ? [WINDOW_LABEL[when].toLowerCase()] : []),
            ...(p.tags.length ? [`tagged ${p.tags.join(", ")}`] : []),
          ].join(" · ")}
        </p>

        {list.items.length ? (
          <>
            <p className="m-0 px-4 py-3 text-[13px] text-muted">Sorted by starting soonest</p>
            <RowList>
              {list.items.map((item) => {
                const day = dayOf(item);
                const band = day === previous ? null : eventDayLabel(day, now);
                previous = day;
                return (
                  <div key={item.slug} className="contents">
                    {band ? (
                      <BandHeader
                        label={band.label}
                        tone={day - today <= 7 ? "amber" : "none"}
                        range={day < today ? undefined : band.date}
                      />
                    ) : null}
                    <OpportunityRow item={item} serverNow={serverNow} />
                  </div>
                );
              })}
              {list.nextCursor ? (
                <ListEnding href={eventsHref({ ...here, cursor: list.nextCursor })} strong>
                  Next page
                </ListEnding>
              ) : null}
            </RowList>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2.5 px-4 pt-9 pb-3">
              <h2 className="m-0 text-[18px] leading-6 font-semibold tracking-[-0.02em]">
                {p.city
                  ? `No upcoming events in ${cityName(p.city)} right now`
                  : "No upcoming events right now"}
              </h2>
              <p className="text-body m-0 text-muted">
                We read every source again within six hours. Anything new will appear here.
              </p>
            </div>
            <div className="mt-3">
              <RowList>
                {p.city || p.tags.length || when ? (
                  <ListEnding href={eventsHref()} strong>
                    Events in every place
                  </ListEnding>
                ) : (
                  <ListEnding href="/opportunities" strong>
                    Everything open
                  </ListEnding>
                )}
              </RowList>
            </div>
          </>
        )}

        <p className="m-0 px-4 pt-4 pb-8 text-[12px] text-faint">
          {list.items.length
            ? `Showing ${list.items.length >= total ? `all ${total}` : `${cursor ? "the next " : ""}${list.items.length} of ${total}`}. `
            : null}
          <Link
            href={calendarHref({ kinds: ["event"], city: p.city, tags: p.tags }, now, "#subscribe")}
            className="underline underline-offset-2"
          >
            Get these in your calendar
          </Link>
          {cursor ? (
            <>
              {" · "}
              <Link href={eventsHref(here)} className="underline underline-offset-2">
                Back to the first page
              </Link>
            </>
          ) : null}
        </p>
      </div>
    </main>
  );
}
