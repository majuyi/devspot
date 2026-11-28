import { resolve } from "node:path";
import type { PrismaClient } from "@devspot/db";
import { CITIES, type OpportunityDraft } from "@devspot/schema";
import { MockAgent } from "undici";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accept, geocode, km, lookUp, queries } from "../src/geocode.js";
import { HttpClient } from "../src/http.js";
import { load } from "../src/load.js";
import { validateDraft } from "../src/validate.js";

if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile(resolve(import.meta.dirname, "../../../.env"));
  } catch {}
}
const hasDb = Boolean(process.env.DATABASE_URL);

const city = (slug: string) => CITIES.find((c) => c.slug === slug) as (typeof CITIES)[number];
const ORIGIN = "https://nominatim.openstreetmap.org";
const venue = (city: string, venueName: string | null, venueAddress: string | null) => ({
  city,
  venueName,
  venueAddress,
  country: "NG",
});

/** Nominatim as a stub: each query string answers with the hits given for it, else none. */
function stub(answers: Record<string, object[]>) {
  const agent = new MockAgent();
  agent.disableNetConnect();
  const asked: string[] = [];
  agent
    .get(ORIGIN)
    .intercept({ path: (p) => p.startsWith("/search?") })
    .reply((opts) => {
      const q = new URL(String(opts.path), ORIGIN).searchParams.get("q") ?? "";
      asked.push(q);
      return { statusCode: 200, data: JSON.stringify(answers[q] ?? []) };
    })
    .persist();
  return { http: new HttpClient({ dispatcher: agent, minIntervalMs: 0 }), asked, agent };
}

const street = (name: string, lat: number, lon: number) => ({
  lat: String(lat),
  lon: String(lon),
  place_rank: 26,
  name,
  display_name: `${name}, Nigeria`,
});

describe("what to ask Nominatim (ADR 0021)", () => {
  it("asks venue and address together, then each, with the city added once", () => {
    expect(queries(venue("aba", "RAD5 Tech Hub", "181 Aba-Owerri Road")).map((x) => x.q)).toEqual([
      "RAD5 Tech Hub, 181 Aba-Owerri Road, Aba, Abia, Nigeria",
      "RAD5 Tech Hub, Aba, Abia, Nigeria",
      "181 Aba-Owerri Road, Aba, Abia, Nigeria",
    ]);
    expect(queries(venue("benin-city", null, "Airport Road, Benin City"))).toEqual([
      { q: "Airport Road, Benin City, Nigeria", words: "Airport Road, Benin City" },
    ]);
  });

  it("asks nothing when the venue only names the city, or the item names no city", () => {
    expect(queries(venue("kano", "Kano", "kano"))).toEqual([]);
    expect(queries(venue("port-harcourt", "Port Harcourt", "Port Harcourt"))).toEqual([]);
    expect(queries({ ...venue("lagos", "CcHub", "Herbert Macaulay Way"), city: null })).toEqual([]);
  });
});

describe("which answers are used", () => {
  const aba = city("aba");
  it("a street named in the page's words, near the city", () => {
    expect(
      accept(
        { ...street("Aba - Owerri Road", 5.1159, 7.3724), lat: 5.1159, lon: 7.3724 },
        aba,
        "181 Aba-Owerri Road",
      ),
    ).toBe(true);
  });
  it("never a place the page does not name, however close", () => {
    const osogbo = city("osogbo");
    const hit = {
      lat: 7.75,
      lon: 4.6,
      place_rank: 30,
      name: "National Open University of Nigeria",
    };
    expect(accept(hit, osogbo, "Osun State University")).toBe(false);
  });
  it("never a district or the city itself, and never far from the city", () => {
    expect(accept({ lat: 5.11, lon: 7.37, place_rank: 16, name: "Aba" }, aba, "Aba")).toBe(false);
    // Owerri is 50 km from Aba.
    expect(
      accept({ lat: 5.4836, lon: 7.0333, place_rank: 26, name: "Aba Road" }, aba, "Aba Road"),
    ).toBe(false);
  });
  it("measures distance on the globe", () => {
    expect(km(city("lagos"), city("abuja"))).toBeGreaterThan(520);
    expect(km(city("lagos"), city("abuja"))).toBeLessThan(540);
  });
});

describe("lookUp, against a stub", () => {
  let agent: MockAgent | undefined;
  afterEach(async () => agent?.close());

  it("takes the first acceptable answer, and never reads Nominatim's robots.txt", async () => {
    const s = stub({
      "181 Aba-Owerri Road, Aba, Abia, Nigeria": [street("Aba - Owerri Road", 5.1159, 7.3724)],
    });
    agent = s.agent;
    const v = venue("aba", "RAD5 Tech Hub", "181 Aba-Owerri Road");
    expect(await lookUp(s.http, v)).toEqual({ lat: 5.1159, lng: 7.3724, geoSource: "nominatim" });
    expect(s.asked).toHaveLength(3);
    // disableNetConnect would have thrown on an unstubbed /robots.txt.
  });

  it("says unfound when nothing acceptable comes back", async () => {
    const s = stub({
      "Osun State University, Osogbo, Osun, Nigeria": [
        { lat: "7.75", lon: "4.6", place_rank: 30, name: "National Open University of Nigeria" },
      ],
    });
    agent = s.agent;
    expect(
      await lookUp(s.http, venue("osogbo", "Osun State University", "Oke Bale Street")),
    ).toEqual({ lat: null, lng: null, geoSource: "unfound" });
  });
});

