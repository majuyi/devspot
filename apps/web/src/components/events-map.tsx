"use client";

import dynamic from "next/dynamic";
import { type ReactNode, useState } from "react";
import type { MapEvent } from "@/ui/map";

// Loaded only when a reader zooms: MapLibre and its tiles never weigh on the page itself.
const TileMap = dynamic(() => import("./tile-map"), {
  ssr: false,
  loading: () => (
    <p className="m-0 flex h-full items-center justify-center text-[13px] text-muted">
      Loading the map…
    </p>
  ),
});

const BUTTON =
  "flex size-11 items-center justify-center border-0 bg-transparent text-fg disabled:text-faint";

/**
 * The events map (docs/01 §3, board "Events map", M4.2). The outline, its dots and pills are
 * the server's, and work with no JavaScript; zooming in swaps them for a tile map of the
 * venues, loaded then and not before.
 */
export function EventsMap({
  outline,
  events,
  city,
}: {
  outline: ReactNode;
  events: MapEvent[];
  city?: string;
}) {
  const [tiles, setTiles] = useState(false);
  if (tiles) {
    return (
      <div className="relative h-[420px] w-full overflow-hidden rounded-tile border border-line lg:h-[560px]">
        <TileMap events={events} city={city} onClose={() => setTiles(false)} />
      </div>
    );
  }
  return (
    <div className="relative">
      {outline}
      <div className="absolute top-[33.8%] right-0 flex flex-col rounded-pill border border-line bg-surface">
        <button
          type="button"
          aria-label="Zoom in to the venues"
          onClick={() => setTiles(true)}
          className={`${BUTTON} border-b border-line`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button type="button" aria-label="Zoom out" disabled className={BUTTON}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M5 12h14" />
          </svg>
        </button>
      </div>
    </div>
  );
}
