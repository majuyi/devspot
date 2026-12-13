import { type Tone, tone } from "./urgency";

/** The map's coordinate space (board "D · Map band + board"). */
export const MAP_WIDTH = 320;
export const MAP_HEIGHT = 263;

/**
 * Nigeria's outline in that space: Natural Earth's 1:50m border (public domain), in Web
 * Mercator like the tile map behind the zoom, simplified to 0.6 of a unit.
 */
export const NIGERIA_OUTLINE =
  "M287.7 10.5L299.5 27.1L302.9 45.4L311.2 47.7L313.8 51.6L312.3 62.7L312.7 67.9L310.6 70.2L303 74.8L297.3 76.3L290.1 85.2L285.8 92.3L282.7 103.6L279 107.2L277.2 119.5L270.2 123.1L268.8 126.3L267 137.2L265.1 140.9L261.3 144.1L256.6 144.8L252.3 153L250.3 161.9L246.9 167.4L246.7 171L240.2 179.3L242.7 183.3L235.4 189.3L234.7 194.2L230.8 198.5L226.6 200.6L223.2 200.5L220.7 193.1L213.7 186.7L210.3 184.7L209 185.4L207.1 189.2L205.3 189.5L200 189.2L198.4 186.5L189 192.6L185.9 198.5L178.5 204L170.4 212.1L167.2 218L163.7 233.1L157.4 244.6L156.3 245.4L154.2 244.8L153.2 243.1L149.6 240.2L149.1 240.6L151.5 247.1L150.6 249.7L133.9 250.5L131.9 249.6L131 247.2L129.1 249.8L124.6 250L119.2 245.6L121.5 248.2L121.3 250.8L117.6 253.8L115.3 254L113.9 252.7L112.7 247.4L111.3 245.4L111.9 252L113.7 254.5L107.8 255.3L106.4 251.8L105.8 255.3L98.3 256.1L98.5 252.9L95.9 256.9L90.7 255.4L80.8 247.4L75.6 234.9L78 234.3L75.7 233.7L75.1 231.5L75.2 229.5L78.6 228.4L79.9 226L75.6 227.8L70.8 224.4L71.3 223.4L75.8 223.4L77.5 222.4L74.7 222.1L74.1 219.9L72.8 221.6L70.1 222.6L68.6 221.6L68.1 218.4L62.1 211.6L51 203.3L43.1 201.7L26.6 201.7L25.7 201.3L33.5 197.2L32.6 196.8L25.2 198.7L22.8 202L6.5 202.8L8.3 193.9L6.9 186.9L7.8 184.6L7.7 176.1L8.6 174L6.9 170.3L6 163.6L8.3 133L15.3 132.1L17.9 125.9L17.6 122.5L22.6 116.8L22.5 113.9L28.5 110.5L29.6 108L30.8 103.9L29 101.1L29.7 98.9L31.6 96.9L34.3 96.7L35.5 91L33.6 88L32.6 79.8L26.7 71.5L26.8 68.8L28.4 65.3L31.2 61.8L29.9 58.5L30.6 56.3L30.8 41.6L38.5 35.1L40.9 30.9L43.7 17L50.8 12L61.1 9L71.9 9.1L78.4 6L96.2 11.6L99.2 11.7L106.7 18.3L112.2 26.3L115.7 28.9L118.7 29.1L121.7 26.9L126.5 26.3L138.7 20.1L145.5 21.4L162.4 31.6L174.1 33.9L184.7 34.2L192.8 25.6L195.8 23.7L199.4 22L206.9 20.4L219.4 19.3L231.1 19.8L246 24.1L249.3 26.8L258.2 26.7L259.4 24L263.1 20.5L268.7 17.3L277 14L280.4 11.4Z";

// The outline's frame in Mercator units (radians): its west and north edges, and the scale
// that fits it to MAP_WIDTH with a 6-unit margin.
const WEST = 0.04688015457380589;
const NORTH = -0.24452802014152436;
const SCALE = 1477.8438232708588;

/**
 * Longitude and latitude to the outline's space, by the outline's own projection (Web
 * Mercator), so a dot sits where the tile map puts the same place.
 */
export function project(lat: number, lng: number): { x: number; y: number } {
  const round = (n: number) => Math.round(n * 10) / 10;
  const x = (lng * Math.PI) / 180;
  const y = -Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return { x: round((x - WEST) * SCALE + 6), y: round((y - NORTH) * SCALE + 6) };
}

