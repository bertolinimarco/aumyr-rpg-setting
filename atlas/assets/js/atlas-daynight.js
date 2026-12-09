/* Day and night: the setting "day-night cycle" of the app (atlas.js), Moderno style only.

   One hour for the whole planet, the hour in the middle of the continent (the painting's centre): Aumyr is
   an Earth, a 24-hour day at an equinox for ever (no seasons yet), so the sun stands over the equator and
   the night is the half of the planet away from it.
   - the planet: the night side shaded, band by band through the twilight; the towns of the night side glow;
   - a city: at night by the hour at the centre of the view; its streets lit, lamps at two houses out of five
     (atlas-city.js `extras`: features layer "lamp", buildings `lit`), the 3D houses and light darker.
   The layers are "night-*" on top of the style (under the atlas overlays) and go with the style or the
   setting: nothing of this is left on the map when it is off. */
import { ll, W, H, fromAtlas } from "./atlas-map.js";
import { CITY_IN } from "./atlas-city.js";

const DEG = Math.PI / 180;
// the sun's elevation (degrees) at the edge of each shade band: 0 (sunset) to -15 (night), 12 bands
const BANDS = Array.from({ length: 12 }, (_, i) => -i * 15 / 11);
const SHADE = "#081230", SHADE_OPACITY = 0.1; // per band: 12 bands → about 0.7 in the depth of the night
const LAMP = "#ffc56e", STREET = "#c99a52", LIT = "#d39a55";
const NIGHT_TINT = [14, 20, 46]; // what the colours of the 3D houses turn to
const LIGHT_DAY = { anchor: "viewport", color: "#ffffff", intensity: 0.5, position: [1.15, 210, 30] }; // MapLibre's default
const LIGHT_NIGHT = { anchor: "map", color: "#9fb0ff", intensity: 0.35, position: [1.5, 200, 30] };
const TOWN = { capital: 1, city: 0.75, village: 0.4 };
const EMPTY = { type: "FeatureCollection", features: [] };

/** The longitude whose hour is the hour of the atlas: the middle of the continent */
export const refLng = () => ll(W / 2, H / 2)[0];
/** Where the sun is overhead when it is `hour` o'clock (0–24) at the middle of the continent */
const subsolar = hour => refLng() - (hour - 12) * 15;
/** The sun's elevation (degrees) at [lng, lat] */
export const sunAt = ([lng, lat], hour) => Math.asin(Math.cos(lat * DEG) * Math.cos((lng - subsolar(hour)) * DEG)) / DEG;
/** 0 by day, 1 in the night: from the sun 2° over the horizon to 10° under it */
export const darkness = elevation => Math.min(1, Math.max(0, (2 - elevation) / 12));

/** Where the sun is lower than `el` degrees: from sun + d to sun + 360 - d at each latitude (the longitudes
   may pass 180: geojson-vt wraps them round the planet) */
function nightArea(sun, el) {
  const east = [], west = [];
  for (let lat = -85; lat <= 85; lat += 2.5) {
    const c = -Math.sin(el * DEG) / Math.cos(lat * DEG);
    if (c >= 1) continue; // the sun is never that low so near the poles, at an equinox
    const d = c <= -1 ? 0 : Math.acos(c) / DEG;
    east.push([d, lat]);
    west.push([360 - d, lat]);
  }
  if (!east.length) return null;
  const start = ((sun + 180) % 360 + 360) % 360 - 180; // in -180…180, so the far edge stays under 540
  const ring = [...east, ...west.reverse()].map(([x, lat]) => [start + x, lat]);
  ring.push(ring[0]);
  return { type: "Polygon", coordinates: [ring] };
}

