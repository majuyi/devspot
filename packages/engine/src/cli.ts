/**
 * `pnpm engine <command>`. Logs are JSON lines on stdout; the human summary goes to stderr.
 * `--llm` arrives with the LLM extractor.
 */
import { parseArgs } from "node:util";
import { dryRun } from "./dry-run.js";
import { formatReport, loadEvalSet, runEval } from "./eval.js";
import { fetchSource } from "./fetch.js";
import { recordSource } from "./fixtures/record.js";
import { acceptReplay, replaySource } from "./fixtures/replay.js";
import { HttpClient } from "./http.js";
import { log } from "./log.js";
import { findSource } from "./registry.js";
import { verifyPublished } from "./verify.js";

const USAGE = `usage:
  pnpm engine run [--source <key>] [--org <slug>] [--dry-run] [--limit N]
                                               fetch, extract and load; --limit is items per source
  pnpm engine health                           print each source's state
  pnpm engine record --source <key>            record a fixture from the live network
  pnpm engine replay --source <key> [--update] diff the fetcher's output against the fixture
  pnpm engine eval                             score the rules extractor on test/eval/items.json
  pnpm engine verify [--all]                   re-check published opportunities, close finished ones
  pnpm engine reextract [--source <key>] [--dry-run]
                                               extract and load stored items again with today's rules
  pnpm engine snapshot --out <dir>             write the weekly data release (needs SITE_URL)
  pnpm engine geocode [--org <slug>]           pin in-person venues with Nominatim (ADR 0021)`;

async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      source: { type: "string" },
      update: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      org: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      limit: { type: "string" },
      out: { type: "string" },
    },
  });
  const [command] = positionals;
  if (command === "eval") {
    const report = runEval(loadEvalSet());
    log("eval.finished", report);
    console.error(formatReport(report));
    return 0;
  }
  if (command === "run" || command === "health") {
    const limit = values.limit === undefined ? undefined : Number(values.limit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      console.error(USAGE);
      return 2;
    }
    const filter = {
      ...(values.source ? { source: values.source } : {}),
      ...(values.org ? { org: values.org } : {}),
      ...(limit ? { limit } : {}),
    };
    if (command === "run" && values["dry-run"]) {
      const result = await dryRun({ ...filter, http: new HttpClient() });
      console.error(`dry run: ${result.drafts} drafts from ${result.sources} sources`);
      return result.errors ? 1 : 0;
    }
    // Imported here because importing them needs DATABASE_URL, which the other commands do not.
    const { db } = await import("@devspot/db");
    const { syncRegistry } = await import("@devspot/db/registry");
    const { runEngine, sourceStates } = await import("./run.js");
    if (command === "health") {
      const states = await sourceStates(db);
      await db.$disconnect();
      log("health.finished", { sources: states });
      for (const s of states) console.error(`${s.health.padEnd(9)} ${s.key}`);
      return 0;
    }
    log("registry.synced", { ...(await syncRegistry(db)) });
    const { summary, turnedErroring } = await runEngine({ db, http: new HttpClient(), ...filter });
    await db.$disconnect();
    console.error(
      `${summary.sources} sources: ${summary.ok} ok, ${summary.errors} failed, ${summary.new} new, ${summary.changed} changed, ${summary.published} published, ${summary.review} to review`,
    );
    for (const key of turnedErroring) console.error(`now erroring: ${key}`);
    return turnedErroring.length ? 1 : 0;
  }
  if (command === "reextract") {
    const { db } = await import("@devspot/db");
    const { reextract } = await import("./reextract.js");
    const dry = values["dry-run"];
    const summary = await reextract({
      db,
      dryRun: dry,
      ...(values.source ? { source: values.source } : {}),
    });
    await db.$disconnect();
    log("reextract.finished", { dryRun: dry, ...summary, moves: summary.moves.length });
    console.error(
      `${dry ? "dry run: " : ""}${summary.checked} stored items: ${summary.moves.length} ${dry ? "would change" : "changed"} status, ${summary.sameStatus} kept it, ${summary.leftAlone} left to people, ${summary.invalid} invalid`,
    );
    for (const [label, n] of Object.entries(summary.totals)) console.error(`  ${label}: ${n}`);
    for (const m of summary.moves) console.error(`  ${m.from} → ${m.to}  ${m.title}  ${m.url}`);
    return 0;
  }
  if (command === "geocode") {
    const { db } = await import("@devspot/db");
    const { geocode } = await import("./geocode.js");
    const summary = await geocode(db, new HttpClient(), values.org ? { org: values.org } : {});
    await db.$disconnect();
    log("geocode.finished", summary);
    console.error(
      `geocode: ${summary.checked} venues, ${summary.placed} placed, ${summary.unfound} not found, ${summary.reused} from an earlier answer`,
    );
    return 0;
  }
  if (command === "snapshot") {
    if (!values.out) {
      console.error(USAGE);
      return 2;
    }
    const { db } = await import("@devspot/db");
    const { writeSnapshot } = await import("./snapshot.js");
    const summary = await writeSnapshot(db, {
      out: values.out,
      site: process.env.SITE_URL ?? "",
    });
    await db.$disconnect();
    log("snapshot.written", summary);
    console.error(
      `snapshot in ${summary.dir}: ${summary.opportunities} opportunities, ${summary.organizations} organizations`,
    );
    return 0;
  }
  if (command === "verify") {
    const { db } = await import("@devspot/db");
    const summary = await verifyPublished(db, new HttpClient(), { all: values.all });
    await db.$disconnect();
    log("verify.finished", summary);
    console.error(
      `verified ${summary.verified}, closed ${summary.closed}, unreachable ${summary.unreachable} of ${summary.checked}; closed ${summary.closedInReview} past their date in review`,
    );
    return 0;
  }
  if ((command !== "record" && command !== "replay") || !values.source) {
    console.error(USAGE);
    return 2;
  }
  const source = findSource(values.source);

  if (command === "record") {
    const result = await recordSource({ source, fetch: fetchSource });
    log("fixture.recorded", { source: source.key, ...result });
    console.error(`recorded ${source.key}: ${result.items} items, ${result.exchanges} responses`);
    for (const url of result.oversized)
      console.error(`  over 300 KB, trim it in the adapter: ${url}`);
    return 0;
  }

  const result = await replaySource({ source, fetch: fetchSource });
  log("fixture.replayed", { source: source.key, equal: result.equal });
  if (result.equal) {
    console.error(`${source.key}: matches expected.json`);
    return 0;
  }
  console.error(result.diff);
  if (values.update) {
    acceptReplay(source, result.actual);
    console.error(`${source.key}: expected.json updated`);
    return 0;
  }
  console.error(`${source.key}: differs from expected.json (rerun with --update to accept)`);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    log("cli.error", {
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error),
    });
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
