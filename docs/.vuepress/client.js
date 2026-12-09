import { defineClientConfig } from "vuepress/client";
import { nextTick, onMounted, watch } from "vue";
import { useRoute } from "vuepress/client";
import AtlasMap from "./components/AtlasMap.vue";

/* "See on the map" links next to the headings of the places shown on atlas.aumyr.world.
   /atlas-links.json (page path → heading anchor → place id) is written by config.js from
   atlas/src/places.yml; a place that isn't on the map simply gets no link. */

const ATLAS = __ATLAS_URL__;
const LABELS = { it: "Vedi sulla mappa", en: "See on the map", fr: "Voir sur la carte" };
const ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/></svg>';

let index = null;
const loadIndex = () =>
  (index ??= fetch("/atlas-links.json")
    .then(r => (r.ok ? r.json() : {}))
    .catch(() => ({})));

async function addLinks(path) {
  if (typeof document === "undefined" || !path.includes("geography/")) return;
  const page = (await loadIndex())[decodeURI(path)];
  if (!page) return;
  await nextTick();
  const doc = document.querySelector(".vp-doc");
  if (!doc) return;
  const lang = path.startsWith("/en/") ? "en" : path.startsWith("/fr/") ? "fr" : "it";
  for (const [anchor, place] of Object.entries(page)) {
    const heading = anchor ? doc.querySelector(`[id="${CSS.escape(anchor)}"]`) : doc.querySelector("h1");
    if (!heading || heading.querySelector(".aumyr-map-link")) continue;
    const a = document.createElement("a");
    a.className = "aumyr-map-link";
    a.href = `${ATLAS}/${lang}/aumyr.html?place=${encodeURIComponent(place)}`;
    a.target = "_blank";
    a.rel = "noopener";
    a.title = a.ariaLabel = LABELS[lang];
    a.innerHTML = ICON;
    heading.append(a);
  }
}

export default defineClientConfig({
  // <AtlasMap place="…" /> in the Markdown: a map widget (components/AtlasMap.vue)
  enhance({ app }) {
    app.component("AtlasMap", AtlasMap);
  },
  setup() {
    const route = useRoute();
    onMounted(() => {
      addLinks(route.path);
      watch(() => route.path, path => setTimeout(() => addLinks(path), 50));
    });
  },
});
