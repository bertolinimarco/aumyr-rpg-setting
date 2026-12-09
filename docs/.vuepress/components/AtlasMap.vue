<!--
  A map of Aumyr inside a page, from atlas.aumyr.world:
    <AtlasMap place="dunmere" />                 one place (id from atlas/src/places.yml), its card on click
    <AtlasMap place="dunmere,nordur" />          several places: the map fits them all
    <AtlasMap place="nordavind" />               a region: its borders
    <AtlasMap route="dunmere,nordur" />          the route over the known roads
    <AtlasMap place="nordur" city />             a city's own map (its vector map on the planet, place.map in
                                                 maps/cities): the view fits the city, its sites and districts named
  Options: zoom (painting zooms 4…10 as in the first atlas, default 7.4; the old -3…1 still works), height (default 360px),
  map-style (moderno, classic, hex, legacy; default moderno).
  MapLibre and the map load only in the browser and only on pages that use the widget; the vector
  data and the tiles come from the atlas (atlas/maps/vector).
  The map starts still so the page scrolls over it: a click makes it interactive.
-->
<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { usePageLang } from "vuepress/client";

const props = defineProps({
  place: { type: String, default: "" },
  route: { type: String, default: "" },
  zoom: { type: [Number, String], default: 7.4 },
  height: { type: String, default: "360px" },
  mapStyle: { type: String, default: "moderno" },
  city: { type: Boolean, default: false },
});

const ATLAS = __ATLAS_URL__;
const pageLang = usePageLang();
const lang = ["en", "fr"].find(l => pageLang.value.startsWith(l)) ?? "it";
const el = ref(null);
const active = ref(false);
const ui = ref({});
const href = ref(`${ATLAS}/${lang}/aumyr.html`);
let atlas = null;

const ids = s => s.split(",").map(x => x.trim()).filter(Boolean);
// zoom of the first (Leaflet) atlas: -3…1
const zoomOf = z => (Number(z) < 3.5 ? Number(z) + 7.4 : Number(z));

function activate() {
  if (active.value || !atlas) return;
  active.value = true;
  const { map } = atlas;
  map.scrollZoom.enable();
  map.dragPan.enable();
  map.touchZoomRotate.enable();
  map.touchZoomRotate.disableRotation();
  map.doubleClickZoom.enable();
}

onMounted(async () => {
  const [{ default: ml }, { createAtlas }, data, { CITY_MAX }] = await Promise.all([
    import("maplibre-gl"),
    import("../../../atlas/assets/js/atlas-core.js"),
    fetch(`/atlas/atlas.${lang}.json`).then(r => r.json()),
    import("../../../atlas/assets/js/atlas-city.js"),
    import("maplibre-gl/dist/maplibre-gl.css"),
    import("../../../atlas/assets/css/atlas-core.css"),
  ]);
  if (!el.value) return;
  ui.value = data.ui;
  atlas = createAtlas(ml, el.value, {
    data,
    base: ATLAS,
    mode: "widget",
    style: props.mapStyle,
    options: { scrollZoom: false, dragPan: false, touchZoomRotate: false, doubleClickZoom: false },
  });
  const { map, byId } = atlas;
  map.addControl(new ml.NavigationControl({ showCompass: false }), "top-left");

  const wanted = ids(props.route || props.place).map(id => byId.get(id)).filter(Boolean);
  if (!wanted.length) return;
  href.value = atlas.placeUrl(wanted[0].place.id);
  const zoom = atlas.Z(zoomOf(props.zoom)); // painting zoom → MapLibre zoom (atlas-map.js)
  // the places of the widget keep their name on the map
  atlas.ready.then(() => {
    for (const { label } of wanted) label?.el.classList.add("atlas-focus", "lbl-pinned");
    atlas.vector.declutter();
  });

  const route = props.route && wanted.length > 1 ? atlas.route(wanted[0].place.id, wanted.at(-1).place.id) : null;
  if (route) {
    atlas.showLine(route.points, { fit: false });
    atlas.fitPoints(route.points);
  } else if (wanted.length === 1) {
    const { place } = wanted[0];
    if (props.city && place.map?.bbox) {
      // into the city: past the world's zoom cap, the bbox of its map in view
      const [w, s, e, n] = place.map.bbox;
      map.setMaxZoom(CITY_MAX);
      href.value = `${ATLAS}/${lang}/aumyr.html?m=${encodeURIComponent(place.id)}`; // the atlas opens inside the city
      map.fitBounds([[w, s], [e, n]], { padding: 10, animate: false });
    } else if (place.type === "region") {
      atlas.setVisible("region", true);
      atlas.focus(place.id, { animate: false });
    } else map.jumpTo({ center: atlas.fromAtlas(place.loc), zoom });
  } else {
    atlas.fitPoints(wanted.map(w => w.place.loc), null, zoom);
  }
});

onBeforeUnmount(() => atlas?.map.remove());
</script>

<template>
  <figure class="atlas-widget" :style="{ height }">
    <div ref="el" class="atlas-widget-map" @click="activate" />
    <button v-if="!active" type="button" class="atlas-widget-cover" :aria-label="ui.explore" @click="activate">
      <span>{{ ui.explore }}</span>
    </button>
    <a class="atlas-widget-open" :href="href" target="_blank" rel="noopener">{{ ui.openAtlas ?? "Atlas" }} ↗</a>
  </figure>
</template>

<style>
.atlas-widget {
  position: relative;
  clear: both;
  margin: 1.5rem 0;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 1px 6px rgb(0 0 0 / 25%);
  background: #9fcfe3;
}
/* over maplibre-gl.css (.maplibregl-map is position: relative) */
.atlas-widget .atlas-widget-map {
  position: absolute;
  inset: 0;
}
.atlas-widget-cover {
  position: absolute;
  inset: 0;
  z-index: 900;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 0 14px;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.atlas-widget-cover span {
  padding: 4px 12px;
  border-radius: 14px;
  background: rgb(0 0 0 / 55%);
  color: #fff;
  font: 600 13px system-ui, sans-serif;
  opacity: 0;
  transition: opacity 0.2s;
}
.atlas-widget:hover .atlas-widget-cover span,
.atlas-widget-cover:focus-visible span {
  opacity: 1;
}
.atlas-widget .atlas-widget-open {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 1000;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgb(255 255 255 / 90%);
  box-shadow: 0 1px 4px rgb(0 0 0 / 30%);
  color: #775200;
  font: 600 13px system-ui, sans-serif;
  text-decoration: none;
}
.atlas-widget .atlas-widget-open:hover {
  text-decoration: underline;
}
/* The site theme styles every image: not the map's */
.atlas-widget img {
  max-width: none !important;
  margin: 0;
  border-radius: 0;
}
</style>
