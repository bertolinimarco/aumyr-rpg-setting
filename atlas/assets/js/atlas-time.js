/* The timeline of the atlas (src/history.yml and the site's chronology, data.history): a year for the whole
   map. The bar at the bottom moves it (by dragging, by event, by chapter); the map shows the world of that
   year (atlas-map.js setYear); place cards tell their history and the figures of their time.
   Years: EC as they are, EA negative (453 EA = -453). */
import { esc } from "./atlas-core.js";
import { fromAtlas } from "./atlas-map.js";

const MIN = -600; // the start of the bar: the Era Antica of the chronology (older: the Era Primordiale)
const EA_WIDTH = 0.14; // its share of the bar: the Era Comune has the rest

export function timeline({ map, vector, ui, history, places, focus = () => null, onChange, onPlace, onUnder }) {
  const T = ui.time;
  const now = history.now;
  const events = history.events;
  const byId = new Map(places.map(p => [p.id, p]));
  let year = now;

  const fmt = y => (y < MIN ? T.primordial : y < 0 ? `${-y} ${T.ae}` : `${y} ${T.ce}`);
  const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k]);
  const pos = y => (y < 0 ? ((Math.max(y, MIN) - MIN) / -MIN) * EA_WIDTH : EA_WIDTH + (y / now) * (1 - EA_WIDTH));
  const yearAt = t => Math.round(t < EA_WIDTH ? MIN + (t / EA_WIDTH) * -MIN : ((t - EA_WIDTH) / (1 - EA_WIDTH)) * now);
  /* The events of what is in front of the reader: of the place whose card is open (and of its region), else
     of the places in view (a region by its middle). With the whole world in view, all of them. */
  const where = new Map(places.filter(p => p.loc?.length).map(p => [p.id, typeof p.loc[0] === "number" ? fromAtlas(p.loc)
    : fromAtlas(p.loc.reduce(([y, x], [py, px]) => [y + py / p.loc.length, x + px / p.loc.length], [0, 0]))]));
  let scope = null, scopeName = null; // a Set of events, null: all
  function rescope() {
    const id = focus(), p = id && byId.get(id);
    if (p) {
      const ids = new Set([p.id, ...(p.type === "region" ? places.filter(q => q.region === p.id).map(q => q.id) : p.region ? [p.region] : [])]);
      scope = new Set(events.filter(e => e.places.some(x => ids.has(x))));
      scopeName = p.name;
    } else {
      const b = map.getBounds(), wide = b.getEast() - b.getWest() >= 300;
      const seen = new Set(wide ? [] : [...where].filter(([, ll]) => b.contains(ll)).map(([id]) => id));
      const placed = events.filter(e => e.places.length);
      scope = wide ? null : new Set(placed.filter(e => e.places.some(x => seen.has(x))));
      if (scope && scope.size === placed.length) scope = null;
      scopeName = null;
    }
    render();
  }
  const inScope = e => !scope || scope.has(e);
  // the event of the year: the last one at or before it; or the one of an area tapped on the map, till the year moves
  let picked = null;
  const current = () => { if (picked) return picked; let e = null; for (const x of events) if (x.y <= year && inScope(x)) e = x; return e; };

  /* The view of the bar: the stretch [v0, v1] of the whole of it (0…1) that it shows. Zoomed by the wheel (or a
     pinch of the trackpad) around the pointer, moved by dragging the bar or a horizontal swipe; a chapter's name
     zooms to it, "the whole history" back out */
  let v0 = 0, v1 = 1;
  const MIN_SPAN = 0.015;
  const vx = t => (t - v0) / (v1 - v0); // a point of the whole bar → of the view
  const span = (a, b) => { const l = Math.max(0, vx(a)), r = Math.min(1, vx(b)); return r > l ? `left:${l * 100}%;width:${(r - l) * 100}%` : "display:none"; };
  const stretch = c => span(pos(c.from), pos(Math.min(c.to + 1, now)));
  const zoomed = () => v1 - v0 < 0.999;
  /* ---------- The bar ---------- */
  const bar = document.createElement("div");
  bar.className = "atlas-time";
  bar.hidden = true;
  bar.innerHTML =
    `<div class="atlas-time-head">` +
    `<button type="button" class="atlas-time-step" data-step="-1" title="${esc(T.prev)}" aria-label="${esc(T.prev)}">‹</button>` +
    `<output class="atlas-time-year"></output>` +
    `<button type="button" class="atlas-time-step" data-step="1" title="${esc(T.next)}" aria-label="${esc(T.next)}">›</button>` +
    `<span class="atlas-time-ago"></span>` +
    `<span class="atlas-time-scope"></span>` +
    `<button type="button" class="atlas-time-now" title="${esc(T.back)}"><span aria-hidden="true">↺</span> <span class="atlas-time-now-label">${esc(T.back)}</span></button>` +
    `<button type="button" class="atlas-time-close" title="${esc(ui.close)}" aria-label="${esc(ui.close)}">×</button>` +
    `</div>` +
    /* The zoom as a way through history, by clicks: the eras as tabs, always all of them (one shows the bar
       of that era alone), and the way back up over them (the whole history › the era › the years in view) */
    `<nav class="atlas-time-crumbs"></nav>` +
    `<div class="atlas-time-tabs">` +
    history.chapters.map(c => `<button type="button" data-from="${c.from}" data-to="${c.to}" title="${esc(c.name)}">${esc(c.name)}</button>`).join("") +
    `</div>` +
    `<div class="atlas-time-scale">` +
    `<div class="atlas-time-track">` +
    history.chapters.map(c => `<span class="atlas-time-band" data-from="${c.from}" data-to="${c.to}" style="${stretch(c)}"></span>`).join("") +
    `<span class="atlas-time-zero"></span>` +
    // the events: a tick each where they are apart, a column where they crowd (layout: marks)
    `<div class="atlas-time-marks"></div>` +
    `<input type="range" min="0" max="1000" step="1" aria-label="${esc(T.year)}">` +
    `</div>` +
    // under the bar: the years at its edges when zoomed (‹ › where history goes on)
    `<div class="atlas-time-edges"><span></span><span></span></div>` +
    `</div>` +
    `<div class="atlas-time-event"></div>`;
  map.getContainer().append(bar);
  const $ = s => bar.querySelector(s);
  const track = $(".atlas-time-track"), marksEl = $(".atlas-time-marks"), crumbs = $(".atlas-time-crumbs");
  const range = $("input"), out = $(".atlas-time-year"), ago = $(".atlas-time-ago"), info = $(".atlas-time-event"), back = $(".atlas-time-now"), scopeEl = $(".atlas-time-scope");

  // the places of the event of the year, marked on the map
  let pins = [];
  function mark(e) {
    for (const m of pins) m.remove();
    pins = (e?.places ?? []).map(id => byId.get(id)).filter(p => p && p.type !== "region").map(p => {
      const el = document.createElement("div");
      el.className = "atlas-time-pin";
      el.setAttribute("aria-hidden", "true"); // the bar lists the places of the event
      return new maplibregl.Marker({ element: el }).setLngLat(fromAtlas(p.loc)).addTo(map);
    });
  }

  // a chapter's stretch of the whole bar
  const chapterSpan = c => [pos(Math.max(MIN, c.from)), pos(Math.min(c.to + 1, now))];
  // the chapter the view is inside (none: the whole history, or across eras)
  const viewChapter = () => history.chapters.find(c => { const [a, b] = chapterSpan(c); return a <= v0 + 1e-6 && b >= v1 - 1e-6; });
  // the era with the most of the view (dragging across two, the one it is mostly in)
  const mainChapter = () => {
    let best = null, most = 0;
    for (const c of history.chapters) {
      const [a, b] = chapterSpan(c), o = Math.min(b, v1) - Math.max(a, v0);
      if (o > most) [best, most] = [c, o];
    }
    return best;
  };
  /* The events in view, in columns of a few pixels: a column with one event is its tick (at its year), with more
     a bar as tall as how many, that opens their stretch when clicked. So the bar reads the same with 2 events or
     with 500: where they crowd, it shows how much happened, and a click goes closer */
  const COL = 10;
  function marks() {
    const w = track.clientWidth || 600, n = Math.max(1, Math.floor(w / COL)), cols = new Map(), cur = current();
    events.forEach((e, i) => {
      if (!inScope(e)) return;
      const x = vx(pos(e.y));
      if (x < 0 || x > 1) return;
      const k = Math.min(n - 1, Math.floor(x * n));
      (cols.get(k) ?? cols.set(k, []).get(k)).push(i);
    });
    let html = "";
    const most = Math.max(2, ...[...cols.values()].map(is => is.length));
    for (const [k, is] of cols) {
      const on = is.some(i => events[i] === cur);
      if (is.length === 1) {
        const e = events[is[0]];
        html += `<button type="button" class="atlas-time-tick${on ? " is-on" : ""}" data-i="${is[0]}" style="left:${vx(pos(e.y)) * 100}%" title="${esc(`${fmt(e.y)} · ${e.title ?? e.text}`)}" tabindex="-1"></button>`;
      } else {
        // as tall as how many, against the fullest column in view (a histogram: where history is dense)
        const a = events[is[0]].y, b = events[is.at(-1)].y, h = Math.round(6 + 15 * Math.sqrt((is.length - 1) / Math.max(1, most - 1)));
        html += `<button type="button" class="atlas-time-col${on ? " is-on" : ""}" data-a="${a}" data-b="${b}" style="left:${(k / n) * 100}%;width:${100 / n}%;--h:${h}px" ` +
          `title="${esc(`${fill(T.count, { n: is.length })} · ${fmt(a)}${a !== b ? ` – ${fmt(b)}` : ""}`)}" tabindex="-1"></button>`;
      }
    }
    marksEl.innerHTML = html;
  }
  // the way back up: the whole history › the era › the years in view
  function crumbTrail() {
    const ch = zoomed() ? viewChapter() ?? mainChapter() : null, items = [[T.all, 0, 1]];
    if (ch) items.push([ch.name, ...chapterSpan(ch)]);
    const [ca, cb] = ch ? chapterSpan(ch) : [0, 1];
    if (zoomed() && ((v1 - v0) < (cb - ca) * 0.95 || !viewChapter())) items.push([`${fmt(yearAt(v0))} – ${fmt(yearAt(v1))}`]);
    crumbs.innerHTML = items.map(([label, a, b], i) => i === items.length - 1 ? `<b>${esc(label)}</b>`
      : `<button type="button" data-crumb="${a},${b}">${esc(label)}</button>`).join(`<span aria-hidden="true">›</span>`);
    /* each tab underlines the part of its era in view: dragging, the mark slides along the tab and on to the
       next one, so the tabs say where in history the bar is */
    for (const t of bar.querySelectorAll(".atlas-time-tabs button")) {
      const c = history.chapters.find(c => c.from === +t.dataset.from), [a, b] = chapterSpan(c);
      const l = Math.max(0, (v0 - a) / (b - a)), r = Math.min(1, (v1 - a) / (b - a)), inView = zoomed() && r > l;
      t.classList.toggle("is-on", ch === c);
      t.classList.toggle("is-in", inView);
      t.style.cssText = inView ? `--l:${(l * 100).toFixed(2)}%;--r:${((1 - r) * 100).toFixed(2)}%` : "";
    }
  }
  // everything on the bar, where the view puts it
  function layout() {
    for (const b of bar.querySelectorAll(".atlas-time-band")) b.setAttribute("style", stretch({ from: +b.dataset.from, to: +b.dataset.to }));
    const z = vx(pos(0));
    $(".atlas-time-zero").setAttribute("style", z >= 0 && z <= 1 ? `left:${z * 100}%` : "display:none");
    marks();
    crumbTrail();
    const y = vx(pos(year));
    range.value = Math.round(Math.max(0, Math.min(1, y)) * 1000);
    track.classList.toggle("is-thumb-off", y < -0.001 || y > 1.001);
    const [l, r] = bar.querySelectorAll(".atlas-time-edges span");
    l.textContent = zoomed() ? `${v0 > 0 ? "‹ " : ""}${fmt(yearAt(v0))}` : "";
    r.textContent = zoomed() ? `${fmt(yearAt(v1))}${v1 < 1 ? " ›" : ""}` : "";
    bar.classList.toggle("is-zoomed", zoomed());
  }
  function view(a, b) {
    let s = Math.max(MIN_SPAN, Math.min(1, b - a));
    a = Math.max(0, Math.min(1 - s, a));
    v0 = a; v1 = a + s;
    layout();
  }
  // the year in view: the view follows it, if it went out
  function follow() {
    const t = pos(year), s = v1 - v0;
    if (t < v0 || t > v1) view(t - s / 2, t + s / 2);
  }

  function render() {
    layout();
    out.textContent = fmt(year);
    ago.textContent = year === now ? "" : now - year === 1 && T.agoOne ? T.agoOne : fill(T.ago, { n: (now - year).toLocaleString() }); // the era is on its tab
    back.hidden = year === now;
    // the chapter of the year: its button and its stretch of the bar
    for (const b of bar.querySelectorAll(".atlas-time-tabs button, .atlas-time-band")) b.classList.toggle("is-year", year >= +b.dataset.from && year <= +b.dataset.to);
    const e = current();
    scopeEl.textContent = scope ? fill(scopeName ? T.scopePlace : T.scopeView, { name: scopeName ?? "", n: scope.size }) : T.scopeAll;
    info.innerHTML = e
      ? `<p><b>${esc(fmt(e.y))}</b>${e.title ? ` · <strong>${esc(e.title)}</strong>` : ""}</p>` +
        `<p class="atlas-time-text">${esc(e.text)}</p>` +
        `<p class="atlas-time-links">` +
        e.places.map(id => byId.get(id)).filter(Boolean).map(p => `<button type="button" data-place="${esc(p.id)}">${esc(p.name)}</button>`).join("") +
        // what it tells of is below the surface: the way down
        (!vector.under && vector.underground && history.areas?.some(a => a.under && a.events.includes(events.indexOf(e))) ? `<button type="button" data-under>${esc(T.seeUnder)} ↓</button>` : "") +
        (e.link ? `<a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(T.chronology)} ↗</a>` : "") + `</p>`
      : `<p class="atlas-time-text">${esc(scope ? fill(T.noneHere, { y: fmt(year) }) : T.primordial)}</p>`;
    if (!bar.hidden) mark(e);
    // the areas of the events: with the timeline only (the bar open, or another year on the map)
    vector.setAreas(bar.hidden && year === now ? null : { year, event: events.indexOf(e), note: areaNote });
    chip.hidden = !bar.hidden || year === now;
    chip.querySelector("b").textContent = fmt(year);
  }

  function set(y, { quiet = false } = {}) {
    y = Math.max(MIN, Math.min(now, Math.round(y)));
    picked = null;
    if (y === year && !quiet) return render();
    year = y;
    vector.setYear(y);
    follow();
    render();
    if (!quiet) onChange?.(y);
  }
  // an area's years, as far as the texts say them (history.yml known)
  const areaNote = (a, shown) => {
    const first = events[a.to == null && a.events.includes(shown) ? shown : a.events[0]].y, v = { from: fmt(a.about && a.known === "start" ? a.from : first), to: a.to != null ? fmt(a.end ?? a.to) : "" };
    if (a.to == null && a.known !== "none") return v.from; // an event of a moment
    return fill(a.known === "start" ? T.areaStart : a.known === "none" ? T.areaOpen : a.known === "end" ? T.areaEnd : T.areaBoth, v) + (a.about ? ` (${T.about})` : "");
  };
  // an area tapped: its event in the bar (the last of them by this year), the year as it is
  function showArea(id) {
    const a = history.areas?.find(x => x.id === id);
    if (!a) return;
    picked = events[a.events.filter(k => events[k].y <= year).at(-1) ?? a.events[0]];
    if (bar.hidden) open(); else render();
  }
  vector.on("area", showArea);
  vector.on("under", () => render());
  function step(d) {
    const ys = [...new Set(events.filter(inScope).map(e => e.y))];
    const y = d > 0 ? ys.find(v => v > year) : ys.filter(v => v < year).at(-1);
    if (y !== undefined) set(y);
  }

  range.addEventListener("input", () => set(yearAt(v0 + (range.value / 1000) * (v1 - v0))));
  // zoom and move the view
  const zone = bar.querySelector(".atlas-time-scale");
  zone.addEventListener("wheel", e => {
    e.preventDefault();
    const r = zone.getBoundingClientRect(), f = (e.clientX - r.left) / r.width, at = v0 + f * (v1 - v0), s = v1 - v0;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return view(v0 + (e.deltaX / r.width) * s, v1 + (e.deltaX / r.width) * s);
    const k = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), n = Math.max(MIN_SPAN, Math.min(1, s * k));
    view(at - f * n, at - f * n + n);
  }, { passive: false });
  let drag = null;
  track.addEventListener("pointerdown", e => {
    if (!zoomed() || e.target === range || e.target.closest(".atlas-time-tick, .atlas-time-col")) return;
    drag = { x: e.clientX, v0, moved: false };
    track.setPointerCapture(e.pointerId);
  });
  track.addEventListener("pointermove", e => {
    if (!drag) return;
    const w = track.getBoundingClientRect().width, d = ((drag.x - e.clientX) / w) * (v1 - v0);
    if (Math.abs(drag.x - e.clientX) > 3) drag.moved = true;
    view(drag.v0 + d, drag.v0 + d + (v1 - v0));
  });
  track.addEventListener("pointerup", () => { drag = null; });
  track.addEventListener("pointercancel", () => { drag = null; });
  bar.addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.step) step(+t.dataset.step);
    else if (t.classList.contains("atlas-time-tick")) set(events[+t.dataset.i].y);
    else if (t.classList.contains("atlas-time-col")) {
      // a crowd of events: closer to them (all in one year, or as close as it goes: the first of them)
      const ya = +t.dataset.a, yb = +t.dataset.b, a = pos(ya), b = pos(yb), n = Math.max(MIN_SPAN, (b - a) * 1.5);
      if (ya === yb || v1 - v0 <= MIN_SPAN + 1e-6) return set(ya);
      view((a + b) / 2 - n / 2, (a + b) / 2 + n / 2);
    }
    else if (t.dataset.from) { // an era: the bar of that era, at its start (today's: today)
      const [a, b] = chapterSpan({ from: +t.dataset.from, to: +t.dataset.to });
      view(a, b);
      set(+t.dataset.to >= now ? now : Math.max(MIN, +t.dataset.from));
    }
    else if (t.dataset.crumb) { const [a, b] = t.dataset.crumb.split(",").map(Number); view(a, b); }
    else if ("under" in t.dataset) onUnder?.();
    else if (t.dataset.place) onPlace?.(t.dataset.place);
    else if (t === back) set(now);
    else if (t.classList.contains("atlas-time-close")) close();
  });
  bar.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); step(e.key === "ArrowLeft" ? -1 : 1); }
  });

  // the year, when the bar is closed and it is not today: a reminder at the top, and the way back
  const chip = document.createElement("div");
  chip.className = "atlas-time-chip";
  chip.hidden = true;
  chip.innerHTML = `<button type="button" class="atlas-time-chip-open"><span class="atlas-time-icon" aria-hidden="true"></span><b></b></button>` +
    `<button type="button" class="atlas-time-chip-now" title="${esc(T.back)}" aria-label="${esc(T.back)}">↺</button>`;
  map.getContainer().append(chip);
  chip.addEventListener("click", e => (e.target.closest(".atlas-time-chip-now") ? set(now) : open()));

  function open() { bar.hidden = false; document.body.classList.add("has-time"); render(); onChange?.(year); }
  function close() { bar.hidden = true; document.body.classList.remove("has-time"); mark(null); render(); onChange?.(year); }

  /* ---------- A place in its time: for its card ----------
     Folded to one line (its state, how many events) while the reader is in today with the bar closed; open while
     they travel in time. Opened or folded by hand, it stays so for the next places (until the reader travels) */
  let unfolded = false;
  const folded = () => bar.hidden && year === now && !unfolded;
  document.addEventListener("toggle", e => { if (e.target.matches?.(".atlas-time-place") && bar.hidden && year === now) unfolded = e.target.open; }, true);
  function placeSection(p) {
    const span = history.spans[p.id] ?? {};
    const own = events.filter(e => e.places.includes(p.id));
    const figures = history.figures.filter(f => f.places.includes(p.id));
    const before = history.cities[p.id]?.before ?? [];
    const undated = vector.isUndated(p, year);
    if (!own.length && !figures.length && span.from == null && span.ruin == null && !undated) return "";
    const state = span.from != null && year < span.from ? fill(T.notYet, { y: fmt(year), from: fmt(span.founded ?? span.from) })
      : span.ruin != null && year >= span.ruin && year < (span.until ?? Infinity) ? fill(T.ruin, { y: fmt(span.ruin) })
      : undated ? fill(T.unknown, { y: fmt(year) })
      : span.from == null ? null
      : span.founded === undefined ? fill(T.founded, { y: fmt(span.from) })
      : span.founded != null && year >= span.founded ? fill(T.founded, { y: fmt(span.founded) }) : fill(T.settled, { y: fmt(span.from) });
    const was = before.find(b => year >= b.from && year <= b.to) ?? history.areas?.find(a => a.before?.includes(p.id) && year >= a.from && year < a.to);
    const cur = (() => { let e = null; for (const x of own) if (x.y <= year) e = x; return e; })();
    const years = f => `${fmt(f.from)}${f.to >= now ? " –" : ` – ${fmt(f.to)}`}${f.about ? ` (${T.about})` : ""}`;
    const count = own.length ? fill(own.length === 1 ? T.countOne : T.count, { n: own.length }) : "";
    const unborn = span.from != null && year < span.from;
    return `<details class="atlas-panel-section atlas-time-place"${folded() ? "" : " open"}>` +
      `<summary><h3>${esc(T.history)}</h3><span class="atlas-time-sum${unborn ? " is-unborn" : ""}">${esc([state, count].filter(Boolean).join(" · "))}</span></summary>` +
      (was ? `<p class="atlas-time-state">${esc(fmt(year))}: ${esc(was.name)}</p>` : "") +
      (own.length ? `<ol class="atlas-time-list">` + own.map(e =>
        `<li class="${e === cur ? "is-on" : e.y > year ? "is-later" : ""}"><button type="button" data-year="${e.y}"><b>${esc(fmt(e.y))}</b><span>${esc(e.title ?? e.text)}</span></button>` +
        (e === cur && e.title ? `<p class="atlas-time-detail">${esc(e.text)}${e.link ? ` <a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(T.chronology)} ↗</a>` : ""}</p>` : "") + `</li>`).join("") + `</ol>` : "") +
      (figures.length ? `<h3>${esc(T.figures)}</h3><ul class="atlas-time-figures">` + figures.map(f =>
        `<li${year >= f.from && year <= f.to ? ` class="is-on"` : ""}><a href="${esc(f.link)}" target="_blank" rel="noopener">${esc(f.name)}</a><small>${esc(years(f))}</small></li>`).join("") + `</ul>` : "") +
      `</details>`;
  }

  let timer = 0;
  map.on("moveend", () => { clearTimeout(timer); timer = setTimeout(rescope, 120); });
  rescope();
  return { rescope, set, open, close, placeSection, showArea, get year() { return year; }, get open_() { return !bar.hidden; }, fmt, now };
}