describe.skipIf(!hasDb)("engine geocode against Postgres (M4.1)", () => {
  let db: PrismaClient;
  let organizationId: string;
  let agent: MockAgent | undefined;
  const orgSlug = `test-geocode-${process.pid}-${Date.now()}`;
  const T0 = new Date("2026-11-28T08:00:00Z");

  const input = (slug: string, extra: Partial<OpportunityDraft> = {}) => {
    const parsed = validateDraft(
      {
        isOpportunity: true,
        title: `DevFest ${slug}`,
        canonicalUrl: `https://example.org/${orgSlug}/${slug}`,
        kind: "event",
        locationMode: "onsite",
        deadlineKind: "unknown",
        startsAt: "2026-12-12T09:00:00.000Z",
        country: "NG",
        city: "aba",
        venueName: "RAD5 Tech Hub",
        venueAddress: "181 Aba-Owerri Road",
        regionsTags: [],
        tags: [],
        fieldConfidence: {},
        evidence: [],
        ...extra,
      },
      { organizationId, confidence: 0.85, extractionMethod: "rules", discoveredVia: "html" },
    );
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  };
  const put = (slug: string, extra: Partial<OpportunityDraft> = {}, now = T0) =>
    load(input(slug, extra), { db, orgSlug, now, firstSeenAt: T0 });
  const row = (id: string) => db.opportunity.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    ({ db } = await import("@devspot/db"));
    organizationId = (
      await db.organization.create({
        data: {
          slug: orgSlug,
          name: "Geocode test",
          category: "community",
          homepageUrl: "https://example.org",
          country: "NG",
          registryHash: "test",
        },
      })
    ).id;
  });
  beforeEach(async () => {
    await db.opportunity.deleteMany({ where: { organizationId } });
  });
  afterEach(async () => agent?.close());
  afterAll(async () => {
    await db?.opportunity.deleteMany({ where: { organizationId } });
    await db?.organization.deleteMany({ where: { slug: orgSlug } });
    await db?.$disconnect();
  });

  it("pins a venue once, reuses the answer for the same address, and skips city-only venues", async () => {
    const a = await put("a");
    const b = await put("b");
    const kano = await put("kano", { city: "kano", venueName: "Kano", venueAddress: "kano" });
    const s = stub({
      "181 Aba-Owerri Road, Aba, Abia, Nigeria": [street("Aba - Owerri Road", 5.1159, 7.3724)],
    });
    agent = s.agent;
    const summary = await geocode(db, s.http, { org: orgSlug });
    expect(summary).toMatchObject({ placed: 2, reused: 1, unfound: 0 });
    expect(s.asked).toHaveLength(3); // one venue's three questions, not six
    for (const id of [a.id, b.id])
      expect(await row(id)).toMatchObject({ lat: 5.1159, lng: 7.3724, geoSource: "nominatim" });
    expect(await row(kano.id)).toMatchObject({ lat: null, geoSource: null });
    // A second run asks nothing.
    expect(await geocode(db, s.http, { org: orgSlug })).toMatchObject({ checked: 0 });
  });

  it("records not found, so the address is not asked again until it changes", async () => {
    const a = await put("a", { venueName: "Nowhere Hall", venueAddress: "Unknown Close" });
    const s = stub({});
    agent = s.agent;
    expect(await geocode(db, s.http, { org: orgSlug })).toMatchObject({ unfound: 1 });
    expect(await row(a.id)).toMatchObject({ lat: null, geoSource: "unfound" });
    expect(await geocode(db, s.http, { org: orgSlug })).toMatchObject({ checked: 0 });
    // The page names another venue: the loader clears the answer and it is asked again.
    await put(
      "a",
      { venueName: "RAD5 Tech Hub", venueAddress: "181 Aba-Owerri Road" },
      new Date("2026-11-29T08:00:00Z"),
    );
    expect(await row(a.id)).toMatchObject({ geoSource: null });
  });

  it("never touches a maintainer's pin, even when the page's venue changes", async () => {
    const a = await put("a");
    await db.opportunity.update({
      where: { id: a.id },
      data: { lat: 5.12, lng: 7.37, geoSource: "manual" },
    });
    const s = stub({});
    agent = s.agent;
    expect(await geocode(db, s.http, { org: orgSlug })).toMatchObject({ checked: 0 });
    await put("a", { venueName: "Another Hall" }, new Date("2026-11-29T08:00:00Z"));
    expect(await row(a.id)).toMatchObject({ lat: 5.12, lng: 7.37, geoSource: "manual" });
  });
});
