import { describe, expect, it } from "vitest";
import {
  diff,
  type Editable,
  InvalidForm,
  lagosInputs,
  lagosInstant,
  parseEditable,
  pin,
  publishBlockers,
  safeBack,
} from "@/admin/form";
import { fieldSources, highlight, quotesFound, storedEvidence } from "@/admin/highlight";
import { hasStatedTime } from "@/ui/time";

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const BASE = { title: "iOS Engineer", deadlineKind: "unknown" };

describe("dates in the review form: as stated, in Lagos time", () => {
  it("a date and a time is that instant in Lagos", () => {
    expect(lagosInstant("2026-11-05", "04:45", "Deadline")?.toISOString()).toBe(
      "2026-11-05T03:45:00.000Z",
    );
    // Midnight in Lagos is the day before in UTC.
    expect(lagosInstant("2026-11-05", "00:00", "Deadline")?.toISOString()).toBe(
      "2026-11-04T23:00:00.000Z",
    );
  });

  it("a date with no time is stored as 23:59 that day and shown with no time", () => {
    const at = lagosInstant("2026-11-07", "", "Deadline") as Date;
    expect(at.toISOString()).toBe("2026-11-07T22:59:00.000Z");
    expect(hasStatedTime(at)).toBe(false);
    expect(lagosInputs(at)).toEqual({ date: "2026-11-07", time: "" });
  });

  it("round-trips a stored instant through the two inputs", () => {
    const at = new Date("2026-11-05T03:45:00.000Z");
    const v = lagosInputs(at);
    expect(v).toEqual({ date: "2026-11-05", time: "04:45" });
    expect(lagosInstant(v.date, v.time, "x")).toEqual(at);
    expect(lagosInputs(null)).toEqual({ date: "", time: "" });
    expect(lagosInstant("", "", "x")).toBeNull();
  });

  it("refuses a time with no date, and nonsense", () => {
    expect(() => lagosInstant("", "10:00", "Opens")).toThrow(InvalidForm);
    expect(() => lagosInstant("5 Nov", "", "Opens")).toThrow(InvalidForm);
  });
});

describe("the review form", () => {
  it("reads every field, trimming edges and normalising lists", () => {
    const e = parseEditable(
      form({
        title: "  iOS Engineer ",
        kind: "job",
        summary: "Build the app.",
        applyUrl: "https://kuda.com/apply",
        deadlineKind: "fixed",
        deadlineAtDate: "2026-11-05",
        deadlineAtTime: "04:45",
        deadlineTimezone: "Africa/Lagos",
        opensAtDate: "2026-10-01",
        locationMode: "hybrid",
        country: "ng",
        city: "lagos",
        venueName: "HQ",
        regionsTags: "Nigeria, west-africa",
        requirementsText: "  Line one.\r\n- Must hold a 2:1  ",
        tags: ["ml", "made-up", "women-in-tech"],
      }),
    );
    expect(e).toEqual({
      title: "iOS Engineer",
      kind: "job",
      summary: "Build the app.",
      applyUrl: "https://kuda.com/apply",
      opensAt: new Date("2026-10-01T22:59:00.000Z"),
      deadlineAt: new Date("2026-11-05T03:45:00.000Z"),
      deadlineKind: "fixed",
      deadlineTimezone: "Africa/Lagos",
      startsAt: null,
      endsAt: null,
      locationMode: "hybrid",
      country: "NG",
      city: "lagos",
      venueName: "HQ",
      venueAddress: null,
      lat: null,
      lng: null,
      regionsTags: ["nigeria", "west-africa"],
      // Verbatim inside: only the form's outer whitespace and CRLF go.
      requirementsText: "Line one.\n- Must hold a 2:1",
      tags: ["ml", "women-in-tech"],
    });
  });

  it("a map pin is latitude then longitude, as a map app copies it (M4.1)", () => {
    expect(parseEditable(form({ ...BASE, pin: " 6.4474, 3.4706 " }))).toMatchObject({
      lat: 6.4474,
      lng: 3.4706,
    });
    expect(pin("9.0765 7.3986")).toEqual({ lat: 9.0765, lng: 7.3986 });
    expect(pin("6.44741234567,3.4")).toEqual({ lat: 6.447412, lng: 3.4 });
    expect(pin("")).toEqual({ lat: null, lng: null });
  });

  it("empty fields are null, never empty strings or guesses", () => {
    expect(parseEditable(form(BASE))).toMatchObject({
      kind: null,
      summary: null,
      applyUrl: null,
      deadlineAt: null,
      deadlineKind: "unknown",
      locationMode: null,
      country: null,
      city: null,
      requirementsText: null,
      tags: [],
    });
  });

  it.each([
    [{ title: " " }, /Title: required/],
    // Never guess a date: a date only with a kind that has one, and a fixed kind needs it.
    [{ ...BASE, deadlineAtDate: "2026-11-05" }, /"unknown" deadline has no date/],
    [
      { ...BASE, deadlineKind: "rolling", deadlineAtDate: "2026-11-05" },
      /"rolling" deadline has no date/,
    ],
    [{ ...BASE, deadlineKind: "fixed" }, /fixed deadline needs the date/],
    [{ ...BASE, kind: "wizard" }, /Kind: "wizard" is not one of the choices/],
    [{ ...BASE, city: "atlantis" }, /City/],
    [{ ...BASE, country: "Nigeria" }, /Country: two letters/],
    [{ ...BASE, applyUrl: "javascript:alert(1)" }, /Apply link: not a web address/],
    [{ ...BASE, locationMode: "remote", city: "lagos" }, /remote item has no city/],
    [{ ...BASE, summary: "x".repeat(281) }, /at most 280/],
    [{ ...BASE, pin: "Lagos" }, /Map pin: latitude, then longitude/],
    [{ ...BASE, pin: "95, 3.4" }, /Map pin/],
    [{ ...BASE, locationMode: "remote", pin: "6.4474, 3.4706" }, /remote item has no venue/],
  ])("%o is refused", (fields, message) => {
    expect(() => parseEditable(form(fields))).toThrow(message);
    expect(() => parseEditable(form(fields))).toThrow(InvalidForm);
  });

  it("multiple rounds may have a next date or none", () => {
    expect(parseEditable(form({ ...BASE, deadlineKind: "multiRound" })).deadlineAt).toBeNull();
    expect(
      parseEditable(form({ ...BASE, deadlineKind: "multiRound", deadlineAtDate: "2026-12-01" }))
        .deadlineAt,
    ).not.toBeNull();
  });

  it("says what a row needs before it can be published", () => {
    expect(publishBlockers({ kind: "job", locationMode: "remote" })).toEqual([]);
    expect(publishBlockers({ kind: null, locationMode: null })).toHaveLength(2);
  });

  it("the history records only the fields that changed, from and to", () => {
    const before = parseEditable(form({ ...BASE, kind: "job", tags: ["ml"] })) as Editable;
    const after = parseEditable(
      form({
        ...BASE,
        kind: "internship",
        tags: ["ml"],
        deadlineKind: "fixed",
        deadlineAtDate: "2026-11-05",
      }),
    );
    expect(diff(before, after)).toEqual({
      kind: { from: "job", to: "internship" },
      deadlineKind: { from: "unknown", to: "fixed" },
      deadlineAt: { from: null, to: "2026-11-05T22:59:00.000Z" },
    });
    expect(diff(before, before)).toEqual({});
  });

  it.each([
    ["/admin", "/admin"],
    ["/admin?tab=all&q=kuda&page=2", "/admin?tab=all&q=kuda&page=2"],
    ["/admin/o/abc", "/admin/o/abc"],
    ["/administrator", "/admin"],
    ["https://evil.example/admin", "/admin"],
    ["//evil.example", "/admin"],
    ["/opportunities", "/admin"],
    ["", "/admin"],
  ])("after an action, %s goes back to %s", (value, back) => {
    expect(safeBack(value)).toBe(back);
  });
});

