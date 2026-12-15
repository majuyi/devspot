import { CITIES } from "@devspot/schema";
import { describe, expect, it } from "vitest";
import {
  dotRadius,
  MAP_HEIGHT,
  MAP_WIDTH,
  NIGERIA_OUTLINE,
  PILL_HEIGHT,
  pillWidth,
  placePills,
  placeTone,
  project,
  ZOOM_BOX,
} from "@/ui/map";

const NOW = new Date("2026-11-04T12:00:00Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

describe("map projection", () => {
  it("puts every city in the list inside Nigeria's border", () => {
    const ring = [...NIGERIA_OUTLINE.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ]);
    // Ray casting: a point is inside when a ray from it crosses the border an odd number of times.
    const inside = ({ x, y }: { x: number; y: number }) => {
      let odd = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i] as [number, number];
        const [xj, yj] = ring[j] as [number, number];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
      }
      return odd;
    };
    expect(ring.length).toBeGreaterThan(100);
    for (const c of CITIES) expect(inside(project(c.lat, c.lng)), c.slug).toBe(true);
  });

  it("keeps every city in the list inside the picture, north above south", () => {
    for (const c of CITIES) {
      const p = project(c.lat, c.lng);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(MAP_WIDTH);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(MAP_HEIGHT);
    }
    expect(project(12, 8.5).y).toBeLessThan(project(6.5, 3.4).y);
    expect(project(9, 7.5).x).toBeGreaterThan(project(6.5, 3.4).x);
  });
});

describe("dot radius", () => {
  it.each([
    [1, 9],
    [5, 15.2],
    [10, 19.8],
    [11, 20],
    [500, 20],
  ])("%i open is radius %f", (count, r) => {
    expect(dotRadius(count)).toBe(r);
  });
});

describe("place colour: the most urgent item there (docs/07 §3)", () => {
  const place = (deadline: number | null, start: number | null) => ({
    nextDeadlineAt: deadline === null ? null : inHours(deadline),
    nextStartsAt: start === null ? null : inHours(start),
  });
  it.each([
    ["a deadline in 47 hours", place(47, null), "red"],
    ["a deadline in 49 hours", place(49, null), "amber"],
    ["a deadline in 6 days", place(6 * 24, null), "amber"],
    ["a deadline in 8 days", place(8 * 24, null), "none"],
    ["an event in 3 days", place(null, 72), "amber"],
    ["an event in 9 days", place(null, 9 * 24), "none"],
    ["a far deadline and an event this week", place(30 * 24, 48), "amber"],
    ["a deadline tomorrow and an event this week", place(20, 48), "red"],
    ["nothing dated", place(null, null), "none"],
  ] as const)("%s is %s", (_, p, tone) => {
    expect(placeTone(p, NOW)).toBe(tone);
  });
});

describe("pills on the events map (board Events map, M4.2)", () => {
  const pill = (slug: string, count = 1) => {
    const c = CITIES.find((x) => x.slug === slug);
    if (!c) throw new Error(slug);
    return { city: slug, name: c.name, count, ...project(c.lat, c.lng) };
  };
  const clear = (placed: ReturnType<typeof placePills>["placed"]) => {
    for (const [i, a] of placed.entries()) {
      expect(a.left).toBeGreaterThanOrEqual(0);
      expect(a.top).toBeGreaterThanOrEqual(0);
      expect(a.left + a.width).toBeLessThanOrEqual(MAP_WIDTH + 1);
      expect(a.top + PILL_HEIGHT).toBeLessThanOrEqual(MAP_HEIGHT + 1);
      for (const b of [...placed.slice(i + 1), { ...ZOOM_BOX, height: ZOOM_BOX.height }]) {
        const h = "height" in b ? (b.height as number) : PILL_HEIGHT;
        const apart =
          a.left + a.width <= b.left ||
          b.left + b.width <= a.left ||
          a.top + PILL_HEIGHT <= b.top ||
          b.top + h <= a.top;
        expect(apart, `${a.city} and ${"city" in b ? b.city : "the zoom buttons"}`).toBe(true);
      }
    }
  };

  it("places production's cities of 28 November, none overlapping", () => {
    const cities = [
      "ibadan",
      "lagos",
      "aba",
      "asaba",
      "benin-city",
      "enugu",
      "kano",
      "lokoja",
      "osogbo",
      "port-harcourt",
    ];
    const { placed, overflow } = placePills(cities.map((c) => pill(c)));
    clear(placed);
    expect(placed.length + overflow.length).toBe(cities.length);
    expect(placed.map((p) => p.city)).toEqual(expect.arrayContaining(["ibadan", "lagos", "kano"]));
  });

  it("when every city has events, the crowded ones go under the map, never on top", () => {
    const { placed, overflow } = placePills(CITIES.map((c, i) => pill(c.slug, CITIES.length - i)));
    clear(placed);
    expect(placed.length + overflow.length).toBe(CITIES.length);
    expect(overflow.length).toBeGreaterThan(0);
  });

  it("a pill is about as wide as its words", () => {
    expect(pillWidth("Port Harcourt", 12)).toBeGreaterThan(pillWidth("Aba", 1));
  });
});
