/**
 * The timeline of the atlas (src/history.yml and the site's texts), for tools/sync.mjs.
 *
 * Events: the chronology (chronology/README.md: `#### <year> EC|EA` then `##### title` and its text) and the
 * "Storia" lists of the geography pages (`- **<year> EC** text` under `#### Storia`), the other languages
 * aligned to the Italian by position. A Storia item of the same year as a chronology event is that event and
 * ties it to the Storia's place; the others are events of their own.
 * Years: EC as they are, EA negative (EA counts back to the arrival of the Five).
 */
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

const DATE = /^(\d{1,4})\s*(EC|CE|EA|AE)$/;
const ITEM = /^-\s+(?:\*\*|\[)?(\d{1,4})\s*(EC|CE|EA|AE)(?:\*\*|\]\([^)]*\))?\s+(.*)$/;
const year = (n, era) => (era === "EA" || era === "AE" ? -n : n);
const unmd = s => s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "")
  .replace(/(\*\*|__|\*|_|`)/g, "").replace(/\s+/g, " ").trim();
const CUT = 320;
const short = t => (t.length <= CUT ? t : `${t.slice(0, t.lastIndexOf(" ", CUT))}…`);

/** The chronology of one language: [{ y, anchor, title, text }] in page order */
function chronology(file, slugify) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  let y = null, anchor = null, cur = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const h = line.match(/^(#{2,5}) (.+?)\s*$/);
    if (h) {
      cur = null;
      const d = h[2].match(DATE);
      if (h[1] === "####" && d) { y = year(+d[1], d[2]); anchor = slugify(h[2]); continue; }
      if (h[1].length <= 3) { y = null; continue; } // ## Ere, ### Era …: no year yet
      if (y === null) continue;
      cur = { y, anchor, title: h[2], text: "" };
      out.push(cur);
      continue;
    }
    if (cur && line.trim() && !/^(!\[|:::|<|\|)/.test(line.trim())) cur.text += ` ${line.trim()}`;
  }
  return out.map(e => ({ ...e, text: short(unmd(e.text)) }));
}

/** The Storia items of a page: [{ y, text, owner }] in page order; owner: the heading index (parsePage's) of
    the section the Storia belongs to, -1 for the page itself */
function storia(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  let i = -1, owner = -1, inStoria = false, inFence = false;
  const stack = []; // [level, index] of the open headings
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (line.trim().startsWith("```")) inFence = !inFence;
    const h = !inFence && line.match(/^(#{1,4}) (.+)$/);
    if (h) {
      const level = h[1].length;
      if (level === 1) continue;
      i++;
      while (stack.length && stack.at(-1)[0] >= level) stack.pop();
      inStoria = /^(storia|history|histoire)$/i.test(h[2].trim());
      owner = stack.length ? stack.at(-1)[1] : -1;
      stack.push([level, i]);
      continue;
    }
    const m = inStoria && line.trim().match(ITEM);
    if (m) out.push({ y: year(+m[1], m[2]), text: short(unmd(m[3])), owner });
  }
  return out;
}

/**
 * The timeline for each language. places: places.yml; matched: place id → { page, i } (sync's analyze);
 * names: Italian name → place id; languages: { it: "", en: "en/", … }
 */
export function history({ root, site, siteUrl, languages, places, matched, slugify, warn }) {
  const file = path.join(root, "src/history.yml");
  if (!fs.existsSync(file)) return null;
  const cfg = yaml.load(fs.readFileSync(file, "utf8"));
  const langs = Object.keys(languages);
  const byName = new Map(places.map(p => [p.name.it, p.id]));
  const owners = new Map([...matched].map(([id, { page, i }]) => [`${page}#${i}`, id]));

  // the chronology, aligned by position
  const chron = Object.fromEntries(langs.map(l => [l, chronology(path.join(site, languages[l], "chronology/README.md"), slugify)]));
  for (const l of langs) if (l !== "it" && chron[l].length !== chron.it.length) warn(`history: chronology has ${chron[l].length} events in ${l}, ${chron.it.length} in Italian`);
  const events = chron.it.map((e, k) => ({
    y: e.y,
    places: new Set(),
    text: Object.fromEntries(langs.map(l => {
      const x = chron[l].length === chron.it.length ? chron[l][k] : e;
      return [l, { title: x.title, text: x.text, link: `${siteUrl}/${languages[l]}chronology/#${x.anchor}` }];
    })),
  }));
  // places named in an event (Italian), the longest names first, whole words
  const names = [...byName.keys()].filter(n => n.length >= 4).sort((a, b) => b.length - a.length);
  const named = s => names.filter(n => new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(s)).map(n => byName.get(n));
  for (const e of events) for (const id of named(`${e.text.it.title} ${e.text.it.text}`)) e.places.add(id);

  // the Storia lists of the geography pages
  const founded = {};
  const pages = fs.readdirSync(path.join(site, "geography")).filter(f => f.endsWith(".md"));
  for (const f of pages) {
    const page = f.replace(/\.md$/, "");
    const items = Object.fromEntries(langs.map(l => [l, storia(path.join(site, languages[l], "geography", f))]));
    items.it.forEach((it, k) => {
      const owner = owners.get(`${page}#${it.owner}`) ?? null;
      const same = events.filter(e => e.y === it.y);
      const e = same.find(e => owner && e.places.has(owner)) ?? (same.length === 1 ? same[0] : same.find(e => named(e.text.it.text).some(id => named(it.text).includes(id))));
      const ids = [...new Set([...(owner ? [owner] : []), ...named(it.text)])];
      if (e) ids.forEach(id => e.places.add(id));
      else events.push({
        y: it.y, places: new Set(ids),
        text: Object.fromEntries(langs.map(l => {
          const x = items[l].length === items.it.length ? items[l][k] : it;
          return [l, { title: null, text: x.text, link: null }];
        })),
      });
      // a place founded: "… fonda/fondata …" with its own name or "la città"
      if (owner && /fond[ao]/i.test(it.text) && (it.text.includes(places.find(p => p.id === owner).name.it) || /\bla città\b/i.test(it.text)))
        founded[owner] = Math.min(founded[owner] ?? Infinity, it.y);
    });
  }
  for (const e of events) {
    const m = e.text.it.title?.match(/^(?:La )?Fondazione d(?:i|ella|el|ei|egli) (.+)$/);
    const id = m && byName.get(m[1]);
    if (id) founded[id] = Math.min(founded[id] ?? Infinity, e.y);
  }
  events.sort((a, b) => a.y - b.y);

  const spans = {};
  for (const [id, y] of Object.entries(founded)) spans[id] = { from: y };
  for (const [id, s] of Object.entries(cfg.places ?? {})) {
    if (!places.some(p => p.id === id)) { warn(`history: unknown place ${id}`); continue; }
    // there before it was founded (an outpost, a camp): its card says which of the two
    spans[id] = { ...spans[id], ...s, ...(s.from != null ? { founded: founded[id] ?? null } : {}) };
  }

  // the famous figures: name, link and first lines of their almanac entry (### headings, aligned by position)
  const almanac = Object.fromEntries(langs.map(l => {
    const f = path.join(site, languages[l], "almanac/characters.md");
    if (!fs.existsSync(f)) return [l, []];
    const out = [];
    let cur = null;
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      const h = line.match(/^(#{2,3}) (.+?)\s*$/);
      if (h) { cur = h[1] === "###" ? { name: h[2], anchor: slugify(h[2]), text: "" } : null; if (cur) out.push(cur); continue; }
      if (cur && !cur.text && line.trim() && !/^(!\[|<|:::)/.test(line.trim())) cur.text = short(unmd(line));
    }
    return [l, out];
  }));
  const figures = Object.entries(cfg.figures ?? {}).flatMap(([name, f]) => {
    const k = almanac.it.findIndex(x => x.name === name);
    if (k < 0) { warn(`history: figure "${name}" is not in almanac/characters.md`); return []; }
    for (const id of f.places ?? []) if (!places.some(p => p.id === id)) warn(`history: figure "${name}" has unknown place ${id}`);
    return [{ k, ...f }];
  });

  // the areas of the events: each needs its events, its names and a shape (maps/source/areas.geojson)
  const shapes = new Set(JSON.parse(fs.readFileSync(path.join(root, "maps/source/areas.geojson"), "utf8")).features.map(f => f.properties.id));
  for (const id of shapes) if (!cfg.areas?.[id]) warn(`history: shape "${id}" of areas.geojson has no area in history.yml`);
  const areas = Object.entries(cfg.areas ?? {}).flatMap(([id, a]) => {
    const es = (a.events ?? []).map(t => events.findIndex(e => e.text.it.title === t));
    es.forEach((k, i) => k < 0 && warn(`history: area "${id}": no event "${a.events[i]}" in the chronology`));
    for (const l of langs) if (!a.name?.[l]) warn(`history: area "${id}" has no name in ${l}`);
    if (!shapes.has(id)) { warn(`history: area "${id}" has no shape in areas.geojson`); return []; }
    if (!es.length || es[0] < 0) return [];
    return [{ id, ...a, events: es.filter(k => k >= 0), from: a.from ?? events[es[0]].y, ...(a.to === "today" ? { to: cfg.now } : {}) }];
  });

  return Object.fromEntries(langs.map(l => [l, {
    now: cfg.now,
    chapters: (cfg.chapters ?? []).map(c => ({ from: c.from, to: c.to, name: c.name[l] ?? c.name.it })),
    events: events.map(e => ({ y: e.y, title: e.text[l].title, text: e.text[l].text, link: e.text[l].link, places: [...e.places] })),
    spans,
    undated: cfg.undated ?? null,
    areas: areas.map(({ name, known = "both", ...a }) => ({ ...a, known, name: name[l] ?? name.it })),
    figures: figures.map(({ k, from, to, about, places: ids }) => {
      const x = almanac[l].length === almanac.it.length ? almanac[l][k] : almanac.it[k];
      return { name: x.name, text: x.text, link: `${siteUrl}/${languages[l]}almanac/characters.html#${x.anchor}`, from, to: to ?? cfg.now, ...(about ? { about } : {}), places: ids ?? [] };
    }),
    cities: Object.fromEntries(Object.entries(cfg.cities ?? {}).map(([id, c]) => [id, {
      before: (c.before ?? []).map(b => ({ from: b.from, to: b.to, name: b.name[l] ?? b.name.it })),
    }])),
  }]));
}

/** The year from which each feature of a city's map is there (properties.from), as src/history.yml says */
const NATURAL = new Set(["beach", "forest", "ground", "ice", "mountain", "underlay", "water", "waterfade"]);
/** How a city with a vector map grew (src/history.yml `cities`): each feature gets `from` (built), and `to` (gone)
    and `again` (built anew) when the city was destroyed. The stages, in order (a feature takes the first that
    claims it; `destroy` changes what was built before it):
    - camp: a scattered settlement, `share` of the buildings (and paths) within `radius` of `at`, from `from`
      (until `to`, if it vanished)
    - area: all within `radius` of `at`, from `from` near it to `to` at the edge (a district built at a time)
    - grow: the rest (or what lies within `within` of `at`), outwards from `at`: `from` at the centre, `to` at the edge
    - destroy: in year `y` what stood within `radius` of `at` (everything, without them; `share` of it), rebuilt
      outwards from `rebuild: [from, to]` if it was
    `at`: a numbered place of the map, a district by its name, or `centre` (the middle of the map). Distances are
    fractions of the size of the city (its centre to its farthest building). `sites` give the numbered places
    their own year (`natural`: there before anyone). */
export function cityYears(root, id, features, labels) {
  const file = path.join(root, "src/history.yml");
  const c = fs.existsSync(file) && yaml.load(fs.readFileSync(file, "utf8")).cities?.[id];
  if (!c?.stages) return;
  const pts = g => (g.type === "Point" ? [g.coordinates] : g.type === "LineString" || g.type === "MultiPoint" ? g.coordinates : g.type === "Polygon" ? g.coordinates[0]
    : g.type === "MultiLineString" ? g.coordinates.flat() : g.coordinates.flat(2));
  const mid = g => { const ps = pts(g); return ps.reduce((a, p) => [a[0] + p[0] / ps.length, a[1] + p[1] / ps.length], [0, 0]); };
  const grown = features.filter(f => !NATURAL.has(f.properties.layer));
  const houses = grown.filter(f => f.properties.layer === "buildings");
  const centre = mid({ type: "MultiPoint", coordinates: houses.map(f => mid(f.geometry)) });
  const k = Math.cos((centre[1] * Math.PI) / 180);
  const dist = (a, b) => Math.hypot((a[0] - b[0]) * k, a[1] - b[1]);
  const R = Math.max(...houses.map(f => dist(mid(f.geometry), centre)));
  const at = a => {
    if (a == null || a === "centre") return centre;
    const l = labels.find(f => (typeof a === "number" ? f.properties.n === a && f.properties.kind === "site" : f.properties.name === a));
    if (!l) throw new Error(`history.yml: ${id} has no place "${a}" on its map`);
    return l.geometry.coordinates;
  };
  // the same pick on every sync: a hash of the feature's place
  const pick = (f, share) => { const [x, y] = mid(f.geometry); const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return h - Math.floor(h) < share; };
  const site = f => f.properties.n != null && c.sites?.[f.properties.n] !== undefined;
  const ease = (from, to, t) => Math.round(from + (to - from) * Math.min(1, t) ** 1.6);
  const items = grown.filter(f => !site(f)).map(f => ({ f, m: mid(f.geometry) }));
  for (const st of c.stages) {
    const o = at(st.at), d = it => dist(it.m, o) / R;
    // free: not placed yet, or the ground of a camp that is gone (built on again when the city reaches it)
    const gone = it => it.f.properties.camp && it.f.properties.to != null && it.f.properties.again == null;
    const free = it => it.f.properties.from === undefined || gone(it);
    const place = (it, y) => { const p = it.f.properties; if (gone(it)) p.again = Math.max(y, p.to); else p.from = y; };
    if (st.type === "camp") {
      for (const it of items) if (free(it) && ["buildings", "roads", "fields"].includes(it.f.properties.layer) && d(it) <= (st.radius ?? 0.15) * (it.f.properties.layer === "roads" ? 0.7 : 1)
        && (it.f.properties.layer === "fields" || pick(it.f, st.share ?? 0.3))) {
          if (gone(it)) place(it, st.from);
          else Object.assign(it.f.properties, { from: st.from, camp: true }, st.to != null ? { to: st.to } : {});
        }
    } else if (st.type === "area") {
      for (const it of items) if (free(it) && d(it) <= st.radius) place(it, ease(st.from, st.to ?? st.from, d(it) / st.radius));
    } else if (st.type === "grow") {
      const mine = items.filter(it => free(it) && (st.within == null || d(it) <= st.within));
      const far = Math.max(...mine.map(d));
      for (const it of mine) place(it, ease(st.from, st.to, d(it) / far));
    } else if (st.type === "destroy") {
      for (const it of items) {
        const p = it.f.properties;
        if (p.from === undefined || p.from >= st.y || (p.to != null && p.to <= st.y)) continue;
        if (st.radius != null && d(it) > st.radius) continue;
        if (st.share != null && !pick(it.f, st.share)) continue;
        p.to = st.y;
        if (st.rebuild) p.again = ease(st.rebuild[0], st.rebuild[1], d(it) / (st.radius ?? 1));
      }
    } else throw new Error(`history.yml: ${id} stage of unknown type ${st.type}`);
  }
  const first = c.stages.find(st => st.from != null)?.from;
  for (const it of items) if (it.f.properties.from === undefined) it.f.properties.from = first;
  for (const f of grown.filter(site)) { const y = c.sites[f.properties.n]; if (y !== "natural") f.properties.from = y; }
  // the names: a numbered place by its own year, else (and the districts) when most of what is around it stands
  for (const l of labels) {
    const n = l.properties.n, own = n != null && l.properties.kind === "site" ? c.sites?.[n] : undefined;
    if (own !== undefined) { if (own !== "natural") l.properties.from = own; continue; }
    // (not the houses of a camp: a name belongs to the city, not to what was there before it)
    const ys = items.filter(it => it.f.properties.layer === "buildings" && !it.f.properties.camp && dist(it.m, l.geometry.coordinates) / R < 0.12)
      .map(it => it.f.properties.from).sort((a, b) => a - b);
    const city = c.stages.find(st => st.type !== "camp" && st.from != null)?.from;
    if (ys.length) l.properties.from = ys[Math.floor(ys.length / 3)];
    else if (city != null) l.properties.from = city;
  }
  for (const it of items) delete it.f.properties.camp;
}
