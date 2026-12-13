import type { PrismaClient } from "@devspot/db";
import { CITIES, type City } from "@devspot/schema";
import { z } from "zod";
import { type HttpClient, HttpStatusError } from "./http.js";
import { applyGeocode, type GeoResult } from "./load.js";

/**
 * Nominatim's public search (ADR 0021), called under its usage policy
 * (operations.osmfoundation.org/policies/nominatim): at most one request a second (the HTTP
 * client's per-host gap), our User-Agent, each address looked up once and the answer kept,
 * no bulk use. Where its results are shown, the map credits OpenStreetMap.
 */
export const NOMINATIM = "https://nominatim.openstreetmap.org/search";

/** A pin further than this from the city the item names is taken for a wrong match. */
export const MAX_KM = 30;

/**
 * Nominatim's place rank: 16 is a city, 26 a street, 30 a building. A result less precise
 * than a street is a district or the city itself, which would put a guess on the map.
 */
export const MIN_PLACE_RANK = 26;

/** Addresses looked up per run; the rest wait for the next. */
export const GEOCODE_LIMIT = 20;

const Hit = z.object({
  lat: z.coerce.number(),
  lon: z.coerce.number(),
  place_rank: z.coerce.number(),
  name: z.string().nullish(),
  display_name: z.string().optional(),
});
const Hits = z.array(Hit);
type Hit = z.infer<typeof Hit>;

export type Venue = {
  venueName: string | null;
  venueAddress: string | null;
  city: string | null;
  country: string | null;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The registry's city, when the item names one. */
const cityOf = (v: Venue): City | undefined => CITIES.find((c) => c.slug === v.city);

/** Words that only repeat the city (or its state), so they place nothing. */
function onlyTheCity(part: string, city: City): boolean {
  const p = norm(part);
  return !p || [city.name, city.state, ...city.aliases].some((n) => norm(n) === p);
}

/**
 * What to ask, most precise first: the venue and its address together, then each alone. None
 * when the item names no city (nothing to check a result against) or when its venue and
 * address only repeat the city ("Kano"): a pin there would be the city's centre, a guess.
 */
/** One question to Nominatim, and the words from the page it was built from. */
export type Query = { q: string; words: string };

export function queries(v: Venue): Query[] {
  const city = cityOf(v);
  if (!city) return [];
  const name = v.venueName?.trim() || "";
  const address = v.venueAddress?.trim() || "";
  const useful = [name, address].filter((p) => p && !onlyTheCity(p, city));
  if (!useful.length) return [];
  const where = `${city.name}, ${city.state}, Nigeria`;
  // The city is added unless the text already ends with it ("Airport Road, Benin City"); a
  // word inside a name ("Aba-Owerri Road") is not the city.
  const withCity = (text: string) =>
    onlyTheCity(text.split(",").at(-1) ?? "", city) ? `${text}, Nigeria` : `${text}, ${where}`;
  const out: Query[] = [{ q: withCity(useful.join(", ")), words: useful.join(" ") }];
  if (useful.length > 1) for (const part of useful) out.push({ q: withCity(part), words: part });
  return out.filter((x, i) => out.findIndex((y) => y.q === x.q) === i);
}

/** Great-circle distance in kilometres. */
export function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const SMALL = new Set(["of", "the", "and", "at", "in", "on"]);
const words = (s: string) =>
  norm(s)
    .split(" ")
    .filter((w) => w && !SMALL.has(w));

/**
 * A hit is used only when it is a street or finer, near the item's city, and named in the
 * page's own words: every word of the place Nominatim found is in the venue or address we
 * asked about. "Aba - Owerri Road" for "181 Aba-Owerri Road" is; "National Open University of
 * Nigeria" for "Osun State University" is not, whatever its distance (ADR 0021).
 */
export function accept(hit: Hit, city: City, asked: string): boolean {
  if (hit.place_rank < MIN_PLACE_RANK) return false;
  if (km(city, { lat: hit.lat, lng: hit.lon }) > MAX_KM) return false;
  const named = words(hit.name ?? "");
  const ours = new Set(words(asked));
  return named.length > 0 && named.every((w) => ours.has(w));
}

/** Looks one venue up. "unfound" when no query gives an acceptable hit. */
export async function lookUp(http: HttpClient, v: Venue): Promise<GeoResult> {
  const city = cityOf(v);
  for (const { q, words: asked } of queries(v)) {
    if (!city) break;
    const url = `${NOMINATIM}?${new URLSearchParams({ q, format: "jsonv2", countrycodes: "ng", limit: "3" })}`;
    const parsed = Hits.safeParse(await http.json(url));
    if (!parsed.success) throw new GeocoderLayoutChanged(parsed.error.issues[0]?.message ?? "");
    const hit = parsed.data.find((h) => accept(h, city, asked));
    if (hit) return { lat: hit.lat, lng: hit.lon, geoSource: "nominatim" };
  }
  return { lat: null, lng: null, geoSource: "unfound" };
}

export class GeocoderLayoutChanged extends Error {
  override readonly name = "GeocoderLayoutChanged";
  constructor(detail: string) {
    super(`Nominatim answered in an unexpected shape: ${detail}`);
  }
}

/** The same text, whatever its case; or also none. */
const same = (v: string | null) =>
  v === null ? null : { equals: v, mode: "insensitive" as const };

export type GeocodeSummary = { checked: number; placed: number; unfound: number; reused: number };

/**
 * `engine geocode` (M4.1): in-person items in review or published, with a venue, a city and
 * no pin yet. An address another item already has an answer for is not asked again. A
 * maintainer's pin (geoSource "manual") is never looked at; the loader clears the engine's
 * own answer when the venue changes, so it is asked again then.
 */
export async function geocode(
  db: PrismaClient,
  http: HttpClient,
  { limit = GEOCODE_LIMIT, org }: { limit?: number; org?: string } = {},
): Promise<GeocodeSummary> {
  const rows = await db.opportunity.findMany({
    where: {
      status: { in: ["published", "review"] },
      locationMode: { in: ["onsite", "hybrid"] },
      geoSource: null,
      ...(org ? { organization: { slug: org } } : {}),
      city: { not: null },
      OR: [{ venueAddress: { not: null } }, { venueName: { not: null } }],
    },
    select: { id: true, venueName: true, venueAddress: true, city: true, country: true },
    orderBy: { firstSeenAt: "desc" },
  });
  const summary: GeocodeSummary = { checked: 0, placed: 0, unfound: 0, reused: 0 };
  let asked = 0;
  for (const row of rows) {
    if (!queries(row).length) continue;
    summary.checked++;
    const known = await db.opportunity.findFirst({
      where: {
        id: { not: row.id },
        geoSource: { in: ["nominatim", "unfound"] },
        city: row.city,
        venueName: same(row.venueName),
        venueAddress: same(row.venueAddress),
      },
      select: { lat: true, lng: true, geoSource: true },
    });
    let result: GeoResult;
    if (known?.geoSource === "nominatim" || known?.geoSource === "unfound") {
      result = { lat: known.lat, lng: known.lng, geoSource: known.geoSource };
      summary.reused++;
    } else {
      if (asked >= limit) continue;
      asked++;
      try {
        result = await lookUp(http, row);
      } catch (e) {
        // A refusal or an outage: leave the row unasked, and try again next run.
        if (e instanceof HttpStatusError) break;
        throw e;
      }
    }
    if (await applyGeocode(db, row.id, result)) {
      if (result.geoSource === "nominatim") summary.placed++;
      else summary.unfound++;
    }
  }
  return summary;
}
