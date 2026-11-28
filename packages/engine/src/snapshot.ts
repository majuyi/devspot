import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  organizationInclude,
  type PrismaClient,
  PUBLIC,
  toOpportunityDto,
  toOrganizationDto,
  withOrganization,
} from "@devspot/db";
import { OpportunitySnapshot, OrganizationSnapshot, SNAPSHOT_VERSION } from "@devspot/schema";

/** The site's origin, which every DTO `url` is built from. Never guessed: a wrong one ships. */
export class MissingSiteUrl extends Error {
  override readonly name = "MissingSiteUrl";
  constructor() {
    super("SITE_URL is not set: the snapshot's urls are built from it");
  }
}

export const SNAPSHOT_FILES = ["opportunities.json", "organizations.json"] as const;

export type SnapshotSummary = { dir: string; opportunities: number; organizations: number };

/**
 * `engine snapshot --out <dir>` (docs/06 §5, M4.4): every published and closed opportunity
 * and every enabled organization, as the API's own DTOs (the mappers in `@devspot/db`), each
 * file checked against its schema before it is written, and `SHA256SUMS` beside them in the
 * format `sha256sum -c` reads. Ordered by slug, so two weeks' files diff cleanly.
 */
export async function writeSnapshot(
  db: PrismaClient,
  { out, site, now = new Date() }: { out: string; site: string; now?: Date },
): Promise<SnapshotSummary> {
  if (!site) throw new MissingSiteUrl();
  const origin = site.replace(/\/+$/, "");
  const generatedAt = now.toISOString();
  const [opportunities, organizations] = await Promise.all([
    db.opportunity.findMany({ where: PUBLIC, include: withOrganization, orderBy: { slug: "asc" } }),
    db.organization.findMany({
      where: { enabled: true },
      include: organizationInclude,
      orderBy: { slug: "asc" },
    }),
  ]);
  const files = {
    "opportunities.json": OpportunitySnapshot.parse({
      version: SNAPSHOT_VERSION,
      generatedAt,
      items: opportunities.map((row) => toOpportunityDto(row, origin)),
    }),
    "organizations.json": OrganizationSnapshot.parse({
      version: SNAPSHOT_VERSION,
      generatedAt,
      items: organizations.map((row) => toOrganizationDto(row, origin)),
    }),
  };
  mkdirSync(out, { recursive: true });
  const sums: string[] = [];
  for (const name of SNAPSHOT_FILES) {
    const body = `${JSON.stringify(files[name], null, 2)}\n`;
    writeFileSync(join(out, name), body);
    sums.push(`${createHash("sha256").update(body).digest("hex")}  ${name}`);
  }
  writeFileSync(join(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
  return { dir: out, opportunities: opportunities.length, organizations: organizations.length };
}
