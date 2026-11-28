/** Query parameters that only say where a click came from (docs/04 §1 stage 2). */
const TRACKING_PARAM = /^(utm_.+|fbclid|ref)$/i;

/**
 * The URL dedupe keys on: lowercase host, no fragment, no tracking parameters, no trailing
 * slash on the path. The rest of the query is kept byte for byte, since on many sites it
 * names the page (`?id=42`). Here, not in the engine, because `/submit` must recognise a page
 * the engine already lists.
 */
export function canonicalizeUrl(url: string): string {
  const u = new URL(url);
  u.hash = "";
  if (u.search) {
    const kept = u.search
      .slice(1)
      .split("&")
      .filter((pair) => pair && !TRACKING_PARAM.test(pair.split("=")[0] ?? ""));
    u.search = kept.length ? `?${kept.join("&")}` : "";
  }
  u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  return u.href;
}
