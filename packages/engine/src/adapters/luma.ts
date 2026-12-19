import type { RawItemInput } from "@devspot/schema";
import { load } from "cheerio";
import { z } from "zod";
import { type Adapter, AdapterLayoutChanged } from "../adapter.js";
import { canonicalizeUrl } from "../dedupe.js";
import { utcLine } from "../fetchers/util.js";
import { itemMatcher } from "../filter.js";
import { type HttpClient, HttpStatusError, RobotsDisallowed } from "../http.js";

const EVENT_ORIGIN = "https://luma.com";

const Geo = z.object({
  address: z.string().nullish(),
  full_address: z.string().nullish(),
  city: z.string().nullish(),
  country_code: z.string().nullish(),
});
const Listing = z.object({
  entries: z.array(
    z.object({
      event: z.object({
        name: z.string(),
        url: z.string(),
        start_at: z.string().nullish(),
        end_at: z.string().nullish(),
        location_type: z.string().nullish(),
        geo_address_info: Geo.nullish(),
      }),
    }),
  ),
});
type Listed = z.infer<typeof Listing>["entries"][number]["event"];

/** A ProseMirror node, as Luma stores an event's description. */
type Doc = { type?: string; text?: string; content?: Doc[] };
const DocNode: z.ZodType<Doc> = z.lazy(() =>
  z.object({
    type: z.string().optional(),
    text: z.string().optional(),
    content: z.array(DocNode).optional(),
  }),
);
const EventProps = z.object({
  props: z.object({
    pageProps: z.object({
      initialData: z.object({ data: z.object({ description_mirror: DocNode.nullish() }) }),
    }),
  }),
});

/**
 * A community's calendar on Luma. The registry `url` is the calendar's public listing,
 * `https://api.lu.ma/calendar/get-items?calendar_api_id=<cal-…>&period=future`: each upcoming
 * event's name, dates, whether it is in person, and its venue. Each new event then costs one
 * request for its own page on luma.com, whose `__NEXT_DATA__` holds the description. Asks the
 * source's filter first (by country), so a global calendar can be kept to Nigeria.
 */
const adapter = {
  key: "luma",
  async fetch(source, http) {
    const parsed = Listing.safeParse(await http.json(source.url));
    if (!parsed.success)
      throw new AdapterLayoutChanged("luma", source.url, parsed.error.issues[0]?.message ?? "");
    const known = source.knownUrls ?? new Set<string>();
    const keep = itemMatcher(source.filter);
    const items: RawItemInput[] = [];
    for (const { event } of parsed.data.entries) {
      const url = `${EVENT_ORIGIN}/${encodeURIComponent(event.url)}`;
      if (known.has(canonicalizeUrl(url))) continue;
      const country = event.geo_address_info?.country_code ?? undefined;
      if (!keep({ title: event.name, ...(country ? { country } : {}) })) continue;
      const about = await description(url, http);
      if (about !== undefined) items.push(toItem(url, event, about));
    }
    return items;
  },
} satisfies Adapter;

/** The event page's description as text; undefined when the page is gone, to retry next run. */
async function description(url: string, http: HttpClient): Promise<string | undefined> {
  let html: string;
  try {
    html = await http.text(url, { accept: "text/html" });
  } catch (e) {
    if (e instanceof HttpStatusError || e instanceof RobotsDisallowed) return undefined;
    throw e;
  }
  const raw = load(html)("script#__NEXT_DATA__").text();
  if (!raw) throw new AdapterLayoutChanged("luma", url, "no __NEXT_DATA__ on the page");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new AdapterLayoutChanged("luma", url, "__NEXT_DATA__ is not JSON");
  }
  const parsed = EventProps.safeParse(data);
  if (!parsed.success)
    throw new AdapterLayoutChanged("luma", url, parsed.error.issues[0]?.message ?? "");
  return docText(parsed.data.props.pageProps.initialData.data.description_mirror ?? {});
}

/** Block nodes become lines; text nodes join within them. Luma pads text with zero-width spaces. */
function docText(node: Doc): string {
  if (node.text !== undefined) return node.text;
  const parts = (node.content ?? []).map(docText);
  const inline = node.type === "paragraph" || node.type === "heading";
  return (inline ? parts.join("") : parts.join("\n"))
    .replace(/\u200b|\u200c|\u200d|\ufeff/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const clean = (s: string | null | undefined) => s?.replace(/\s+/g, " ").trim() || undefined;

function toItem(url: string, e: Listed, about: string): RawItemInput {
  const title = clean(e.name) ?? url;
  const geo = e.geo_address_info;
  // An address shown only to registered guests leaves the city: still in person, still placed.
  const place = clean(geo?.full_address) ?? clean(geo?.address) ?? clean(geo?.city);
  const location = e.location_type === "online" ? "Online" : place;
  const facts = [
    utcLine(e.start_at) && `Date: ${utcLine(e.start_at)}`,
    utcLine(e.end_at) && `Ends: ${utcLine(e.end_at)}`,
    location && `Location: ${location}`,
  ].filter(Boolean);
  const text = [facts.join("\n"), about].filter(Boolean).join("\n\n") || title;
  return { url, title: title.slice(0, 300), text };
}

export default adapter;
