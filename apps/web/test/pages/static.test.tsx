// @vitest-environment jsdom
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import About from "../../src/app/about/page";
import Contribute from "../../src/app/contribute/page";
import Submit from "../../src/app/submit/page";
import Thanks from "../../src/app/submit/thanks/page";
import { SiteFooter } from "../../src/components/site-footer";
import { render, text } from "../components/render";

async function violations(el: HTMLElement, title: string): Promise<string[]> {
  document.documentElement.lang = "en-GB";
  document.title = title;
  document.body.replaceChildren(el);
  const result = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
}
const hrefs = (el: Element) => [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));

describe("static pages (docs/01 §3)", () => {
  it("/about says where listings come from and what it never does, and never says who qualifies", async () => {
    const el = render(About());
    expect(text(el.querySelector("h1") as Element)).toBe("About");
    expect(text(el)).toContain("We do not decide who can apply.");
    expect(text(el)).toContain("We never guess a date.");
    expect(text(el)).not.toMatch(/eligib|you qualify|perfect for you/i);
    expect(hrefs(el)).toEqual(
      expect.arrayContaining([
        "/status",
        "/contribute",
        "/api/v1/openapi.json",
        "/calendar#subscribe",
      ]),
    );
    expect(await violations(el, "About")).toEqual([]);
  });

  it("/contribute points at the registry template, issues, status and CONTRIBUTING.md", async () => {
    const el = render(Contribute());
    expect(text(el.querySelector("h1") as Element)).toBe("Contribute");
    expect(hrefs(el)).toEqual(
      expect.arrayContaining([
        "https://github.com/majuyi/devspot/blob/main/registry/organizations/_template.yaml",
        "https://github.com/majuyi/devspot/issues/new",
        "/status",
        "https://github.com/majuyi/devspot/blob/main/CONTRIBUTING.md",
      ]),
    );
    expect(await violations(el, "Contribute")).toEqual([]);
  });

  it("/submit is a plain form to /api/submit, with a hidden honeypot and what you typed kept", async () => {
    const el = render(
      await Submit({
        searchParams: Promise.resolve({
          error: "The address must be a web address, starting https://.",
          url: "example.org/x",
          note: "Closes Friday",
        }),
      }),
    );
    const form = el.querySelector("form") as HTMLFormElement;
    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/api/submit");
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Not sent.");
    expect((el.querySelector("#url") as HTMLInputElement).getAttribute("value")).toBe(
      "example.org/x",
    );
    expect(el.querySelector("#note")?.textContent).toBe("Closes Friday");
    const trap = el.querySelector('input[name="website"]') as HTMLInputElement;
    expect(trap.getAttribute("tabindex")).toBe("-1");
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(text(el)).not.toMatch(/eligib|you qualify/i);
    expect(await violations(el, "Send us an opportunity")).toEqual([]);
  });

  it("/submit/thanks says what happens next, or links the listing we already have", async () => {
    const thanks = render(await Thanks({ searchParams: Promise.resolve({}) }));
    expect(text(thanks)).toContain("We do not reply, and we never decide who can apply");
    const listed = render(
      await Thanks({ searchParams: Promise.resolve({ listed: "acme-intern-26" }) }),
    );
    expect(hrefs(listed)).toContain("/o/acme-intern-26");
    // Only a slug becomes a link.
    const odd = render(
      await Thanks({ searchParams: Promise.resolve({ listed: "https://evil.example" }) }),
    );
    expect(hrefs(odd)).not.toContain("https://evil.example");
    expect(await violations(thanks, "Thank you")).toEqual([]);
  });

  it("the footer links only to pages that exist: API is the OpenAPI document until M4.5", () => {
    const links = hrefs(render(SiteFooter()));
    expect(links).toContain("/about");
    expect(links).toContain("/submit");
    expect(links).toContain("/api/v1/openapi.json");
    expect(links).not.toContain("/api");
  });
});
