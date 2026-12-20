/**
 * Builds data/atlas.<lang>.js from src/places.yml + src/ui.yml and the site's geography pages.
 *
 *   npm run sync     write the data files and print the report
 *   npm run check    report only; exit 1 on warnings
 *
 * A place is matched to the site when its Italian name equals an Italian heading (##–####)
 * of docs/geography/*.md. English and French headings are aligned to the Italian ones by
 * position (same rule as the Foundry module), so they give the translated name and anchor.
 * Site data wins over the fallbacks in places.yml (name, pop, link).
 *
 * data/ and {it,en,fr}/{index,aumyr}.html are generated (gitignored): Netlify runs this on every deploy.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import yaml from "js-yaml";
import { history, cityYears } from "./history.mjs";
import { multiverse } from "./multiverse.mjs";
import { hooks } from "./hooks.mjs";
import { tables } from "./tables.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The site lives in the same repo: ../docs (AUMYR_SITE to point elsewhere)
const SITE = path.resolve(process.env.AUMYR_SITE ?? path.join(ROOT, "../docs"));
const SITE_URL = "https://www.aumyr.world";
export const LANGUAGES = { it: "", en: "en/", fr: "fr/" };
const POP_MAX = 240;
// "This entry is not yet complete" on the site: no description rather than that
const PLACEHOLDER = /non è ancora complet|not yet complete|pas encore complète/i;
const CHECK = process.argv.includes("--check");

/** Same algorithm as VuePress (@mdit-vue/shared), copied from the Foundry module build */
export function slugify(str) {
  return str.normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase();
}

