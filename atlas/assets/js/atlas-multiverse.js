/* The Multiverse (src/multiverse.yml, the site's page multiverse/): a diagram above the planet, not a map — no
   distances, no routes, no hex grid. Zooming out past the globe (or its button) the planet shrinks into the
   Material Plane at the middle of the diagram; zooming back in (or the planet's card) goes down to it again.
   It is a scheme, esoteric on purpose (as the sephirot of a Tree of Life), not a place: no sky, no globe, the
   planes are signs. Styles: Legacy is the painting of the site with its planes to click; Modern draws it in flat
   colours, Classic (and Hex: no hexes up here) in ink on paper. The planes' cards are the app's (atlas.js). */
import { esc } from "./atlas-core.js";

const NS = "http://www.w3.org/2000/svg";
const SPIN = 700; // ms of the way in and out

/* The look of each style: the ground, the lines, the ink of the planes and of their names. Modern: flat colours
   among the stars, names in the type of the interface (as the modern map). Classic: ink on paper, hatching
   instead of colours, names in the title type (as a drawn plate) */
const THEMES = {
  moderno: { look: "flat", cls: "is-space", line: "#9fb3d6", ink: "#fff", fill: "#1d2c44", label: "#e9eef8", halo: "#0b1220" },
  classic: { look: "ink", cls: "is-paper", line: "#3b3022", ink: "#2c2418", fill: "#f3e9d2", label: "#2c2418", halo: "#f3e9d2" },
};
// the flat colours of the planes (Modern), after the painting: the gold of Order, the fire of the Vortex…
const FLAT = { vortex: "#f2913d", material: "#3b82c4", order: "#e3c565", chaos: "#a86fd1", time: "#4fb3a9", ethereal: "#b8c9d6",
  positive: "#ffffff", negative: "#000000", shadow: "#4a4f5a", upper: "#f1e2a6", lower: "#d0584d", crossroad: "#8fa3c4",
  beyond: "#6f5aa8", reverse: "#c9ced8", dreams: "#7c8fd6" };
const DARK_GLYPH = new Set(["order", "upper", "ethereal", "positive"]);

/* A plane as a small drawing at (x, y) of radius r, after the painting: the symbols of Order and Chaos (Λ Ω),
   the spheres of the parallel planes, the planet for the Material Plane */
