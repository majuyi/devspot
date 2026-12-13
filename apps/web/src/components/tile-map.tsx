"use client";

import { findCity } from "@devspot/schema";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { MapEvent } from "@/ui/map";
import { formatDate } from "@/ui/time";

// OpenFreeMap (docs/01 §3): no key, OpenStreetMap data, credited by the attribution control.
const STYLE = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
/** Nigeria in view, as [west, south, east, north]. */
const NIGERIA: [number, number, number, number] = [2.6, 4.2, 14.7, 13.9];

type Point = { type: "Point"; coordinates: [number, number] };

// MapLibre finds its worker beside its own module, which bundling moves; the bundler emits
// the worker file as an asset instead, and this is its address.
maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * The tile map behind the events map's zoom (M4.2): a pin per event with a venue (M4.1),
 * clustered; a pin opens the event's title, start and link; the list beside it is what is in
 * view. Events with no venue pin are counted and stay in the page's list.
 */
export default function TileMap({
  events,
  city,
  onClose,
}: {
  events: MapEvent[];
  city?: string;
  onClose: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const pinned = events.filter((e) => e.lat !== null && e.lng !== null);
  const [inView, setInView] = useState<MapEvent[]>(pinned);

  // The map is made once per opening: the events and the city come with that opening.
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once, on purpose
  useEffect(() => {
    if (!box.current) return;
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const place = city ? findCity(city) : undefined;
    const map = new maplibregl.Map({
      container: box.current,
      style: dark ? STYLE.dark : STYLE.light,
      ...(place ? { center: [place.lng, place.lat], zoom: 11 } : { bounds: NIGERIA }),
      attributionControl: { compact: true },
      fadeDuration: still ? 0 : 300,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const show = () => {
      const b = map.getBounds();
      setInView(pinned.filter((e) => b.contains([e.lng as number, e.lat as number])));
    };
    map.on("load", () => {
      map.addSource("events", {
        type: "geojson",
        cluster: true,
        clusterRadius: 40,
        data: {
          type: "FeatureCollection",
          features: pinned.map((e) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [e.lng as number, e.lat as number] },
            properties: { slug: e.slug, title: e.title, startsAt: e.startsAt },
          })),
        },
      });
      const fg = token("--fg") || "#111316";
      const bg = token("--bg") || "#F6F7F8";
      map.addLayer({
        id: "clusters",
        type: "circle",
        source: "events",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": fg,
          "circle-radius": 16,
          "circle-stroke-color": bg,
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "cluster-count",
        type: "symbol",
        source: "events",
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12 },
        paint: { "text-color": bg },
      });
      map.addLayer({
        id: "pins",
        type: "circle",
        source: "events",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": fg,
          "circle-radius": 7,
          "circle-stroke-color": bg,
          "circle-stroke-width": 2,
        },
      });
      show();
    });
    map.on("moveend", show);
    map.on("click", "clusters", async (e) => {
      const feature = e.features?.[0];
      const id = feature?.properties?.cluster_id;
      const source = map.getSource("events") as maplibregl.GeoJSONSource | undefined;
      if (!feature || id === undefined || !source) return;
      const zoom = await source.getClusterExpansionZoom(id);
      const [lng, lat] = (feature.geometry as unknown as Point).coordinates;
      map.easeTo({ center: [lng, lat], zoom, duration: still ? 0 : 400 });
    });
    map.on("click", "pins", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const { slug, title, startsAt } = f.properties as {
        slug: string;
        title: string;
        startsAt: string;
      };
      const body = document.createElement("div");
      const link = document.createElement("a");
      link.href = `/o/${encodeURIComponent(slug)}`;
      link.textContent = title;
      link.className = "font-semibold underline underline-offset-2";
      const when = document.createElement("p");
      when.className = "m-0 text-[12px]";
      when.textContent = `Starts ${formatDate(new Date(startsAt))}`;
      body.append(link, when);
      new maplibregl.Popup({ closeButton: true, maxWidth: "240px" })
        .setLngLat((f.geometry as unknown as Point).coordinates)
        .setDOMContent(body)
        .addTo(map);
    });
    for (const layer of ["clusters", "pins"]) {
      map.on("mouseenter", layer, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", layer, () => {
        map.getCanvas().style.cursor = "";
      });
    }
    return () => map.remove();
  }, []);

  const unpinned = events.length - pinned.length;
  return (
    <div className="flex h-full flex-col">
      <section ref={box} className="min-h-0 flex-1" aria-label="Map of event venues" />
      <div className="flex max-h-[40%] flex-col gap-1 overflow-y-auto border-t border-line bg-surface px-3 py-2 text-[13px]">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-semibold">
            {inView.length} {inView.length === 1 ? "event" : "events"} in view
          </span>
          <button
            type="button"
            onClick={onClose}
            className="border-0 bg-transparent text-[13px] text-muted underline underline-offset-2"
          >
            Back to the outline
          </button>
        </div>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {inView.map((e) => (
            <li key={e.slug}>
              <a href={`/o/${e.slug}`} className="underline underline-offset-2">
                {e.title}
              </a>{" "}
              <span className="text-muted">· {formatDate(new Date(e.startsAt))}</span>
            </li>
          ))}
        </ul>
        {unpinned ? (
          <p className="m-0 text-[12px] text-faint">
            {unpinned} {unpinned === 1 ? "event has" : "events have"} no map location yet; the list
            below has {unpinned === 1 ? "it" : "them"}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