// colours: "#rrggbb" / "rgb(a)" → mixed towards the night by f, inside any style expression
const cv = document.createElement("canvas").getContext("2d");
function rgba(c) {
  cv.fillStyle = "#000";
  cv.fillStyle = c;
  const s = cv.fillStyle;
  if (s.startsWith("#")) return [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)).concat(1);
  const n = s.match(/[\d.]+/g).map(Number);
  return [n[0], n[1], n[2], n[3] ?? 1];
}
const isColor = v => typeof v === "string" && /^(#[0-9a-f]{3,8}|rgba?\()/i.test(v.trim());
const mix = (c, to, f) => { const [r, g, b, a] = rgba(c); return `rgba(${[r, g, b].map((v, i) => Math.round(v + (to[i] - v) * f)).join(",")},${a})`; };
const tint = (v, to, f) => (Array.isArray(v) ? v.map(x => tint(x, to, f)) : isColor(v) ? mix(v, to, f) : v);

/** Day and night on a map of atlas-map.js (`vector`). set({ on, hour }); off, the map is as it was */
export function dayNight(map, vector) {
  let on = false, hour = 12, f = -1;
  const towns = vector.places.filter(p => TOWN[p.type]).map(p => ({ w: TOWN[p.type], at: fromAtlas(p.loc) }));
  const original = new WeakMap(); // the style's own colour of each layer we tint (a new layer: a new style)
  const LAYERS = ["night-shade", "night-towns", "night-streets", "night-halo", "night-lamps"];
  const fadeIn = to => ["interpolate", ["linear"], ["zoom"], CITY_IN, 0, CITY_IN + 0.8, to];

  function addLayers() {
    for (const [id, data] of [["night-shade", EMPTY], ["night-towns", EMPTY]]) if (!map.getSource(id)) map.addSource(id, { type: "geojson", data });
    const top = map.getStyle().layers.find(l => l.id.startsWith("atlas-"))?.id; // the atlas overlays stay on top
    // the shade over the ground (the flat city too), under the 3D houses that get their own colour
    const ground = map.getLayer("city-buildings-3d") ? "city-buildings-3d" : top;
    const roadWidth = map.getPaintProperty("city-roads", "line-width") ?? 2;
    const add = (l, before) => !map.getLayer(l.id) && map.addLayer(l, before);
    add({ id: "night-shade", type: "fill", source: "night-shade", paint: { "fill-color": SHADE, "fill-opacity": SHADE_OPACITY, "fill-antialias": false } }, ground);
    add({ id: "night-towns", type: "circle", source: "night-towns", maxzoom: CITY_IN, paint: {
      "circle-color": LAMP, "circle-blur": 1,
      "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 2, ["*", 2, ["get", "w"]], 6, ["*", 7, ["get", "w"]], 10, ["*", 22, ["get", "w"]]],
      "circle-opacity": ["*", ["get", "n"], 0.75] } }, ground);
    const lamps = ["==", ["get", "layer"], "lamp"];
    add({ id: "night-streets", type: "line", source: "cities", minzoom: CITY_IN - 0.5, filter: ["==", ["get", "layer"], "roads"],
      layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": STREET, "line-width": roadWidth, "line-opacity": 0 } }, ground);
    add({ id: "night-halo", type: "circle", source: "cities", minzoom: CITY_IN - 0.5, filter: lamps, paint: {
      "circle-color": LAMP, "circle-blur": 1, "circle-opacity": 0,
      "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 4, 16, 16, 18, 50] } }, ground);
    add({ id: "night-lamps", type: "circle", source: "cities", minzoom: CITY_IN - 0.5, filter: lamps, paint: {
      "circle-color": LAMP, "circle-blur": 0.6, "circle-opacity": 0,
      "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 1, 16, ["*", 2.6, ["get", "w"]], 18, ["*", 7, ["get", "w"]]] } }, top);
  }
  function dropLayers() {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  }

  // the planet: the night side (one feature per band, stacked) and the towns in it
  function drawPlanet() {
    const sun = subsolar(hour);
    map.getSource("night-shade")?.setData({ type: "FeatureCollection",
      features: BANDS.map(el => nightArea(sun, el)).filter(Boolean).map(geometry => ({ type: "Feature", properties: {}, geometry })) });
    map.getSource("night-towns")?.setData({ type: "FeatureCollection", features: towns.map(t => ({ type: "Feature",
      properties: { w: t.w, n: darkness(sunAt(t.at, hour)) }, geometry: { type: "Point", coordinates: t.at } })).filter(t => t.properties.n > 0) });
  }
  // a city: as dark as the centre of the view
  function tintHouses(k) {
    for (const id of ["city-buildings-3d", "city-structures-3d"]) {
      const layer = map.getLayer(id);
      if (!layer) continue;
      if (!original.has(layer)) original.set(layer, map.getPaintProperty(id, "fill-extrusion-color"));
      const base = tint(original.get(layer), NIGHT_TINT, 0.7 * k);
      map.setPaintProperty(id, "fill-extrusion-color", k && id === "city-buildings-3d" ? ["case", ["has", "lit"], mix(LIT, NIGHT_TINT, 0.15 * k), base] : base);
    }
  }
  function drawCity() {
    const { lng, lat } = map.getCenter();
    const k = Math.round(darkness(sunAt([lng, lat], hour)) * 20) / 20;
    if (k === f) return;
    f = k;
    if (map.getLayer("night-streets")) {
      map.setPaintProperty("night-streets", "line-opacity", fadeIn(0.55 * k));
      map.setPaintProperty("night-halo", "circle-opacity", fadeIn(0.16 * k));
      map.setPaintProperty("night-lamps", "circle-opacity", fadeIn(0.9 * k));
    }
    tintHouses(k);
    map.setLight(k > 0.5 ? LIGHT_NIGHT : LIGHT_DAY);
  }

  const active = () => on && vector.style === "moderno";
  // again from the top at every change of style: its new layers go on top of ours
  function sync() {
    f = -1;
    dropLayers();
    if (!active()) {
      for (const id of ["night-shade", "night-towns"]) if (map.getSource(id)) map.removeSource(id);
      tintHouses(0);
      map.setLight(LIGHT_DAY);
      return;
    }
    addLayers();
    drawPlanet();
    drawCity();
  }
  map.on("moveend", () => active() && drawCity());
  vector.on("change", sync);
  return {
    set(o = {}) {
      if ("on" in o) on = o.on;
      if ("hour" in o) hour = ((o.hour % 24) + 24) % 24;
      sync();
    },
    get on() { return on; },
    get hour() { return hour; },
    /** Night (0–1) at the centre of the view */
    darkness: () => darkness(sunAt(map.getCenter().toArray(), hour)),
  };
}