function planeSvg(p, t, uid) {
  const [x, y] = p.at, r = p.r, g = id => `${uid}-${id}`, flat = t.look === "flat";
  const ring = (rr, w = 3, c = t.ink, extra = "") => `<circle cx="${x}" cy="${y}" r="${rr}" fill="none" stroke="${c}" stroke-width="${w}" ${extra}/>`;
  const disc = (rr, fill, stroke = t.ink, w = 3) => `<circle cx="${x}" cy="${y}" r="${rr}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
  const glyph = (ch, size, c = t.ink) => `<text x="${x}" y="${y}" dy="0.36em" text-anchor="middle" font-size="${size}" fill="${c}" class="atlas-mv-glyph">${ch}</text>`;
  const rays = (r0, r1, n = 36) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return `M${x + c * r0} ${y + s * r0}L${x + c * r1} ${y + s * r1}`;
  }).join("");
  const s = r * 0.42; // the hourglass of Time
  const hourglass = c => `<path d="M${x - s} ${y - s * 1.2}h${s * 2}M${x - s} ${y + s * 1.2}h${s * 2}M${x - s * 0.8} ${y - s * 1.2}C${x - s * 0.8} ${y - s * 0.2} ${x} ${y - s * 0.2} ${x} ${y}S${x - s * 0.8} ${y + s * 0.2} ${x - s * 0.8} ${y + s * 1.2}M${x + s * 0.8} ${y - s * 1.2}C${x + s * 0.8} ${y - s * 0.2} ${x} ${y - s * 0.2} ${x} ${y}S${x + s * 0.8} ${y + s * 0.2} ${x + s * 0.8} ${y + s * 1.2}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>` +
    `<path d="M${x - s * 0.55} ${y + s * 1.1}Q${x} ${y + s * 0.35} ${x + s * 0.55} ${y + s * 1.1}z" fill="${c}"/>`;
  // the sign of the Material Plane: the world as a sigil (a meridian, the equator, a parallel each side)
  const sigil = (c, w) => `<g fill="none" stroke="${c}" stroke-width="${w}"><ellipse cx="${x}" cy="${y}" rx="${r * 0.36}" ry="${r * 0.72}"/><path d="M${x - r * 0.72} ${y}H${x + r * 0.72}M${x - r * 0.6} ${y - r * 0.38}H${x + r * 0.6}M${x - r * 0.6} ${y + r * 0.38}H${x + r * 0.6}"/></g>`;
  const land = (fill, stroke, w = 1.5) => `<path d="M${x - r * 0.65} ${y - r * 0.35}c${r * 0.2}-${r * 0.3} ${r * 0.65}-${r * 0.4} ${r * 0.95}-${r * 0.2}s${r * 0.5} ${r * 0.05} ${r * 0.6} ${r * 0.3}-${r * 0.1} ${r * 0.55}-${r * 0.35} ${r * 0.65}-${r * 0.35} ${r * 0.3}-${r * 0.65} ${r * 0.25}-${r * 0.5}-${r * 0.15}-${r * 0.6}-${r * 0.4}-${r * 0.15}-${r * 0.4} ${r * 0.05}-${r * 0.6}z" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
  const beyond = (fill, stroke) => { const w = r * 1.35; return `<path d="M${x - w} ${y - r * 0.75}H${x + w}L${x} ${y + r * 1.55}z" fill="${fill}" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/>`; };

  if (flat) {
    // flat discs of colour with a thin edge, white (or dark) signs: no shading, no glow
    const c = FLAT[p.kind] ?? "#8fa3c4", sign = DARK_GLYPH.has(p.kind) ? "#1d2c44" : "#fff", edge = "#0b1220";
    switch (p.kind) {
      case "vortex": return disc(r, "#2e86ab", edge, 2) + disc(r * 0.74, "#1d2c44", "none", 0) + disc(r * 0.55, c, "none", 0) + disc(r * 0.3, "#ffd07a", "none", 0);
      case "material": return disc(r, c, edge, 2) + sigil("#fff", 2.2) + `<circle cx="${x}" cy="${y}" r="${r * 0.16}" fill="#fff"/>`;
      case "order": case "chaos": case "upper": case "lower": return disc(r, c, edge, 2) + glyph(p.kind === "order" || p.kind === "upper" ? "Λ" : "Ω", r * 0.8, sign);
      case "time": return disc(r, c, edge, 2) + hourglass(sign);
      case "negative": return disc(r, c, "#6b7d9c", 2);
      case "crossroad": return disc(r, c, edge, 2) + ring(r * 0.55, 4, "#fff");
      case "beyond": return beyond(c, edge);
      case "void": return ring(r * 0.9, 3, "#8fa3c4", 'stroke-dasharray="6 5"');
      default: return disc(r, c, edge, 2);
    }
  }
  // ink on paper: hatching for the shades, stipple for the mist
  const pat = (id, body, size = 7) => `<pattern id="${g(id)}" width="${size}" height="${size}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">${body}</pattern>`;
  switch (p.kind) {
    case "vortex": {
      // rings around a spiral, the winds going out
      const sp = Array.from({ length: 60 }, (_, i) => { const a = i * 0.32, rr = (i / 60) * r * 0.5; return `${i ? "L" : "M"}${(x + Math.cos(a) * rr).toFixed(1)} ${(y + Math.sin(a) * rr).toFixed(1)}`; }).join("");
      return disc(r, t.fill) + `<path d="${rays(r * 1.06, r * 1.3, 48)}" stroke="${t.ink}" stroke-width="2"/>` + ring(r * 0.78, 2) + ring(r * 0.58, 2.5) +
        `<path d="${sp}" fill="none" stroke="${t.ink}" stroke-width="2.4" stroke-linecap="round"/>`;
    }
    case "material":
      // a globe in ink: meridians, the equator, the continent
      return disc(r, t.fill) + ring(r * 0.86, 1.5) + sigil(t.ink, 2) + `<circle cx="${x}" cy="${y}" r="${r * 0.16}" fill="${t.ink}"/>`;
    case "order": case "chaos":
      return disc(r, t.fill) + `<path d="${rays(r * 0.62, r * 0.92)}" stroke="${t.ink}" stroke-width="2.4"/>` + disc(r * 0.55, t.fill, t.ink, 2) + glyph(p.kind === "order" ? "Λ" : "Ω", r * 0.62);
    case "upper": case "lower":
      return disc(r, t.fill) + ring(r * 0.78, 2) + `<circle cx="${x}" cy="${y}" r="${r * 0.42}" fill="${t.ink}"/>` + glyph(p.kind === "upper" ? "Λ" : "Ω", r * 0.48, t.fill);
    case "time": return disc(r, t.fill) + ring(r * 0.82, 2) + hourglass(t.ink);
    case "ethereal":
      return `<defs>${pat("st", `<circle cx="2" cy="2" r="1.1" fill="${t.ink}"/>`, 6)}</defs>` + `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${g("st")})" stroke="${t.ink}" stroke-width="2.4" stroke-dasharray="6 5"/>`;
    case "shadow":
      return `<defs>${pat("hx", `<path d="M0 0V7M3.5 0V7" stroke="${t.ink}" stroke-width="1.6"/><path d="M0 0H7" stroke="${t.ink}" stroke-width="1.2"/>`)}</defs>` + disc(r, `url(#${g("hx")})`, t.ink, 3);
    case "positive": return disc(r, t.fill, t.ink, 2.4) + `<path d="${rays(r * 1.12, r * 1.45, 24)}" stroke="${t.ink}" stroke-width="2"/>`;
    case "negative": return disc(r, t.ink, t.ink, 3);
    case "crossroad": return disc(r, t.fill) + ring(r * 0.74, 2) + ring(r * 0.5, 1.5);
    case "beyond": return beyond(t.fill, t.ink);
    case "void": return ring(r * 0.9, 2.4, t.ink, 'stroke-dasharray="5 5"'); // the Void: around everything, nothing in it
    default: return disc(r, t.fill);
  }
}

