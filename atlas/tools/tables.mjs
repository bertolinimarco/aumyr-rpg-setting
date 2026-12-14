/**
 * The site's random tables (almanac/tables.md), for Master mode: the encounters on a journey (Directions), the
 * rumours of a town and a character met there (cards). Each table is a ### heading with a numbered list, the
 * names two bold lines of syllables; languages are aligned to Italian by position, a language whose table has
 * not the same number of entries uses the Italian one.
 */
import fs from "node:fs";
import path from "node:path";

const FILE = "almanac/tables.md";
// the tables the atlas uses, by their Italian title
const USED = { "lungo la via": "road", "in citta e nei villaggi": "town", "imprevisti": "twists",
  "nomi": "names", "aspetto": "looks", "carattere": "traits", "cosa porta con se": "items" };
const norm = s => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

function parse(file, slugify, plain) {
  const tables = [];
  let t = null, group = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const h = line.match(/^(#{2,3}) (.+)$/);
    if (h) {
      const title = h[2].trim();
      if (h[1] === "##") { group = { title, anchor: slugify(title) }; t = null; }
      else tables.push(t = { title, anchor: slugify(title), group, items: [] });
      continue;
    }
    const m = line.match(/^\d+\. (.+)$/);
    if (t && m) t.items.push(plain(m[1]));
    // the names: syllables in two parts, "**First part:** Ad, Alle, …."
    const n = line.match(/^\*\*[^*]+\*\*\s*(.+?)\.?$/);
    if (t && n) (t.parts ??= []).push(n[1].split(/,\s*/).filter(Boolean));
  }
  return tables;
}

export function tables({ site, siteUrl, languages, slugify, plain, warn }) {
  const docs = {};
  for (const [lang, dir] of Object.entries(languages)) {
    const file = path.join(site, dir, FILE);
    if (fs.existsSync(file)) docs[lang] = parse(file, slugify, plain);
    else warn(`tables: ${FILE} missing in ${lang}`);
  }
  const it = docs.it;
  if (!it) return null;
  const keys = it.map(t => USED[norm(t.title)]);
  for (const k of Object.values(USED)) if (!keys.includes(k)) warn(`tables: no "${Object.keys(USED).find(x => USED[x] === k)}" table in ${FILE}`);
  const out = {};
  for (const lang of Object.keys(languages)) {
    const doc = docs[lang] ?? it, url = l => `${siteUrl}/${languages[l]}${FILE.replace(/\.md$/, ".html")}`;
    out[lang] = {};
    it.forEach((t, i) => {
      if (!keys[i]) return;
      let own = doc[i];
      if (!own || own.items.length !== t.items.length || own.parts?.length !== t.parts?.length) { if (docs[lang]) warn(`tables: "${t.title}" in ${lang} does not have the entries of the Italian one`); own = null; }
      const src = own ?? t;
      out[lang][keys[i]] = { title: src.title, link: `${url(own ? lang : "it")}#${src.anchor}`, items: src.items, ...(src.parts ? { parts: src.parts } : {}),
        ...(src.group ? { group: { title: src.group.title, link: `${url(own ? lang : "it")}#${src.group.anchor}` } } : {}) };
    });
  }
  return out;
}
