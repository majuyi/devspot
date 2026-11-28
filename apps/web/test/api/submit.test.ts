import type { PrismaClient } from "@devspot/db";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { POST } from "../../src/app/api/submit/route";
import { ipHash, outcomePath, SUBMIT_LIMIT, submit } from "../../src/submit/submit";
import { hasDb, opp, org, reset } from "../seed";

const webUrl = inject("webDatabaseUrl");
const NOW = new Date("2026-11-28T12:00:00Z");
const IP = "203.0.113.7";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

describe("ipHash", () => {
  it("is a hex digest, the same within a day and different the next", () => {
    const a = ipHash(IP, NOW);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(ipHash(IP, new Date("2026-11-28T23:59:00Z"))).toBe(a);
    expect(ipHash(IP, new Date("2026-11-29T00:01:00Z"))).not.toBe(a);
    expect(a).not.toContain(IP);
  });
});

describe("outcomePath", () => {
  it("keeps what the reader typed when the form goes back", () => {
    expect(outcomePath({ to: "form", error: "Bad", url: "x", note: "n", sender: "" })).toBe(
      "/submit?error=Bad&url=x&note=n",
    );
    expect(outcomePath({ to: "listed", slug: "acme-intern-26" })).toBe(
      "/submit/thanks?listed=acme-intern-26",
    );
  });
});

describe("POST /api/submit", () => {
  it("refuses a post from another site", async () => {
    const res = await POST(
      new Request("https://devspot.test/api/submit", {
        method: "POST",
        headers: {
          host: "devspot.test",
          origin: "https://elsewhere.example",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ url: "https://acme.example/x" }),
      }),
    );
    expect(res.status).toBe(403);
  });
});

describe.skipIf(!hasDb || !webUrl)("submit, as the restricted web role (M4.3)", () => {
  let su: PrismaClient;
  let web: PrismaClient;
  const run = (fields: Record<string, string>, now = NOW, ip = IP) =>
    submit(form(fields), { db: web, ip, now });

  beforeAll(async () => {
    const { createClient } = await import("@devspot/db");
    su = createClient(process.env.DATABASE_URL ?? "");
    web = createClient(webUrl ?? "");
  });
  afterAll(async () => {
    await web?.$disconnect();
    await su?.$disconnect();
  });
  beforeEach(async () => {
    await reset(su);
    const acme = await org(su, { slug: "acme" });
    await opp(su, {
      organizationId: acme.id,
      slug: "acme-live",
      title: "Live",
      status: "published",
    });
    await opp(su, {
      organizationId: acme.id,
      slug: "acme-waiting",
      title: "Waiting",
      status: "review",
    });
  });

  it("stores the page, the note and the name, with the address hashed", async () => {
    const out = await run({
      url: " https://bootcamp.example/apply/?utm_source=x#top ",
      note: "Closes 5 December",
      sender: "@ada",
    });
    expect(out).toEqual({ to: "thanks" });
    const [row] = await su.submission.findMany();
    expect(row).toMatchObject({
      url: "https://bootcamp.example/apply",
      note: "Closes 5 December",
      senderHint: "@ada",
      channel: "web",
      status: "new",
      ipHash: ipHash(IP, NOW),
      receivedAt: NOW,
    });
  });

  it("a filled honeypot looks like success and stores nothing", async () => {
    expect(await run({ url: "https://spam.example", website: "https://spam.example" })).toEqual({
      to: "thanks",
    });
    expect(await su.submission.count()).toBe(0);
  });

  it("sends a bad address or an overlong note back with what was typed", async () => {
    const bad = await run({ url: "javascript:alert(1)", note: "hi" });
    expect(bad).toMatchObject({ to: "form", url: "javascript:alert(1)", note: "hi" });
    expect(await run({ url: "" })).toMatchObject({ to: "form", error: "Give the page's address." });
    expect(await run({ url: "https://a.example", note: "x".repeat(1001) })).toMatchObject({
      to: "form",
      error: "Keep the note under 1000 characters.",
    });
    expect(await su.submission.count()).toBe(0);
  });

  it("a page we list is linked, one in review is known, and neither is stored", async () => {
    expect(await run({ url: "https://example.org/acme-live/" })).toEqual({
      to: "listed",
      slug: "acme-live",
    });
    expect(await run({ url: "https://example.org/acme-waiting" })).toEqual({ to: "known" });
    expect(await su.submission.count()).toBe(0);
  });

  it("the same page sent twice while it waits is stored once", async () => {
    await run({ url: "https://bootcamp.example/apply" });
    await run({ url: "https://bootcamp.example/apply?ref=whatsapp" }, NOW, "198.51.100.1");
    expect(await su.submission.count()).toBe(1);
  });

  it(`refuses the ${SUBMIT_LIMIT + 1}th page from one address in an hour`, async () => {
    for (let i = 0; i < SUBMIT_LIMIT; i++)
      expect(await run({ url: `https://a.example/${i}` })).toEqual({ to: "thanks" });
    expect(await run({ url: "https://a.example/next" })).toMatchObject({
      to: "form",
      url: "https://a.example/next",
    });
    // Another address is not held back, and an hour later this one is not either.
    expect(await run({ url: "https://b.example" }, NOW, "198.51.100.1")).toEqual({ to: "thanks" });
    const later = new Date(NOW.getTime() + 3_600_001);
    expect(await run({ url: "https://a.example/next" }, later)).toEqual({ to: "thanks" });
    expect(await su.submission.count()).toBe(SUBMIT_LIMIT + 2);
  });

  it("the web role cannot read a note or a name, change a submission or delete one", async () => {
    await run({ url: "https://bootcamp.example/apply", note: "private", sender: "@ada" });
    await expect(web.submission.findFirst({ select: { note: true } })).rejects.toThrow(
      /permission denied/,
    );
    await expect(web.submission.findFirst({ select: { senderHint: true } })).rejects.toThrow(
      /permission denied/,
    );
    await expect(web.submission.updateMany({ data: { status: "merged" } })).rejects.toThrow(
      /permission denied/,
    );
    await expect(web.submission.deleteMany({})).rejects.toThrow(/permission denied/);
  });
});
