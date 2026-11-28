import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PrismaClient } from "@devspot/db";
import { OpportunitySnapshot, OrganizationSnapshot } from "@devspot/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MissingSiteUrl, writeSnapshot } from "../src/snapshot.js";

if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile(resolve(import.meta.dirname, "../../../.env"));
  } catch {}
}
const hasDb = Boolean(process.env.DATABASE_URL);
if (!hasDb && process.env.CI) throw new Error("DATABASE_URL must be set in CI");

const NOW = new Date("2026-11-29T06:00:00Z");

describe.skipIf(!hasDb)("engine snapshot (docs/06 §5, M4.4)", () => {
  let db: PrismaClient;
  let out: string;
  const tag = `snap-${process.pid}-${Date.now()}`;
  const ids: string[] = [];

  beforeAll(async () => {
    ({ db } = await import("@devspot/db"));
    out = mkdtempSync(join(tmpdir(), "devspot-snapshot-"));
    const org = await db.organization.create({
      data: {
        slug: tag,
        name: "Snapshot test",
        category: "community",
        homepageUrl: "https://example.org",
        country: "NG",
        registryHash: "test",
      },
    });
    const row = (slug: string, status: "published" | "closed" | "review" | "rejected") =>
      db.opportunity.create({
        data: {
          slug: `${tag}-${slug}`,
          title: slug,
          organizationId: org.id,
          canonicalUrl: `https://example.org/${tag}/${slug}`,
          status,
          kind: "event",
          locationMode: "onsite",
          deadlineKind: "unknown",
          confidence: 0.9,
          extractionMethod: "rules",
          discoveredVia: "api",
          identityKey: `${tag}-${slug}`,
          extracted: { secret: "never in a snapshot" },
        },
      });
    for (const [slug, status] of [
      ["open", "published"],
      ["over", "closed"],
      ["waiting", "review"],
      ["no", "rejected"],
    ] as const)
      ids.push((await row(slug, status)).id);
  });
  afterAll(async () => {
    await db?.opportunity.deleteMany({ where: { id: { in: ids } } });
    await db?.organization.deleteMany({ where: { slug: tag } });
    await db?.$disconnect();
    if (out) rmSync(out, { recursive: true, force: true });
  });

  it("writes published and closed items and enabled organizations as the API's DTOs", async () => {
    const summary = await writeSnapshot(db, { out, site: "https://devspot.test/", now: NOW });
    const opps = OpportunitySnapshot.parse(
      JSON.parse(readFileSync(join(out, "opportunities.json"), "utf8")),
    );
    const orgs = OrganizationSnapshot.parse(
      JSON.parse(readFileSync(join(out, "organizations.json"), "utf8")),
    );
    expect(opps).toMatchObject({ version: "1", generatedAt: NOW.toISOString() });
    expect(summary.opportunities).toBe(opps.items.length);
    const mine = opps.items.filter((i) => i.organization.slug === tag);
    expect(mine.map((i) => [i.title, i.status])).toEqual([
      ["open", "published"],
      ["over", "closed"],
    ]);
    expect(mine[0]?.url).toBe(`https://devspot.test/o/${tag}-open`);
    // Public fields only.
    expect(JSON.stringify(opps)).not.toContain("never in a snapshot");
    expect(mine[0]).not.toHaveProperty("confidence");
    expect(orgs.items.find((o) => o.slug === tag)).toMatchObject({
      url: `https://devspot.test/org/${tag}`,
      openCount: 1,
    });
    // Ordered by slug, so weeks diff cleanly.
    const slugs = opps.items.map((i) => i.slug);
    expect(slugs).toEqual([...slugs].sort());
  });

  it("SHA256SUMS matches the files, in the format sha256sum -c reads", () => {
    const lines = readFileSync(join(out, "SHA256SUMS"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const [sum, name] = line.split("  ");
      const body = readFileSync(join(out, name ?? ""));
      expect(createHash("sha256").update(body).digest("hex")).toBe(sum);
    }
  });

  it("refuses to run without the site's origin", async () => {
    await expect(writeSnapshot(db, { out, site: "" })).rejects.toBeInstanceOf(MissingSiteUrl);
  });
});