/** A plane as a small drawing for the cards and lists, in the look of the style (on a white card) */
let icons = 0;
export function planeIcon(p, style = "classic") {
  const t = style === "moderno" ? { ...THEMES.moderno } : { ...THEMES.classic, fill: "#fff" }, r = p.kind === "vortex" ? 30 : p.kind === "positive" ? 30 : 34;
  return `<svg class="atlas-mv-icon" viewBox="0 0 100 100" aria-hidden="true">${planeSvg({ ...p, at: [50, p.kind === "beyond" ? 44 : 50], r }, t, `mvi${++icons}`)}</svg>`;
}

export function multiverseView({ map, data, ui, style, onSelect, onLeave, onChange }) {
  const M = ui.multiverse;
  const [W, H] = data.size;
  const placed = data.planes.filter(p => p.at);
  const byId = new Map(data.planes.map(p => [p.id, p]));
  const container = map.getContainer();
  const el = document.createElement("div");
  el.className = "atlas-mv";
  el.hidden = true;
  el.innerHTML = `<div class="atlas-mv-stage"></div>`;
  // above the map and its names, below the controls and the panel
  container.append(el);
  const stage = el.querySelector(".atlas-mv-stage");
  let open_ = false, current = null, drawn = null;

  const lineOf = ([a, b]) => [byId.get(a), byId.get(b)];
  // the line from the edge of one plane to the edge of the other
  function segment(a, b) {
    const [x0, y0] = a.at, [x1, y1] = b.at, d = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / d, uy = (y1 - y0) / d;
    const ra = a.r + 6, rb = b.r + 6;
    return [x0 + ux * ra, y0 + uy * ra, x1 - ux * rb, y1 - uy * rb];
  }
  // under each plane; the Vortex's on its right, where the painting is empty (under it is the Plane of Time)
  const labelAt = p => (p.kind === "vortex" ? [p.at[0] + p.r * 1.3 + 14, p.at[1] - 6] : p.kind === "beyond" ? [p.at[0], p.at[1] + p.r * 1.55 + 30] : [p.at[0], p.at[1] + p.r + 34]);

  function draw() {
    const s = style(), legacy = s === "legacy" && data.image;
    const key = legacy ? "legacy" : s === "moderno" ? "moderno" : "classic";
    if (drawn === key) return;
    drawn = key;
    const t = THEMES[key] ?? THEMES.classic;
    el.className = `atlas-mv ${legacy ? "is-legacy" : t.cls}`;
    const uid = `mv${Math.random().toString(36).slice(2, 7)}`;
    /* the construction of the scheme, faint behind it (as the arcs of the painting): circles around the Material
       Plane through its rows of planes, and the two that meet at the Vortex and at Elsewhere */
    const m = byId.get("material")?.at ?? [W / 2, H / 2], top = byId.get("vortex")?.at, low = byId.get("beyond")?.at;
    const geometry = [200, 404, 605].map(rr => `<circle cx="${m[0]}" cy="${m[1]}" r="${rr}"/>`).join("") +
      (top && low ? [top, low].map(c => `<circle cx="${c[0]}" cy="${c[1]}" r="${Math.hypot(m[0] - c[0], m[1] - c[1])}"/>`).join("") : "");
    const lines = data.lines.map(lineOf).filter(([a, b]) => a?.at && b?.at).map(([a, b]) => {
      const [x0, y0, x1, y1] = segment(a, b);
      return `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" data-a="${a.id}" data-b="${b.id}"/>`;
    }).join("");
    const nodes = placed.map(p => {
      const [lx, ly] = labelAt(p);
      const words = p.name.split(" "), half = Math.ceil(words.length / 2);
      const rows = p.kind === "beyond" || words.length < 3 ? [p.name] : [words.slice(0, half).join(" "), words.slice(half).join(" ")];
      const label = legacy ? "" : `<text class="atlas-mv-name is-${t.look}" x="${lx}" y="${ly}" text-anchor="${p.kind === "vortex" ? "start" : "middle"}" fill="${t.label}" stroke="${t.halo}">` +
        rows.map((r, i) => `<tspan x="${lx}" dy="${i ? "1.1em" : 0}">${esc(r)}</tspan>`).join("") + `</text>`;
      return `<g class="atlas-mv-plane" data-plane="${p.id}" tabindex="0" role="button" aria-label="${esc(p.name)}">` +
        `<circle class="atlas-mv-hit" cx="${p.at[0]}" cy="${p.at[1]}" r="${(p.kind === "vortex" ? p.r * 1.2 : p.r) + 14}"/>` +
        (legacy ? "" : planeSvg(p, t, `${uid}-${p.id}`)) +
        `<circle class="atlas-mv-ring" cx="${p.at[0]}" cy="${p.at[1]}" r="${(p.kind === "vortex" ? p.r * 1.05 : p.r) + 9}"/>` + label + `</g>`;
    }).join("");
    stage.innerHTML = `<svg class="atlas-mv-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="${esc(data.title)}">` +
      (legacy ? `<image href="${esc(data.image)}" width="${W}" height="${H}"/>` : `<g class="atlas-mv-geometry" fill="none" stroke="${t.line}">${geometry}</g>`) +
      `<g class="atlas-mv-lines" stroke="${legacy ? "#f3c66b" : t.line}">${lines}</g>${nodes}</svg>`;
    mark();
  }

  // the chosen plane and the one under the pointer, with their lines
  function mark(hover = null) {
    for (const g of stage.querySelectorAll(".atlas-mv-plane")) {
      g.classList.toggle("is-on", g.dataset.plane === current);
      g.classList.toggle("is-hover", g.dataset.plane === hover);
    }
    for (const l of stage.querySelectorAll(".atlas-mv-lines line")) {
      const ends = [l.dataset.a, l.dataset.b];
      l.classList.toggle("is-on", ends.includes(current));
      l.classList.toggle("is-hover", !!hover && ends.includes(hover));
    }
    stage.classList.toggle("has-on", !!current);
  }
  stage.addEventListener("pointerover", e => mark(e.target.closest(".atlas-mv-plane")?.dataset.plane ?? null));
  stage.addEventListener("pointerleave", () => mark());
  stage.addEventListener("click", e => {
    const g = e.target.closest(".atlas-mv-plane");
    onSelect(g ? g.dataset.plane : null);
  });
  stage.addEventListener("keydown", e => {
    const g = e.target.closest(".atlas-mv-plane");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(g.dataset.plane); }
  });

  /* The way up and down: the planet shrinks into the Material Plane, the diagram comes in around it */
  const canvas = () => container.querySelector(".maplibregl-canvas-container");
  function materialOnScreen() {
    const svg = stage.querySelector("svg"), m = byId.get("material");
    if (!svg || !m?.at) return null;
    const box = svg.getBoundingClientRect(), k = Math.min(box.width / W, box.height / H);
    const ox = box.left + (box.width - W * k) / 2, oy = box.top + (box.height - H * k) / 2, c = container.getBoundingClientRect();
    return { x: ox + m.at[0] * k - c.left, y: oy + m.at[1] * k - c.top, r: m.r * k };
  }
  function shrink(on) {
    const cv = canvas(), c = container.getBoundingClientRect(), m = materialOnScreen();
    if (!cv) return;
    if (on && m) {
      const s = (m.r * 2) / Math.min(c.width, c.height);
      cv.style.transformOrigin = "50% 50%";
      cv.style.transform = `translate(${m.x - c.width / 2}px, ${m.y - c.height / 2}px) scale(${s})`;
      cv.style.opacity = "0";
      stage.style.transformOrigin = `${m.x}px ${m.y}px`;
    } else { cv.style.transform = ""; cv.style.opacity = ""; }
  }

  function open({ plane = null, animate = true } = {}) {
    current = plane && byId.has(plane) ? plane : null;
    if (open_) { mark(); onChange?.(); return; }
    open_ = true;
    drawn = null;
    el.hidden = false;
    draw();
    document.body.classList.add("in-mv");
    const cv = canvas();
    if (cv) cv.style.transition = animate ? `transform ${SPIN}ms ease-in, opacity ${SPIN}ms ease-in` : "none";
    el.classList.toggle("is-coming", animate);
    requestAnimationFrame(() => { shrink(true); el.classList.remove("is-coming"); });
    onChange?.();
  }
  function close({ animate = true } = {}) {
    if (!open_) return;
    open_ = false;
    current = null;
    const cv = canvas();
    if (cv) cv.style.transition = animate ? `transform ${SPIN}ms ease-out, opacity ${SPIN}ms ease-out` : "none";
    el.classList.add("is-going");
    shrink(false);
    document.body.classList.remove("in-mv");
    setTimeout(() => { if (!open_) { el.hidden = true; el.classList.remove("is-going"); } }, animate ? SPIN : 0);
    onChange?.();
  }
  function select(id) { current = id && byId.has(id) ? id : null; mark(); }

  /* Zooming out past the planet goes up; zooming in on the diagram comes back down. A little push past the
     end of the zoom, so a wheel that only reaches the globe does not go on by itself */
  let push = 0, pushAt = 0, lastZoom = null, zoomAt = 0;
  const pushed = (dy, way) => {
    const now = performance.now();
    if (now - pushAt > 600 || Math.sign(push) !== way) push = 0;
    pushAt = now;
    push += dy;
    return Math.abs(push) > 300;
  };
  container.addEventListener("wheel", e => {
    // only the wheel over the diagram, or over the map: the panel and the menus scroll as they do
    if (!(open_ ? el : canvas())?.contains(e.target)) return;
    if (open_) {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY < 0 && pushed(e.deltaY, -1)) { push = 0; onLeave(); }
      return;
    }
    // at the end of the zoom: its minimum, or where the flat map stops (the world as tall as the window).
    // A fast wheel outruns the zoom animation: the zoom looks still between two events while it is still
    // going, so "still" counts only when the zoom has not changed for a while
    const z = map.getZoom(), now = performance.now();
    if (lastZoom == null || Math.abs(z - lastZoom) >= 0.005) { lastZoom = z; zoomAt = now; }
    const atEnd = now - zoomAt > 250;
    if (!atEnd) { push = 0; return; }
    if (e.deltaY > 0 && pushed(e.deltaY, 1)) { push = 0; lastZoom = null; onSelect(null); }
  }, { capture: true, passive: false });
  // the panel and the window: the diagram fits again, the planet follows its plane
  new ResizeObserver(() => open_ && shrink(true)).observe(el);

  return {
    open, close, select, redraw: () => { if (open_) { draw(); shrink(true); } },
    get isOpen() { return open_; },
    get plane() { return current; },
    planes: data.planes,
    byId,
    neighbours: id => data.lines.filter(l => l.includes(id)).map(l => byId.get(l[0] === id ? l[1] : l[0])).filter(Boolean),
    // the planes the site ties to a place (or to a numbered place of its city map: key)
    of: (place, key) => data.planes.filter(p => p.aumyr?.some(a => a.place === place && (key === undefined || a.key === key))),
  };
}
