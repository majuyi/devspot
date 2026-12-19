import { MockAgent } from "undici";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AdapterLayoutChanged } from "../../src/adapter.js";
import luma from "../../src/adapters/luma.js";
import type { FetchSource } from "../../src/fetch.js";
import { fetchSource } from "../../src/fetch.js";
import { replaySource } from "../../src/fixtures/replay.js";
import { HttpClient } from "../../src/http.js";
import { findSource } from "../../src/registry.js";

const API = "https://api.lu.ma";
const SITE = "https://luma.com";
const LIST_PATH = "/calendar/get-items?calendar_api_id=cal-test&period=future";

const page = (data: unknown) =>
  `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></body></html>`;
const eventPage = (paragraphs: string[]) =>
  page({
    props: {
      pageProps: {
        initialData: {
          data: {
            description_mirror: {
              type: "doc",
              content: paragraphs.map((text) => ({
                type: "paragraph",
                content: [{ type: "text", text }],
              })),
            },
          },
        },
      },
    },
  });

// Shaped as api.lu.ma returned BitDevs Lagos's November 2026 meetup.
const lagosMeetup = {
  event: {
    name: "BitDevs Lagos - Jan 2027",
    url: "abc12345",
    start_at: "2027-01-30T14:00:00.000Z",
    end_at: "2027-01-30T16:00:00.000Z",
    location_type: "offline",
    geo_address_info: {
      address: "theBUNKer Yaba",
      full_address:
        "theBUNKer Yaba, 279 Herbert Macaulay Wy, off Alagomeji, Yaba, Lagos 101245, Lagos, Nigeria",
      city: "Lagos",
      country_code: "NG",
    },
  },
};

describe("luma adapter", () => {
  it.each(["bitdevs-lagos/events", "codable-meetup/events"])(
    "replays %s (no upcoming events when recorded)",
    async (key) => {
      const { actual } = await replaySource({ source: findSource(key), fetch: fetchSource });
      expect(actual.items).toEqual([]);
    },
  );

  describe("against stub responses", () => {
    let agent: MockAgent;
    beforeEach(() => {
      agent = new MockAgent();
      agent.disableNetConnect();
      for (const origin of [API, SITE])
        agent.get(origin).intercept({ path: "/robots.txt" }).reply(404, "").persist();
    });
    afterEach(async () => {
      await agent.close();
    });
    const http = () => new HttpClient({ dispatcher: agent, minIntervalMs: 0 });
    const source = (extra: Partial<FetchSource> = {}) =>
      ({
        ...findSource("bitdevs-lagos/events"),
        url: `${API}${LIST_PATH}`,
        ...extra,
      }) as FetchSource;
    const listing = (entries: unknown[]) =>
      agent.get(API).intercept({ path: LIST_PATH }).reply(200, { entries, has_more: false });

    it("returns each new event with its dates, venue and description", async () => {
      listing([lagosMeetup]);
      agent
        .get(SITE)
        .intercept({ path: "/abc12345" })
        .reply(
          200,
          eventPage(["\u200b\u200bBitDev Lagos is a community based in Lagos.", "Bring a laptop."]),
        );

      const items = await luma.fetch(source(), http());
      expect(items).toEqual([
        {
          url: "https://luma.com/abc12345",
          title: "BitDevs Lagos - Jan 2027",
          text: [
            "Date: 30 January 2027, 14:00 UTC",
            "Ends: 30 January 2027, 16:00 UTC",
            "Location: theBUNKer Yaba, 279 Herbert Macaulay Wy, off Alagomeji, Yaba, Lagos 101245, Lagos, Nigeria",
            "",
            "BitDev Lagos is a community based in Lagos.",
            "Bring a laptop.",
          ].join("\n"),
        },
      ]);
    });

    it("skips known events, keeps a global calendar to its filter, and marks online ones", async () => {
      listing([
        lagosMeetup,
        {
          event: {
            ...lagosMeetup.event,
            name: "Berlin meetup",
            url: "berlin01",
            geo_address_info: { city: "Berlin", country_code: "DE" },
          },
        },
        {
          event: {
            ...lagosMeetup.event,
            name: "Online call",
            url: "online01",
            location_type: "online",
            geo_address_info: null,
          },
        },
      ]);
      agent
        .get(SITE)
        .intercept({ path: "/online01" })
        .reply(200, eventPage(["On Zoom."]));

      const items = await luma.fetch(
        source({
          knownUrls: new Set(["https://luma.com/abc12345"]),
          filter: { countries: ["NG"], seniority: "any" },
        }),
        http(),
      );
      expect(items.map((i) => i.title)).toEqual(["Online call"]);
      expect(items[0]?.text).toMatch(/^Location: Online$/m);
    });

    it("leaves an event whose page has gone for the next run", async () => {
      listing([lagosMeetup]);
      agent.get(SITE).intercept({ path: "/abc12345" }).reply(404, "");
      await expect(luma.fetch(source(), http())).resolves.toEqual([]);
    });

    it("throws AdapterLayoutChanged when the listing's shape changes", async () => {
      agent.get(API).intercept({ path: LIST_PATH }).reply(200, { events: [] });
      await expect(luma.fetch(source(), http())).rejects.toBeInstanceOf(AdapterLayoutChanged);
    });
  });
});
