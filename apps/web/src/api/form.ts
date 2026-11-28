/**
 * A post from another site is refused: it could not read anything, but it could quietly
 * change what a reader sees or send things in their name. Browsers send Origin with a form
 * post; a client that sends none (curl, a test) is not a browser being tricked.
 */
export function fromElsewhere(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

/** The address a request came from, as Vercel's proxy reports it. */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("x-real-ip") || "unknown";
}
