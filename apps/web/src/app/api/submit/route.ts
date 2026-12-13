import { db } from "@devspot/db";
import { clientIp, fromElsewhere } from "@/api/form";
import { RateLimiter } from "@/api/rate-limit";
import { MissingSubmitSalt, outcomePath, SUBMIT_LIMIT, submit } from "@/submit/submit";

const plain = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

// Per instance, before any database read: a flood of posts that store nothing (a filled
// honeypot, a page already listed) still stops here. The stored count is the real limit.
const burst = new RateLimiter(SUBMIT_LIMIT * 2, 3_600_000);

function log(msg: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ level: "info", msg, at: new Date().toISOString(), ...fields }));
}

/**
 * `/submit`'s form (docs/01 §3, M4.3). A plain form post, so it works without JavaScript;
 * every answer is a 303 to a page, so a reload never sends it twice. Internal: not part of
 * the API contract (docs/06 §3).
 */
export async function POST(req: Request) {
  if (fromElsewhere(req)) return plain("This form can only be sent from this site.\n", 403);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return plain("Expected a form.\n", 400);
  }
  const ip = clientIp(req);
  const go = (path: string) =>
    new Response(null, {
      status: 303,
      headers: { Location: new URL(path, req.url).toString(), "Cache-Control": "no-store" },
    });
  if (!burst.take(ip).ok) {
    return go(
      outcomePath({
        to: "form",
        error: "Too many tries from your connection. Please try again in an hour.",
        url: "",
        note: "",
        sender: "",
      }),
    );
  }
  try {
    const outcome = await submit(form, { db, ip, now: new Date() });
    log("submit", { outcome: outcome.to });
    return go(outcomePath(outcome));
  } catch (e) {
    if (e instanceof MissingSubmitSalt) return plain("Submissions are not open yet.\n", 503);
    throw e;
  }
}