describe("source text marks", () => {
  it("marks dates and place words and keeps every character", () => {
    const text = "Apply by 5 November 2026. The role is hybrid in Lagos; interviews on 2026-11-20.";
    const runs = highlight(text);
    expect(runs.map((r) => r.text).join("")).toBe(text);
    expect(runs.filter((r) => r.mark).map((r) => [r.text, r.mark])).toEqual([
      ["5 November 2026", "date"],
      ["hybrid", "place"],
      ["Lagos", "place"],
      ["2026-11-20", "date"],
    ]);
  });

  it("does not mark inside other words, and leaves plain text alone", () => {
    expect(highlight("A remotely interesting mayor.").filter((r) => r.mark)).toEqual([]);
    expect(highlight("")).toEqual([]);
    expect(
      highlight("Deadline: March 3, 2027 (online)")
        .filter((r) => r.mark)
        .map((r) => r.text),
    ).toEqual(["March 3, 2027", "online"]);
  });
});

describe("evidence (docs/05 §3)", () => {
  const text =
    "Applications close 31 October 2026.\nLocation: Hybrid, Lagos\n\nRequirements\n\n- Go or Node";
  const evidence = [
    { field: "deadline", quote: "31 October 2026" },
    { field: "locationMode", quote: "Location: Hybrid, Lagos" },
    { field: "requirementsText", quote: "- Go or Node" },
    { field: "applyUrl", quote: "Apply now" },
  ];

  it("marks each quote with its field first, then dates and places around them", () => {
    const runs = highlight(text, evidence);
    expect(runs.map((r) => r.text).join("")).toBe(text);
    expect(runs.filter((r) => r.mark).map((r) => [r.text, r.mark, r.fields])).toEqual([
      ["31 October 2026", "evidence", ["deadline"]],
      ["Location: Hybrid, Lagos", "evidence", ["locationMode"]],
      ["- Go or Node", "evidence", ["requirementsText"]],
    ]);
  });

  it("merges a quote inside another, and skips one that overlaps without containing", () => {
    const runs = highlight("Deadline: 31 October 2026, 5pm", [
      { field: "deadline", quote: "31 October 2026, 5pm" },
      { field: "startsAt", quote: "31 October 2026" },
      { field: "x", quote: "5pm and" },
    ]);
    expect(runs.filter((r) => r.mark === "evidence").map((r) => r.fields)).toEqual([
      ["deadline", "startsAt"],
    ]);
  });

  it("counts a quote as evidence only when the text contains it", () => {
    const found = quotesFound(text, evidence);
    expect([...found.keys()]).toEqual(["deadline", "locationMode", "requirementsText"]);
  });

  it("gives each field its quote, warns on a value with none, and says nothing of an empty field", () => {
    const found = quotesFound(text, [{ field: "deadline", quote: "31 October 2026" }]);
    const sources = fieldSources(
      {
        deadlineAt: new Date("2026-10-31T22:59:00Z"),
        startsAt: null,
        locationMode: "hybrid",
        requirementsText: "",
      },
      found,
    );
    expect(sources).toEqual({ deadlineAt: "31 October 2026", locationMode: null });
  });

  it("reads stored evidence defensively", () => {
    expect(storedEvidence(null)).toEqual([]);
    expect(storedEvidence({ evidence: "x" })).toEqual([]);
    expect(
      storedEvidence({ evidence: [{ field: "deadline", quote: "q" }, { field: 1 }, null] }),
    ).toEqual([{ field: "deadline", quote: "q" }]);
  });
});
