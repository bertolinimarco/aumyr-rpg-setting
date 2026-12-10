/**
 * The Multiverse of the atlas (atlas-multiverse.js), from src/multiverse.yml and the site's page multiverse/:
 * each plane takes its name, its group (the ## heading above it), its text and its link from the page, matched
 * to its heading in Italian and to the other languages by position. Its ties to Aumyr name a place, or a
 * numbered place of a city map, whose text is the site's.
 */
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

const norm = s => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** The text of a page before its first ## heading (its image left out) */
function introOf(file, plain) {
  const out = [];
  let cur = "";
  for (const line of fs.readFileSync(file, "utf8").split("\n").slice(1)) {
    if (/^#{2,} /.test(line)) break;
    const l = line.trim();
    if (!l || /^(!\[|:::|<)/.test(l)) { if (cur) out.push(plain(cur)); cur = ""; continue; }
    cur += ` ${l}`;
  }
  if (cur) out.push(plain(cur));
  return out.filter(Boolean);
}

/** The sentence of a text that names the plane (the reason of the tie), else its start */
function quote(text, name, shorten) {
  const words = norm(name).split(/[^a-z]+/).filter(w => w.length > 4);
  const hit = (text.match(/[^.!?]+[.!?]+/g) ?? [text]).map(s => s.trim()).find(s => words.some(w => norm(s).includes(w)));
  return hit ?? shorten(text);
}

export function multiverse({ root, site, siteUrl, languages, out, parsePage, plain, shorten, warn }) {
  const src = yaml.load(fs.readFileSync(path.join(root, "src/multiverse.yml"), "utf8"));
  const file = lang => path.join(site, languages[lang], "multiverse/README.md");
  const pages = Object.fromEntries(Object.keys(languages).filter(l => fs.existsSync(file(l))).map(l => [l, parsePage(file(l))]));
  if (!pages.it) { warn("multiverse: the site has no multiverse/README.md"); return null; }
  for (const [lang, p] of Object.entries(pages)) if (p.headings.length !== pages.it.headings.length) warn(`multiverse: ${p.headings.length} headings in ${lang}, ${pages.it.headings.length} in Italian`);
  const ids = new Set(src.planes.map(p => p.id));
  for (const [a, b] of src.lines) if (!ids.has(a) || !ids.has(b)) warn(`multiverse: line ${a}–${b} names an unknown plane`);
  const index = src.planes.map(p => {
    const i = pages.it.headings.findIndex(h => h.level === 3 && norm(h.text) === norm(p.heading));
    if (i < 0) warn(`multiverse: no heading "${p.heading}" on the site`);
    return i;
  });
  const images = new Set();
  const data = {};
  for (const lang of Object.keys(languages)) {
    const page = pages[lang] && pages[lang].headings.length === pages.it.headings.length ? pages[lang] : pages.it;
    const url = anchor => `${siteUrl}/${languages[lang]}multiverse/${anchor ? `#${anchor}` : ""}`;
    const places = new Map(out[lang].map(p => [p.id, p]));
    const itPlaces = new Map(out.it.map(p => [p.id, p]));
    const group = i => [...page.headings.slice(0, i)].reverse().find(h => h.level === 2);
    const image = fs.readFileSync(file(pages[lang] ? lang : "it"), "utf8").match(/!\[[^\]]*\]\((\/images\/[\w.-]+)\)/)?.[1] ?? null;
    if (image) images.add(image);
    const voidAt = pages.it.headings.findIndex(h => h.level === 2 && /vuoto/i.test(h.text));
    const planes = src.planes.map((p, k) => {
      const h = page.headings[index[k]];
      if (!h) return null;
      const name = p.name?.[lang] ?? p.name?.it ?? h.text;
      const aumyr = (p.aumyr ?? []).map(t => {
        const place = places.get(t.place), it = itPlaces.get(t.place);
        if (!place) { warn(`multiverse: ${p.id} names the unknown place ${t.place}`); return null; }
        if (!t.site) return { place: place.id, name: place.name, text: place.pop ?? "" };
        const i = it.map?.sites.findIndex(s => norm(s.name) === norm(t.site)) ?? -1;
        const s = place.map?.sites[i];
        if (!s) { warn(`multiverse: ${p.id}: no numbered place "${t.site}" in ${t.place}`); return null; }
        return { place: place.id, key: `s${i}`, site: s.name, name: place.name, text: quote(s.text?.join(" ") ?? "", name, shorten) };
      }).filter(Boolean);
      return { id: p.id, kind: p.kind, name, group: group(index[k])?.text ?? null, pop: h.pop, text: h.body, link: url(h.anchor),
        ...(p.at ? { at: p.at, r: p.r ?? 45 } : {}), ...(aumyr.length ? { aumyr } : {}) };
    }).filter(Boolean);
    data[lang] = {
      title: page.title,
      intro: introOf(file(pages[lang] ? lang : "it"), plain),
      link: url(""),
      void: voidAt >= 0 ? { name: page.headings[voidAt].text, text: page.headings[voidAt].body, link: url(page.headings[voidAt].anchor) } : null,
      image: image ? `/data/${path.basename(image)}` : null,
      size: [980, 1450],
      planes,
      lines: src.lines,
    };
  }
  return { data, images: [...images].map(i => path.join(site, ".vuepress/public", i)) };
}
