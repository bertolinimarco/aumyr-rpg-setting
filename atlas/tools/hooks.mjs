/**
 * Adventure hooks: the campaigns and adventures of the site's "Ideas and Plots" (almanac/adventures.md), each
 * with its text, its link on the site and the places of the map it names. Languages are aligned to Italian by
 * position (same rule as the geography pages); the places come from the Italian text, matched to the Italian
 * names of places.yml. Most hooks name no place on purpose (the master sets them where they like): those are in
 * the list only.
 */
import fs from "node:fs";
import path from "node:path";

const FILE = "almanac/adventures.md";
// "Mare del Tramonto" before "Tramonto": the longest names first, and a name found is taken out of the text
const norm = s => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").toLowerCase();
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** # title, then ## groups with their ### entries (title, anchor, paragraphs) */
function parse(file, slugify, plain) {
  const doc = { title: null, groups: [] };
  let group = null, entry = null, para = "";
  const flush = () => { if (entry && para.trim()) entry.text.push(plain(para)); para = ""; };
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^(#{1,3}) (.+)$/);
    if (m) {
      flush();
      const text = m[2].trim();
      if (m[1] === "#") doc.title = text;
      else if (m[1] === "##") { group = { name: text, entries: [] }; doc.groups.push(group); entry = null; }
      else if (group) { entry = { title: text, anchor: slugify(text), text: [] }; group.entries.push(entry); }
      continue;
    }
    if (!line.trim()) flush();
    else if (entry && !/^(!\[|:::|<)/.test(line.trim())) para += ` ${line.trim()}`;
  }
  flush();
  return doc;
}

export function hooks({ site, siteUrl, languages, places, slugify, plain, warn }) {
  const docs = {};
  for (const [lang, dir] of Object.entries(languages)) {
    const file = path.join(site, dir, FILE);
    if (fs.existsSync(file)) docs[lang] = parse(file, slugify, plain);
    else warn(`hooks: ${FILE} missing in ${lang}`);
  }
  const it = docs.it;
  if (!it) return null;

  const names = places.filter(p => p.name?.it?.length > 3)
    .map(p => ({ id: p.id, re: new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(norm(p.name.it))}(?=$|[^\\p{L}\\p{N}])`, "u"), len: p.name.it.length }))
    .sort((a, b) => b.len - a.len);
  const placesOf = e => {
    let text = norm(`${e.title} ${e.text.join(" ")}`);
    const ids = [];
    for (const n of names) if (n.re.test(text)) { ids.push(n.id); text = text.replace(n.re, "$1#"); }
    return ids;
  };
  const where = it.groups.map(g => g.entries.map(placesOf));

  const out = {};
  for (const lang of Object.keys(languages)) {
    let doc = docs[lang] ?? it;
    const same = doc.groups.length === it.groups.length && doc.groups.every((g, i) => g.entries.length === it.groups[i].entries.length);
    if (!same) { warn(`hooks: ${FILE} in ${lang} does not have the entries of the Italian one`); doc = it; }
    const url = `${siteUrl}/${doc === it ? "" : languages[lang]}${FILE.replace(/\.md$/, ".html")}`;
    out[lang] = {
      title: doc.title, link: url,
      groups: doc.groups.map((g, i) => ({
        name: g.name,
        items: g.entries.map((e, j) => ({ title: e.title, text: e.text, link: `${url}#${e.anchor}`, ...(where[i][j].length ? { places: where[i][j] } : {}) })),
      })),
    };
  }
  return out;
}
