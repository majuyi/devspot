import { createHash } from "node:crypto";
import type { PrismaClient } from "@devspot/db";
import { canonicalizeUrl } from "@devspot/schema";
import { z } from "zod";

/** docs/01 §3: five submissions an hour from one address. */
export const SUBMIT_LIMIT = 5;
const HOUR_MS = 3_600_000;

/** The honeypot's name: a field people never see, which form-filling bots tend to fill. */
export const HONEYPOT = "website";

export const NOTE_MAX = 1000;
export const SENDER_MAX = 100;
export const URL_MAX = 2000;

/** Production must hash with its own secret: an unsalted IPv4 hash is easy to reverse. */
export class MissingSubmitSalt extends Error {
  override readonly name = "MissingSubmitSalt";
  constructor() {
    super("SUBMIT_IP_SALT is not set");
  }
}

function salt(): string {
  const value = process.env.SUBMIT_IP_SALT;
  if (value) return value;
  if (process.env.NODE_ENV === "production") throw new MissingSubmitSalt();
  return "development";
}

/**
 * sha256(ip + daily salt), docs/03 `Submission.ipHash`: enough to count one address's
 * submissions in an hour, and no way back to the address. The day is part of the salt, so
 * hashes from different days cannot be linked.
 */
export function ipHash(ip: string, now: Date): string {
  return createHash("sha256")
    .update(`${ip}|${salt()}|${now.toISOString().slice(0, 10)}`)
    .digest("hex");
}

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null);

const Fields = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Give the page's address.")
    .max(URL_MAX, "That address is too long.")
    .refine((v) => {
      try {
        const u = new URL(v);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    }, "The address must be a web address, starting https://."),
  note: text(NOTE_MAX),
  sender: text(SENDER_MAX),
});

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

/** Where the reader goes next, as a path on this site. */
export type Outcome =
  | { to: "thanks" }
  | { to: "listed"; slug: string }
  | { to: "known" }
  | { to: "form"; error: string; url: string; note: string; sender: string };

/**
 * `POST /api/submit` (docs/01 §3, M4.3) without the HTTP: checks the form and stores one
 * `Submission`, or says why not. A filled honeypot looks like success and stores nothing. A
 * page already listed is not stored again: a published one is linked, one still in review or
 * already turned down is "known". The same page sent twice while it waits is stored once.
 */
export async function submit(
  form: FormData,
  { db, ip, now }: { db: PrismaClient; ip: string; now: Date },
): Promise<Outcome> {
  if (field(form, HONEYPOT)) return { to: "thanks" };
  const raw = { url: field(form, "url"), note: field(form, "note"), sender: field(form, "sender") };
  const back = (error: string): Outcome => ({ to: "form", error, ...raw });
  const parsed = Fields.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const name = first?.path[0];
    return back(
      name === "note"
        ? `Keep the note under ${NOTE_MAX} characters.`
        : name === "sender"
          ? `Keep your name under ${SENDER_MAX} characters.`
          : (first?.message ?? "Check the address."),
    );
  }
  const url = canonicalizeUrl(parsed.data.url);

  const listed = await db.opportunity.findUnique({
    where: { canonicalUrl: url },
    select: { slug: true, status: true },
  });
  if (listed?.status === "published") return { to: "listed", slug: listed.slug };
  if (listed) return { to: "known" };
  const waiting = await db.submission.findFirst({
    where: { url, status: "new" },
    select: { id: true },
  });
  if (waiting) return { to: "thanks" };

  const hash = ipHash(ip, now);
  const recent = await db.submission.count({
    where: { ipHash: hash, receivedAt: { gt: new Date(now.getTime() - HOUR_MS) } },
  });
  if (recent >= SUBMIT_LIMIT) {
    return back("That is five pages from you in the last hour. Please try again in an hour.");
  }
  // createMany: the web role may add a row but not read most of it back (grants.sql).
  await db.submission.createMany({
    data: [
      {
        url,
        note: parsed.data.note,
        senderHint: parsed.data.sender,
        channel: "web",
        ipHash: hash,
        receivedAt: now,
      },
    ],
  });
  return { to: "thanks" };
}

/** The page an outcome sends the reader to. */
export function outcomePath(o: Outcome): string {
  switch (o.to) {
    case "thanks":
      return "/submit/thanks";
    case "listed":
      return `/submit/thanks?listed=${encodeURIComponent(o.slug)}`;
    case "known":
      return "/submit/thanks?known=1";
    case "form": {
      const q = new URLSearchParams({ error: o.error });
      if (o.url) q.set("url", o.url.slice(0, URL_MAX));
      if (o.note) q.set("note", o.note.slice(0, NOTE_MAX));
      if (o.sender) q.set("sender", o.sender.slice(0, SENDER_MAX));
      return `/submit?${q.toString()}`;
    }
  }
}