const ANCHOR = /\s*\{#([\w-]+)\}\s*$/;
const norm = s => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** Markdown → plain text for popups */
function plain(md) {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|\*|_|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cut at the last sentence end that fits, else at a word boundary with an ellipsis */
function shorten(text) {
  if (text.length <= POP_MAX) return text;
  const cut = text.slice(0, POP_MAX);
  const end = Math.max(...[". ", "! ", "? "].map(s => cut.lastIndexOf(s)));
  if (end > 80) return cut.slice(0, end + 1);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** Headings of a page in order, each with its anchor and first own paragraph */
function parsePage(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const headings = [];
  let title = null;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith("```")) inFence = !inFence;
    const m = !inFence && line.match(/^(#{1,4}) (.+)$/);
    if (!m) continue;
    const raw = m[2].trim();
    const text = raw.replace(ANCHOR, "").trim();
    if (m[1].length === 1) { title = text; continue; }
    // First paragraph before the next heading
    let para = "";
    for (let j = i + 1; j < lines.length && !/^#{1,6} /.test(lines[j]); j++) {
      const l = lines[j].trim();
      if (!l) { if (para) break; continue; }
      if (/^(!\[|:::|```|<|\||- |\d+\. |>)/.test(l)) { if (para) break; continue; }
      para += ` ${l}`;
    }
    if (PLACEHOLDER.test(para)) para = "";
    // Everything of its own (city maps: the texts of districts and places) and a city map image in it
    const body = [];
    let map = null, cur = "";
    for (let j = i + 1; j < lines.length && !/^#{1,6} /.test(lines[j]); j++) {
      const l = lines[j].trim();
      map ??= l.match(/^!\[[^\]]*\]\((\/images\/map-[\w-]+\.\w+)\)/)?.[1] ?? null;
      if (!l || /^(!\[|:::|```|<|\|)/.test(l)) { if (cur) body.push(plain(cur)); cur = ""; continue; }
      cur += ` ${l}`;
    }
    if (cur) body.push(plain(cur));
    headings.push({ level: m[1].length, text, anchor: raw.match(ANCHOR)?.[1] ?? slugify(text), pop: shorten(plain(para)),
      body: body.filter(t => t && !PLACEHOLDER.test(t)), map });
  }
  return { title, headings };
}

function loadSite(site, warn, notes) {
  const pages = {};
  for (const file of fs.readdirSync(path.join(site, "geography")).filter(f => f.endsWith(".md"))) {
    const name = file.replace(/\.md$/, "");
    const byLang = {};
    for (const [lang, dir] of Object.entries(LANGUAGES)) {
      const p = path.join(site, dir, "geography", file);
      if (fs.existsSync(p)) byLang[lang] = parsePage(p);
    }
    for (const lang of Object.keys(LANGUAGES)) {
      if (!byLang[lang]) { warn(`site: geography/${file} missing in ${lang}`); continue; }
      const a = byLang.it.headings, b = byLang[lang].headings;
      if (a.length !== b.length) { warn(`site: geography/${file} has ${b.length} headings in ${lang}, ${a.length} in Italian`); byLang[lang].misaligned = true; }
      else a.forEach((h, i) => h.level !== b[i].level && notes.push(`site: geography/${file} "${b[i].text}" (${lang}) is level ${b[i].level}, Italian "${h.text}" is ${h.level}`));
    }
    pages[name] = byLang;
  }
  return pages;
}

const pageUrl = (lang, page, anchor) =>
  `${SITE_URL}/${LANGUAGES[lang]}geography/${page === "README" ? "" : `${page}.html`}${anchor ? `#${anchor}` : ""}`;

/** Matches places.yml to the site and returns the per-language place lists */
function analyze(site = SITE) {
  const warnings = [];
  const notes = [];
  const warn = m => warnings.push(m);
  const places = yaml.load(fs.readFileSync(path.join(ROOT, "src/places.yml"), "utf8"));
  const pages = loadSite(site, warn, notes);

  // Index Italian headings by name
  const index = new Map();
  for (const [page, byLang] of Object.entries(pages)) {
    if (byLang.it.title && page !== "README") index.set(norm(byLang.it.title), [{ page, i: -1 }]);
    byLang.it.headings.forEach((h, i) => {
      const k = norm(h.text);
      index.set(k, [...(index.get(k) ?? []), { page, i }]);
    });
  }

  const used = new Set();
  const matched = new Map();
  const out = Object.fromEntries(Object.keys(LANGUAGES).map(l => [l, []]));
  const stats = { matched: 0, total: places.length };
  const seenIds = new Set();

  for (const p of places) {
    if (seenIds.has(p.id)) warn(`places: duplicate id ${p.id}`);
    seenIds.add(p.id);
    let hit = null;
    const auto = index.get(norm(p.name.it))?.[0];
    if (p.site && auto && p.site === `${auto.page}#${auto.i < 0 ? "" : pages[auto.page].it.headings[auto.i].anchor}`.replace(/#$/, "")) notes.push(`${p.id}: "site" is redundant, the name already matches`);
    if (p.site) {
      const [page, anchor] = p.site.split("#");
      const i = anchor ? pages[page]?.it.headings.findIndex(h => h.anchor === anchor) : -1;
      if (!pages[page] || i === undefined || (anchor && i < 0)) warn(`${p.id}: site "${p.site}" not found`);
      else hit = { page, i };
    } else {
      const hits = index.get(norm(p.name.it)) ?? [];
      // Prefer a heading in the page of the region the place belongs to? Not known: take the most specific level
      if (hits.length > 1) notes.push(`${p.id}: "${p.name.it}" found ${hits.length} times on the site, using ${hits[0].page}`);
      hit = hits[0] ?? null;
    }
    if (hit) { stats.matched++; used.add(`${hit.page}#${hit.i}`); matched.set(p.id, hit); }

    for (const lang of Object.keys(LANGUAGES)) {
      const page = hit && pages[hit.page][lang];
      const h = page && !page.misaligned ? (hit.i < 0 ? { text: page.title, anchor: null, pop: "" } : page.headings[hit.i]) : null;
      // A name identical in Italian and English is a proper noun: the same in every language
      const proper = p.name.it === p.name.en;
      const name = (lang !== "it" && h?.text) || p.name[lang] || (proper ? p.name.it : p.name.en);
      if (lang === "fr" && !h && !p.name.fr && !proper) warn(`${p.id}: no French name`);
      let link = h ? pageUrl(lang, hit.page, h.anchor) : p.link?.[lang] ?? null;
      if (!h && link) {
        // Validate hand-written fallback links against the site
        const m = link.match(/geography\/(?:([\w-]+)\.html)?(?:#([\w-]+))?$/);
        const target = m && pages[m[1] ?? "README"]?.[lang];
        if (!target || (m[2] && !target.headings.some(x => x.anchor === m[2]))) { warn(`${p.id} (${lang}): broken link ${link}`); link = null; }
      }
      const pop = h?.pop || p.pop?.[lang] || null;
      out[lang].push(Object.fromEntries(Object.entries({
        id: p.id, type: p.type, loc: p.loc, depth: p.depth, below: p.below, symbol: p.symbol, name, pop, link,
        img: p.img, copy: p.copy, copyBy: p.copyBy, tags: p.tags,
      }).filter(([, v]) => v != null && v !== "")));
    }
  }

  // Site places (### under a ## category) that the map doesn't show
  const GENERIC = /^(storia|distretti|luoghi importanti|quartieri)$/i;
  for (const [page, byLang] of Object.entries(pages)) {
    if (page === "README") continue;
    byLang.it.headings.forEach((h, i) => {
      if (h.level === 3 && !used.has(`${page}#${i}`) && !GENERIC.test(h.text)) notes.push(`site: ${page} › ${h.text} is not on the map`);
    });
  }

  // Region of each place: the region polygon that contains it
  const regions = places.filter(p => p.type === "region");
  for (const list of Object.values(out)) {
    for (const p of list) {
      if (p.type === "region") continue;
      const r = regions.find(r => inside(p.loc, r.loc));
      if (r) p.region = r.id;
    }
  }

  const cities = cityMaps(pages, matched, out, warn, places);
  innerSites(pages, matched, out, places);
  // below the surface: every depth (src/places.yml depths) of a section, a site or a district that exists
  for (const p of places) for (const name of Object.keys(p.depths ?? {})) {
    const it = out.it.find(q => q.id === p.id);
    if (![...(it?.within ?? []), ...(it?.map?.sites ?? []), ...(it?.map?.districts ?? [])].some(w => w.name === name)) warn(`places: ${p.id} depths "${name}" is not one of its sections`);
  }
  const timeline = history({ root: ROOT, site, siteUrl: SITE_URL, languages: LANGUAGES, places, matched, slugify, warn });
  const roads = loadRoads(places, warn);
  const mv = multiverse({ root: ROOT, site, siteUrl: SITE_URL, languages: LANGUAGES, out, pages, matched, parsePage, plain, shorten, warn });
  const adventures = hooks({ site, siteUrl: SITE_URL, languages: LANGUAGES, places, slugify, plain, warn });
  const randomTables = tables({ site, siteUrl: SITE_URL, languages: LANGUAGES, slugify, plain, warn });
  return { places, pages, matched, out, roads, cities, timeline, mv, adventures, randomTables, stats, warnings, notes };
}

/** The vector map of a city (maps/cities/<id>, tools/vector/psd/city.py): where it is, and its data file */
const CITIES = path.join(ROOT, "maps", "cities");
function vectorCity(id) {
  const file = path.join(CITIES, id, "city.json");
  if (!fs.existsSync(file)) return {};
  const { bbox, center, scale, ground } = JSON.parse(fs.readFileSync(file, "utf8"));
  return { bbox, center, scale, ...(ground ? { ground } : {}), data: `/data/cities/${id}.json` };
}
/** A city's layers (each feature with its layer) and labels, with the year each is there from (src/history.yml) */
const cityCache = new Map();
function cityData(id) {
  if (cityCache.has(id)) return cityCache.get(id);
  const dir = path.join(CITIES, id);
  const read = f => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).features;
  const features = fs.readdirSync(dir).filter(f => f.endsWith(".geojson") && f !== "labels.geojson").sort().flatMap(f => {
    const layer = f.replace(/\.geojson$/, "");
    return read(f).map(ft => ({ ...ft, properties: { ...ft.properties, layer } }));
  });
  const labels = fs.existsSync(path.join(dir, "labels.geojson")) ? read("labels.geojson") : null;
  cityYears(ROOT, id, features, labels ?? []);
  const d = { features, labels };
  cityCache.set(id, d);
  return d;
}
/** The names drawn on a city's vector map (labels.geojson): by kind and Italian name, their lng/lat, number and year */
function vectorLabels(id) {
  const labels = fs.existsSync(path.join(CITIES, id, "labels.geojson")) && cityData(id).labels;
  if (!labels) return null;
  const by = { sites: {}, districts: {} };
  for (const f of labels)
    by[f.properties.kind === "site" ? "sites" : "districts"][norm(f.properties.name)] = { ll: f.geometry.coordinates, n: f.properties.n, name: f.properties.name, from: f.properties.from };
  return by;
}
/** All the layers of a city in one file (one request when the map comes near it): each feature gets its layer */
function bundleCity(id) {
  return JSON.stringify({ type: "FeatureCollection", features: cityData(id).features });
}

/**
 * City maps: a place whose site section has a map image (![…](/images/map-<city>.jpg)) gets `map` with the
 * image, its districts and important places (the #### under "Distretti" and "Luoghi importanti", in every
 * language by position) and where they are on its vector map (maps/cities/<id>/labels.geojson). Returns the
 * images to copy.
 */
const CITY_PARTS = { distretti: "districts", "luoghi importanti": "sites" };
// The painting of a city (the Legacy style), once the site's pages show the vector map instead: the site's
// image by its name, /images/map-<id>.jpg, and its English version (-en) for the other languages if there is one
function painting(id, lang) {
  const names = lang === "it" ? [`map-${id}.jpg`] : [`map-${id}-en.jpg`, `map-${id}.jpg`];
  const name = names.find(n => fs.existsSync(path.join(SITE, ".vuepress/public/images", n)));
  if (name) return `/images/${name}`;
  // a city with no map on the site (Raven's Cove, Daxxos): its painting next to its vector data, for Legacy
  return fs.existsSync(path.join(CITIES, id, "painting.webp")) ? `@cities/${id}/painting.webp` : null;
}
/** Where a city's painting comes from (the site's public folder, or maps/cities) and its name in data/cities */
const imgFile = img => (img.startsWith("@cities/") ? path.join(CITIES, img.slice(8)) : path.join(SITE, ".vuepress/public", img));
const imgName = img => (img.startsWith("@cities/") ? `map-${img.split("/")[1]}.webp` : path.basename(img));
function cityMaps(pages, matched, out, warn, src) {
  const images = new Set();
  for (const [id, hit] of matched) {
    const it = pages[hit.page].it.headings;
    // a map image on the site, or a vector map of its own (Raven's Cove, Daxxos: no image on the site)
    if (hit.i < 0 || (!it[hit.i].map && !fs.existsSync(path.join(CITIES, id, "city.json")))) continue;
    // the parts of the city: from its heading to the next place (### or ##); "#### Distretti" counts too
    const parts = { districts: [], sites: [] };
    let part = null;
    for (let j = hit.i + 1; j < it.length && it[j].level > 2; j++) {
      const key = CITY_PARTS[norm(it[j].text)];
      if (key) { part = key; continue; }
      if (it[j].level === 3) break;
      if (part) parts[part].push(j);
    }
    const vec = vectorLabels(id);
    for (const key of ["districts", "sites"]) {
      const names = new Set(parts[key].map(j => norm(it[j].text)));
      for (const name of Object.keys(vec?.[key] ?? {})) if (!names.has(norm(name))) warn(`cities: ${id} ${key} "${name}" is not on the site`);
    }
    if (!vec) warn(`cities: ${id} has a map on the site but no vector map (maps/cities/${id})`);
    for (const [lang, list] of Object.entries(out)) {
      const page = pages[hit.page][lang];
      const hs = page && !page.misaligned ? page.headings : it;
      const img = hs[hit.i].map ?? it[hit.i].map ?? painting(id, lang);
      if (img) images.add(img);
      const entry = (key, j) => {
        // by name, else (a site renamed since the map was drawn: Nordur's 5) by its number in the legend, the
        // order of the site's list, when that number has no name of the site
        const named = new Set(parts[key].map(i => norm(it[i].text)));
        const byN = key === "sites" && Object.entries(vec?.sites ?? {}).find(([n, v]) => !named.has(n) && v.n === parts.sites.indexOf(j) + 1)?.[1];
        const h = hs[j], v = vec?.[key][norm(it[j].text)] ?? byN;
        return Object.fromEntries(Object.entries({
          name: h.text, text: h.body, link: pageUrl(hs === it ? "it" : lang, hit.page, h.anchor),
          ll: v?.ll, n: v?.n, from: v?.from,
          depth: src.find(p => p.id === id)?.depths?.[it[j].text], // below the surface (src/places.yml depths, by its Italian name)
        }).filter(([, v]) => v != null));
      };
      // a city with no parts on the site (Raven's Cove, Daxxos): the names of its map, without texts, until the site has them
      const bare = vec && !parts.districts.length && !parts.sites.length;
      const fromMap = key => Object.values(vec[key]).map(v => ({ name: v.name, ll: v.ll, ...(v.n ? { n: v.n } : {}), ...(v.from != null ? { from: v.from } : {}) }));
      const place = list.find(p => p.id === id);
      if (bare) { place.map = { ...vectorCity(id), ...(img ? { img: `/data/cities/${imgName(img)}` } : {}), districts: fromMap("districts"), sites: fromMap("sites").sort((a, b) => (a.n ?? 99) - (b.n ?? 99)) }; continue; }
      place.map = {
        ...vectorCity(id),
        ...(img ? { img: `/data/cities/${imgName(img)}` } : {}),
        districts: parts.districts.map(j => entry("districts", j)),
        // in the order of the legend on the image, the ones it doesn't show last
        sites: parts.sites.map(j => entry("sites", j)).sort((a, b) => (a.n ?? 99) - (b.n ?? 99)),
      };
    }
  }
  return [...images];
}

/**
 * The places inside a place (the Ars Amandi of Fivestar, the Porto dei Venti of Olovar): the headings one level
 * under a place's heading, up to the next of its level, that are not places of the map themselves nor parts of
 * the page ("Storia"). They are found by search and shown with their place: `place.within`. The capitals with
 * a map have them already, as their sites and districts (cityMaps)
 */
const NOT_SITES = new Set(["storia", "distretti", "luoghi importanti"]);
function innerSites(pages, matched, out, src) {
  const keys = [...matched.values()].filter(h => h.i >= 0).map(h => `${h.page}:${h.i}`), isPlace = new Set(keys);
  for (const [id, hit] of matched) {
    // a place of its own heading: not one of the places sharing a section (the Portals under "## Portali")
    if (hit.i < 0 || keys.filter(k => k === `${hit.page}:${hit.i}`).length > 1) continue;
    const it = pages[hit.page].it.headings, level = it[hit.i].level, js = [];
    if (level < 3) continue;
    for (let j = hit.i + 1; j < it.length && it[j].level > level; j++)
      if (it[j].level === level + 1 && !isPlace.has(`${hit.page}:${j}`) && !NOT_SITES.has(norm(it[j].text))) js.push(j);
    if (!js.length) continue;
    for (const [lang, list] of Object.entries(out)) {
      const place = list.find(p => p.id === id);
      if (!place || place.map) continue;
      const page = pages[hit.page][lang], useIt = !page || page.misaligned, hs = useIt ? it : page.headings;
      // below the surface: the depth of a section (src/places.yml depths, by its Italian name)
      const depths = src.find(p => p.id === id)?.depths ?? {};
      place.within = js.map(j => Object.fromEntries(Object.entries({
        name: hs[j].text, text: hs[j].body.length ? hs[j].body : null, link: pageUrl(useIt ? "it" : lang, hit.page, hs[j].anchor),
        depth: depths[it[j].text],
      }).filter(([, v]) => v != null)));
    }
  }
}

/** Ray casting: is the [y, x] point inside the polygon of [y, x] points? */
function inside([y, x], poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * src/roads.yml: each road is a list of points, [y, x] or {place: <id>} (the road passes
 * through that place, so roads connect at places). `label` links the road to the place of
 * type "road" that carries its name on the map; `name` overrides it.
 */
function loadRoads(places, warn) {
  const file = path.join(ROOT, "src/roads.yml");
  const roads = (fs.existsSync(file) && yaml.load(fs.readFileSync(file, "utf8"))) || [];
  const byId = new Map(places.map(p => [p.id, p]));
  const ids = new Set();
  return roads.flatMap(r => {
    if (!r?.id || ids.has(r.id)) { warn(`roads: missing or duplicate id ${r?.id}`); return []; }
    ids.add(r.id);
    if (r.label && byId.get(r.label)?.type !== "road") warn(`roads: ${r.id} label "${r.label}" is not a road name in places.yml`);
    const points = (r.points ?? []).map(pt => {
      if (Array.isArray(pt)) return { loc: pt };
      const place = byId.get(pt?.place);
      if (!place || place.type === "region") { warn(`roads: ${r.id} goes through unknown place "${pt?.place}"`); return null; }
      return { loc: place.loc, place: place.id };
    }).filter(Boolean);
    if (points.length < 2) { warn(`roads: ${r.id} needs at least 2 points`); return []; }
    return [{ id: r.id, label: r.label, name: r.name, points }];
  });
}

/** Everything the map needs, per language: what the atlas pages and the site widgets load */
export function atlasData(site = SITE) {
  const result = analyze(site);
  const ui = yaml.load(fs.readFileSync(path.join(ROOT, "src/ui.yml"), "utf8"));
  const config = yaml.load(fs.readFileSync(path.join(ROOT, "src/atlas.yml"), "utf8"));
  // where the painting lies on the planet (tools/vector/frame.py)
  config.frame = JSON.parse(fs.readFileSync(path.join(ROOT, "maps/source/frame.json"), "utf8"));
  delete config.frame.calibration;
  const data = {};
  for (const [lang, list] of Object.entries(result.out)) {
    const names = new Map(list.map(p => [p.id, p.name]));
    data[lang] = {
      lang,
      ui: ui[lang],
      languages: Object.fromEntries(Object.keys(LANGUAGES).map(l => [l, ui[l].language])),
      config,
      places: list,
      ...(result.timeline ? { history: result.timeline[lang] } : {}),
      ...(result.mv ? { multiverse: result.mv.data[lang] } : {}),
      ...(result.adventures ? { hooks: result.adventures[lang] } : {}),
      ...(result.randomTables ? { tables: result.randomTables[lang] } : {}),
      roads: result.roads.map(r => ({
        id: r.id,
        name: r.name?.[lang] ?? r.name?.it ?? (r.label ? names.get(r.label) : null) ?? null,
        label: r.label,
        names: r.name, // as written in roads.yml, for the editor
        points: r.points,
      })),
    };
  }
  return { ...result, data };
}

/**
 * Site page path → heading anchor ("" for the page title) → place id.
 * Used by the site build (docs/.vuepress/config.js) for its "see on the map" links.
 */
export function placeLinks(site = SITE) {
  const { places, pages, matched } = analyze(site);
  const links = {};
  for (const p of places) {
    const hit = matched.get(p.id);
    if (!hit) continue;
    for (const lang of Object.keys(LANGUAGES)) {
      const page = pages[hit.page][lang];
      if (!page || page.misaligned) continue;
      const key = `/${LANGUAGES[lang]}geography/${hit.page === "README" ? "" : `${hit.page}.html`}`;
      const anchor = hit.i < 0 ? "" : page.headings[hit.i].anchor;
      ((links[key] ??= {})[anchor] ??= new Set()).add(p.id);
    }
  }
  // A section shared by several places (e.g. "Portals") has no single place to show
  for (const page of Object.values(links)) for (const [a, ids] of Object.entries(page)) ids.size === 1 ? (page[a] = [...ids][0]) : delete page[a];
  return links;
}

/**
 * The icons of the atlas, src/icons/*.svg (24×24, lines in currentColor), as CSS variables: --ico-<name> for
 * each, and in another colour (--ico-<name>-<colour>) where atlas.css asks for it
 */
// the colours of the variants (--ico-<name>-<colour>); the kinds of place (atlas.css .ico[data-type], the pins of Moderno)
const ICON_COLORS = { brand: "#775200", muted: "#777", ok: "#2e7d32", light: "#fff", night: "#f4e9d4",
  capital: "#d23c2b", city: "#c95f20", keep: "#6b5a8e", ruin: "#8a7a66", observatory: "#2f6f9a", portal: "#2a8a7a", place: "#5f6b75" };
function iconsCss() {
  const dir = path.join(ROOT, "src/icons");
  const svg = Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith(".svg")).sort().map(f => [f.slice(0, -4), fs.readFileSync(path.join(dir, f), "utf8").trim()]));
  const uri = (name, color) => `url("data:image/svg+xml,${svg[name].replaceAll("currentColor", color).replaceAll('"', "'").replace(/[#<>%]/g, encodeURIComponent)}")`;
  const vars = Object.fromEntries(Object.keys(svg).map(n => [n, uri(n, "#333")]));
  const css = ["atlas.css", "atlas-map.css"].map(f => fs.readFileSync(path.join(ROOT, "assets/css", f), "utf8")).join("\n");
  for (const [, name] of css.matchAll(/var\(--ico-([\w-]+)\)/g)) {
    if (vars[name]) continue;
    const [, icon, color] = name.match(/^(.+)-(\w+)$/) ?? [];
    if (!svg[icon] || !ICON_COLORS[color]) throw new Error(`atlas.css: no icon "${name}" in src/icons`);
    vars[name] = uri(icon, ICON_COLORS[color]);
  }
  return `/* Generated by \`npm run sync\` from src/icons */\n:root {\n${Object.entries(vars).map(([n, u]) => `  --ico-${n}: ${u};`).join("\n")}\n}\n`;
}

// The places with a page on the site, by type, as plain HTML (the <noscript> of the atlas pages)
function placesHtml(ui, places) {
  const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const linked = places.filter(p => p.link && p.name);
  const types = [...new Set(["region", "capital", "city", "ruin", "keep", "village", ...linked.map(p => p.type)])];
  const sections = types.map(type => {
    const list = linked.filter(p => p.type === type).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return "";
    const items = list.map(p => `<li><a href="${esc(p.link)}">${esc(p.name)}</a></li>`).join("");
    return `<h2>${esc(ui.layers?.[type] ?? ui.types?.[type] ?? type)}</h2><ul>${items}</ul>`;
  });
  return `<h1>${esc(ui.title)}</h1><p>${esc(ui.description)}</p>${sections.join("")}`;
}

function main() {
  const { out, roads, cities, mv, stats, warnings, notes, data } = atlasData();
  const ui = yaml.load(fs.readFileSync(path.join(ROOT, "src/ui.yml"), "utf8"));
  if (!CHECK) {
    fs.mkdirSync(path.join(ROOT, "data", "cities"), { recursive: true });
    // the city map images, from the site's public folder
    for (const img of cities) fs.copyFileSync(imgFile(img), path.join(ROOT, "data", "cities", imgName(img)));
    // the painting of the Multiverse (its Legacy style)
    for (const img of mv?.images ?? []) fs.copyFileSync(img, path.join(ROOT, "data", path.basename(img)));
    if (fs.existsSync(CITIES)) for (const id of fs.readdirSync(CITIES)) if (fs.existsSync(path.join(CITIES, id, "city.json")))
      fs.writeFileSync(path.join(ROOT, "data", "cities", `${id}.json`), bundleCity(id));
    for (const [lang, d] of Object.entries(data)) {
      fs.writeFileSync(path.join(ROOT, "data", `atlas.${lang}.js`), `// Generated by \`npm run sync\` — edit src/ and the site instead\nwindow.ATLAS = ${JSON.stringify(d)};\n`);
    }
    fs.writeFileSync(path.join(ROOT, "assets/css/atlas-icons.css"), iconsCss());
    // One page per language from src/map.html; ?v= busts Netlify/browser caches when data or code change
    const template = fs.readFileSync(path.join(ROOT, "src/map.html"), "utf8");
    const hash = createHash("sha1").update(JSON.stringify(data));
    for (const dir of ["assets/js", "assets/css"]) for (const f of fs.readdirSync(path.join(ROOT, dir)).sort()) hash.update(fs.readFileSync(path.join(ROOT, dir, f)));
    const version = hash.digest("hex").slice(0, 8);
    /* The modules: an import map gives each its version (the imports between them carry none, so a new
       release is never mixed with old files in a cache), and the ones atlas.js needs at once are fetched
       together instead of one after the other */
    const js = fs.readdirSync(path.join(ROOT, "assets/js")).filter(f => f.endsWith(".js")).sort();
    const PRELOAD = ["atlas-core.js", "atlas-map.js", "atlas-city.js", "atlas-daynight.js", "atlas-time.js", "atlas-multiverse.js", "city.js"];
    const modules = `<script type="importmap">${JSON.stringify({ imports: Object.fromEntries(js.map(f => [`/assets/js/${f}`, `/assets/js/${f}?v=${version}`])) })}</script>\n    ` +
      PRELOAD.filter(f => js.includes(f)).map(f => `<link rel="modulepreload" href="/assets/js/${f}?v=${version}" />`).join("\n    ");
    const alternates = Object.keys(LANGUAGES).map(l => `<link rel="alternate" hreflang="${l}" href="https://atlas.aumyr.world/${l}/" />`).join("\n    ");
    for (const lang of Object.keys(LANGUAGES)) {
      const vars = { lang, title: ui[lang].title, description: ui[lang].description, alternates, version, modules, places: placesHtml(ui[lang], out[lang]) };
      fs.mkdirSync(path.join(ROOT, lang), { recursive: true });
      // /<lang>/ is the short address (shared links); /<lang>/aumyr.html keeps the old links working
      const page = template.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k]);
      for (const file of ["index.html", "aumyr.html"]) fs.writeFileSync(path.join(ROOT, lang, file), page);
    }
  }

  console.log(`${stats.matched}/${stats.total} places matched to the site, ${roads.length} roads, ${out.it.filter(p => p.map).length} city maps`);
  for (const lang of Object.keys(LANGUAGES)) console.log(`  ${lang}: ${out[lang].filter(p => p.link).length} with a link, ${out[lang].filter(p => p.pop).length} with a description`);
  if (process.argv.includes("--verbose")) for (const n of notes) console.log(`  · ${n}`);
  else if (notes.length) console.log(`  ${notes.length} notes (--verbose to list)`);
  for (const w of warnings) console.log(`  ! ${w}`);
  if (CHECK && warnings.length) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
