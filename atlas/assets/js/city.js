/* City maps: the image of a map (place.map.img, from `npm run sync`) as a view of its
   own over the atlas, like entering a city in a game: the image to pan and zoom, its numbered places and
   districts as markers, their texts from the site in the side panel, and the way back to the world map.

   openCity(atlas, place, { onClose }) → { close }
   The image is a MapLibre image source around 0°, 0° (a few km, so Web Mercator leaves it square): the same
   gestures as the world map. Positions are [x, y] in thousandths of the image from the top left. */
import { esc } from "./atlas-core.js";

const S = 0.05; // half the side of the image, in degrees
const at = ([x, y]) => [-S + (2 * S * x) / 1000, S - (2 * S * y) / 1000];

export function openCity(atlas, place, { onClose } = {}) {
  const { ml, ui, lang, regionName, asset } = atlas;
  const C = ui.city;
  const { img, districts, sites } = place.map;
  const items = [...sites.map((s, i) => ({ ...s, kind: "site", key: `s${i}` })), ...districts.map((d, i) => ({ ...d, kind: "district", key: `d${i}` }))];
  const byKey = new Map(items.map(i => [i.key, i]));

  const root = document.createElement("div");
  root.className = "atlas-city";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", `${C.title}: ${place.name}`);
  const region = regionName(place);
  root.innerHTML =
    `<nav class="atlas-city-bar" aria-label="${esc(C.path)}">` +
    `<button type="button" class="atlas-city-back" data-back title="${esc(C.back)}" aria-label="${esc(C.back)}"></button>` +
    `<ol><li><button type="button" data-back>Aumyr</button></li>` +
    (region ? `<li><button type="button" data-back>${esc(region)}</button></li>` : "") +
    `<li aria-current="page">${esc(place.name)}</li></ol></nav>` +
    `<div class="atlas-city-map"></div>` +
    `<aside class="atlas-panel atlas-city-panel"></aside>`;
  document.body.append(root);
  document.body.classList.add("in-city");
  const panel = root.querySelector(".atlas-city-panel");

  const map = new ml.Map({
    container: root.querySelector(".atlas-city-map"),
    style: {
      version: 8,
      sources: { city: { type: "image", url: asset(img), coordinates: [at([0, 0]), at([1000, 0]), at([1000, 1000]), at([0, 1000])] } },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#1e1c19" } },
        { id: "city", type: "raster", source: "city", paint: { "raster-fade-duration": 0 } },
      ],
    },
    bounds: [at([0, 1000]), at([1000, 0])],
    fitBoundsOptions: { padding: 20 },
    maxBounds: [at([-1500, 2500]), at([2500, -1500])], // room for the panel beside the image
    renderWorldCopies: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  // the markers once the image is there
  map.once("idle", () => root.classList.add("is-ready"));
  // as close as 4 screen px per image px (the image is 980–1920 px wide); as far as the whole image
  // the whole image beside the panel (desktop) or above it (phones)
  const fit = () => {
    const pad = 20, [left, bottom] = panelSide();
    const w = map.getContainer().clientWidth - left - pad * 2, h = map.getContainer().clientHeight - bottom - pad * 2;
    map.fitBounds([at([0, 1000]), at([1000, 0])], { padding: { top: pad + 44, left: left + pad, right: pad, bottom: bottom + pad }, animate: false });
    map.setMinZoom(map.getZoom() - 0.5);
    map.setMaxZoom(map.getZoom() + Math.log2(4 * 1000 / Math.min(w, h)));
  };

  // Markers: our numbers over the painted ones; the districts are the names painted on the image, so their
  // marker is an invisible area over the name, as big as the name at this zoom (--k: screen px per thousandth)
  const markers = new Map();
  for (const it of items) {
    if (!it.at) continue;
    const el = document.createElement("button");
    el.type = "button";
    el.className = `atlas-city-mark is-${it.kind}`;
    el.dataset.key = it.key;
    el.title = it.name;
    el.setAttribute("aria-label", it.name);
    if (it.n) el.textContent = it.n;
    el.addEventListener("click", e => { e.stopPropagation(); select(it.key, { move: false }); });
    markers.set(it.key, new ml.Marker({ element: el }).setLngLat(at(it.at)).addTo(map));
  }
  const scale = () => {
    const a = map.project(at([0, 0])), b = map.project(at([1000, 0]));
    root.style.setProperty("--k", `${(b.x - a.x) / 1000}px`);
  };
  map.on("zoom", scale);

  /* ---------- Panel: the city and its lists, or one place or district with its text ---------- */
  const list = (title, kind) => {
    const xs = items.filter(i => i.kind === kind);
    if (!xs.length) return "";
    return `<section class="atlas-panel-section"><h3>${esc(title)}</h3><ul class="atlas-list atlas-city-list">` +
      xs.map(i => `<li><button type="button" data-key="${i.key}"${i.at ? "" : ` class="is-unmarked"`}>` +
        `<span class="atlas-city-n${kind === "district" ? " is-district" : ""}">${i.n ?? ""}</span><span>${esc(i.name)}</span></button></li>`).join("") +
      `</ul></section>`;
  };
  function home() {
    current = null;
    for (const m of markers.values()) m.getElement().classList.remove("is-on");
    panel.innerHTML = `<div class="atlas-panel-body"><h2>${esc(place.name)}</h2>` +
      `<div class="atlas-card-meta">${esc([C.title, region].filter(Boolean).join(" · "))}</div>` +
      (place.pop ? `<p>${esc(place.pop)}</p>` : "") +
      list(C.sites, "site") + list(C.districts, "district") +
      (place.link ? `<p class="atlas-city-more"><a class="atlas-card-link" href="${esc(place.link)}" target="_blank" rel="noopener">${esc(ui.readMore)} →</a></p>` : "") +
      `</div>`;
    panel.scrollTop = 0;
  }
  let current = null;
  function select(key, { move = true } = {}) {
    const it = byKey.get(key);
    if (!it) return;
    current = key;
    for (const [k, m] of markers) m.getElement().classList.toggle("is-on", k === key);
    panel.innerHTML = `<div class="atlas-panel-body">` +
      `<button type="button" class="atlas-city-up" data-home>‹ ${esc(place.name)}</button>` +
      `<h2>${it.n ? `<span class="atlas-city-n">${it.n}</span>` : ""}${esc(it.name)}</h2>` +
      `<div class="atlas-card-meta">${esc(it.kind === "site" ? C.site : C.district)}</div>` +
      (it.text ?? []).map(t => `<p>${esc(t)}</p>`).join("") +
      (it.link ? `<p class="atlas-city-more"><a class="atlas-card-link" href="${esc(it.link)}" target="_blank" rel="noopener">${esc(ui.readMore)} →</a></p>` : "") +
      `</div>`;
    panel.scrollTop = 0;
    if (move && it.at) map.flyTo({ center: at(it.at), zoom: Math.max(map.getZoom(), map.getMinZoom() + 1.5), offset: panelOffset(), duration: 700 });
  }
  // the panel covers the left (desktop) or the bottom (phones) of the map: [left, bottom] px
  const panelSide = () => (matchMedia("(max-width: 600px)").matches ? [0, panel.offsetHeight] : [panel.offsetWidth + 10, 0]);
  const panelOffset = () => { const [l, b] = panelSide(); return [l / 2, -b / 2]; };
  panel.addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    if ("home" in t.dataset) home();
    else if (t.dataset.key) select(t.dataset.key);
  });
  root.querySelector(".atlas-city-bar").addEventListener("click", e => e.target.closest("[data-back]") && close());
  const onKey = e => {
    if (e.key !== "Escape" || e.target.closest?.("input, textarea")) return;
    e.stopPropagation();
    current ? home() : close();
  };
  document.addEventListener("keydown", onKey, true);
  home();
  fit(); // with the panel filled: the image beside it from the start
  scale();

  function close() {
    document.removeEventListener("keydown", onKey, true);
    map.remove();
    root.remove();
    document.body.classList.remove("in-city");
    onClose?.();
  }
  return { close, place, lang };
}