/**
 * Dot radius by open count: 9 for one item and 15 for five, as on the board. The square
 * root keeps area in proportion; the cap keeps a busy city from covering its neighbours.
 */
export function dotRadius(count: number): number {
  return Math.round(Math.min(20, 4 + 5 * Math.sqrt(Math.max(1, count))) * 10) / 10;
}

type Next = { nextDeadlineAt: string | null; nextStartsAt: string | null };

const RANK: Record<Tone, number> = { red: 2, amber: 1, none: 0, closed: 0 };

/**
 * The colour of a place: that of the most urgent item there, by the rules a row uses
 * (docs/07 §3). The soonest deadline and the soonest event start decide it between them.
 */
export function placeTone(place: Next, now: Date): Exclude<Tone, "closed"> {
  const item = { status: "published", deadlineKind: "fixed" } as const;
  const tones = [
    tone({ ...item, kind: "job", deadlineAt: place.nextDeadlineAt, startsAt: null }, now),
    tone(
      {
        ...item,
        kind: "event",
        deadlineKind: "unknown",
        deadlineAt: null,
        startsAt: place.nextStartsAt,
      },
      now,
    ),
  ];
  const worst = tones.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
  return worst === "closed" ? "none" : worst;
}

/** A city pill on the events map: the dot it labels, and its text. */
export type PillInput = { city: string; name: string; count: number; x: number; y: number };
export type PlacedPill<T extends PillInput = PillInput> = T & {
  left: number;
  top: number;
  width: number;
};

export const PILL_HEIGHT = 30;
/** Where the zoom buttons sit on the map (board "Events map"): no pill goes under them. */
export const ZOOM_BOX = { left: MAP_WIDTH - 44, top: 96, width: 44, height: 89 };

/** About how wide a pill is: dot, gap, the name at 12.5px, gap, the count. */
export function pillWidth(name: string, count: number): number {
  return Math.ceil(9 + 6 + 6 + name.length * 6.9 + 6 + String(count).length * 7.6 + 11);
}

type Box = { left: number; top: number; width: number; height: number };
const overlaps = (a: Box, b: Box, gap = 3) =>
  a.left < b.left + b.width + gap &&
  b.left < a.left + a.width + gap &&
  a.top < b.top + b.height + gap &&
  b.top < a.top + a.height + gap;

/**
 * Places each city's pill beside its dot (docs/07, board "Events map"): right of it, else
 * left, else above or below (slid sideways to fit), inside the map and clear of the zoom buttons and every pill
 * already placed. Cities come most events first, so a crowded corner keeps its biggest
 * names; a pill with no room is returned in `overflow`, for the row under the map.
 */
export function placePills<T extends PillInput>(
  pills: T[],
): { placed: PlacedPill<T>[]; overflow: T[] } {
  const placed: PlacedPill<T>[] = [];
  const overflow: T[] = [];
  const taken: Box[] = [ZOOM_BOX];
  for (const p of pills) {
    const width = pillWidth(p.name, p.count);
    const mid = p.y - PILL_HEIGHT / 2;
    // Above or below, a pill slides sideways to stay inside the map (Port Harcourt's, on the
    // board, sits under its dot and left of it).
    const centred = Math.min(Math.max(p.x - width / 2, 0), MAP_WIDTH - width);
    const tries: Box[] = [
      { left: p.x + 8, top: mid, width, height: PILL_HEIGHT },
      { left: p.x - 8 - width, top: mid, width, height: PILL_HEIGHT },
      { left: centred, top: p.y - 8 - PILL_HEIGHT, width, height: PILL_HEIGHT },
      { left: centred, top: p.y + 8, width, height: PILL_HEIGHT },
    ];
    const fits = tries.find(
      (b) =>
        b.left >= 0 &&
        b.top >= 0 &&
        b.left + b.width <= MAP_WIDTH &&
        b.top + b.height <= MAP_HEIGHT &&
        !taken.some((t) => overlaps(b, t)),
    );
    if (!fits) {
      overflow.push(p);
      continue;
    }
    taken.push(fits);
    placed.push({ ...p, left: Math.round(fits.left), top: Math.round(fits.top), width });
  }
  return { placed, overflow };
}

/** An in-person event as the events map needs it (docs/01 §3, M4.2). */
export type MapEvent = {
  slug: string;
  title: string;
  startsAt: string;
  city: string;
  /** The venue's pin (M4.1), when it has one. */
  lat: number | null;
  lng: number | null;
};
