import { defineUserConfig } from "vuepress";
import { viteBundler } from "@vuepress/bundler-vite";
import { defaultTheme } from "@vuepress/theme-default";
import { searchPlugin } from "@vuepress/plugin-search";
import { pwaPlugin } from "@vuepress/plugin-pwa";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { atlasData, placeLinks } from "../../atlas/tools/sync.mjs";

// Atlas files generated from atlas/src at every build and dev start (gitignored):
// - atlas-links.json: which headings are places on atlas.aumyr.world ("see on the map" links, client.js)
// - atlas/atlas.<lang>.json: the map data of the <AtlasMap> widgets (components/AtlasMap.vue)
const SITE = fileURLToPath(new URL("..", import.meta.url));
const PUBLIC = fileURLToPath(new URL("./public/", import.meta.url));
fs.writeFileSync(`${PUBLIC}atlas-links.json`, JSON.stringify(placeLinks(SITE)));
fs.mkdirSync(`${PUBLIC}atlas`, { recursive: true });
for (const [lang, data] of Object.entries(atlasData(SITE).data)) {
  fs.writeFileSync(`${PUBLIC}atlas/atlas.${lang}.json`, JSON.stringify(data));
}

// Back to top, medium zoom, active header links, external link icon and git (last updated)
// are included in the default theme.

export default defineUserConfig({
  // @vuepress/theme-helper (used by the default theme) must be bundled for server rendering
  bundler: viteBundler({
    viteOptions: { ssr: { noExternal: ["@vuepress/theme-helper"] } },
  }),

  // Where the "see on the map" links and the map widgets point (ATLAS_URL to test against a local atlas)
  define: { __ATLAS_URL__: process.env.ATLAS_URL ?? "https://atlas.aumyr.world" },

  // The PWA service worker already caches the assets
  shouldPrefetch: false,

  head: [
    ["meta", { name: "theme-color", content: "#2196f3" }],
    ["link", { rel: "manifest", href: "/manifest.webmanifest" }],
    [
      "link",
      { rel: "apple-touch-icon", href: "/assets/favicon/icon-180x180.png" },
    ],
    ["link", { rel: "icon", href: "/assets/favicon/icon-512x512.png" }],
  ],
  locales: {
    "/": {
      lang: "it-IT",
      title: "Aumyr",
      description:
        "Ambientazione Fantasy per Giochi di Ruolo. Centinaia di idee per le tue avventure e campagne.",
    },
    "/en/": {
      lang: "en-US",
      title: "Aumyr",
      description:
        "Fantasy Setting for Roleplaying Games. Hundreds of ideas for your adventures and campaigns.",
    },
    "/fr/": {
      lang: "fr-FR",
      title: "Aumyr",
      description:
        "Environnement de fantasy pour jeux de rôle. Des centaines d'idées pour vos aventures et campagnes.",
    },
    // "/es/": {
    //   lang: "es-ES",
    //   title: "Aumyr",
    //   description:
    //     "Entorno de fantasía para juegos de rol. Cientos de ideas para tus aventuras y campañas.",
    // },
    // "/de/": {
    //   lang: "de-DE",
    //   title: "Aumyr",
    //   description:
    //     "Fantasy-Umgebung für Rollenspiele. Hunderte von Ideen für Ihre Abenteuer und Kampagnen.",
    // },
  },
  markdown: {
    headers: { level: [2, 3, 4] },
  },

  theme: defaultTheme({
    logo: "/assets/img/logo-aumyr-world.svg",
    sidebar: "heading",
    contributors: false,
    socialLinks: [{ icon: "github", link: "https://github.com/bertolinimarco/aumyr-rpg-setting" }],

    locales: {
      "/": {
        label: "🇮🇹 Italiano",
        editLink: {
          pattern: "https://github.com/bertolinimarco/aumyr-rpg-setting/edit/master/docs/:path",
          text: "Modifica pagina su GitHub",
        },
        lastUpdated: { text: "Ultimo aggiornamento" },
        outline: { label: "In questa pagina" },
        docFooter: { prev: "Pagina precedente", next: "Pagina successiva" },
        returnToTopLabel: "Torna su",
        sidebarMenuLabel: "Menu",
        langMenuLabel: "Lingua",
        darkModeSwitchLabel: "Aspetto",
        lightModeSwitchTitle: "Passa al tema chiaro",
        darkModeSwitchTitle: "Passa al tema scuro",
        notFound: { title: "PAGINA NON TROVATA", quote: "Mmmm... non c'è nulla qui", linkText: "Torna alla Home" },
        nav: [
          // { text: "Home", link: "/" },
          {
            text: "Il Mondo",
            items: [
              { text: "Geografia", link: "/geography/" },
              { text: "Società", link: "/society/" },
              { text: "Cronologia", link: "/chronology/" },
              { text: "Multiverso", link: "/multiverse/" },
              { text: "Divinità", link: "/dieties/" },
            ],
          },
          {
            text: "Almanacco",
            items: [
              { text: "Idee e Trame", link: "/almanac/adventures.md" },
              { text: "Creature", link: "/almanac/creatures.md" },
              { text: "Oggetti", link: "/almanac/items.md" },
              { text: "Personaggi", link: "/almanac/characters.md" },
              { text: "Le Figure", link: "/almanac/figures.md" },
              { text: "Tabelle", link: "/almanac/tables.md" },
            ],
          },
        ],
      },
      "/en/": {
        label: "🇬🇧 English",
        editLink: {
          pattern: "https://github.com/bertolinimarco/aumyr-rpg-setting/edit/master/docs/:path",
          text: "Edit this page on GitHub",
        },
        lastUpdated: { text: "Last Updated" },
        outline: { label: "On this page" },
        docFooter: { prev: "Previous page", next: "Next page" },
        returnToTopLabel: "Return to top",
        sidebarMenuLabel: "Menu",
        langMenuLabel: "Language",
        darkModeSwitchLabel: "Appearance",
        lightModeSwitchTitle: "Switch to light theme",
        darkModeSwitchTitle: "Switch to dark theme",
        notFound: { title: "PAGE NOT FOUND", quote: "Mmmm... nothing here", linkText: "Back to Home" },
        nav: [
          {
            text: "The World",
            items: [
              { text: "Geography", link: "/en/geography/" },
              { text: "Society", link: "/en/society/" },
              { text: "Chronology", link: "/en/chronology/" },
              { text: "Multiverse", link: "/en/multiverse/" },
              { text: "Dieties", link: "/en/dieties/" },
            ],
          },
          {
            text: "Almanac",
            items: [
              { text: "Ideas and Plots", link: "/en/almanac/adventures.md" },
              { text: "Creatures", link: "/en/almanac/creatures.md" },
              { text: "Items", link: "/en/almanac/items.md" },
              { text: "NPCs", link: "/en/almanac/characters.md" },
              { text: "The Figures", link: "/en/almanac/figures.md" },
              { text: "Tables", link: "/en/almanac/tables.md" },
            ],
          },
        ],
      },
      "/fr/": {
        label: "🇫🇷 Français",
        editLink: {
          pattern: "https://github.com/bertolinimarco/aumyr-rpg-setting/edit/master/docs/:path",
          text: "Modifier cette page sur GitHub",
        },
        lastUpdated: { text: "Dernière mise à jour" },
        outline: { label: "Sur cette page" },
        docFooter: { prev: "Page précédente", next: "Page suivante" },
        returnToTopLabel: "Retour en haut",
        sidebarMenuLabel: "Menu",
        langMenuLabel: "Langue",
        darkModeSwitchLabel: "Apparence",
        lightModeSwitchTitle: "Passer au thème clair",
        darkModeSwitchTitle: "Passer au thème sombre",
        notFound: { title: "PAGE INTROUVABLE", quote: "Mmmm... rien ici", linkText: "Retour à l'accueil" },
        nav: [
          {
            text: "Le Monde",
            items: [
              { text: "Géographie", link: "/fr/geography/" },
              { text: "Société", link: "/fr/society/" },
              { text: "Chronologie", link: "/fr/chronology/" },
              { text: "Multivers", link: "/fr/multiverse/" },
              { text: "Dieties", link: "/fr/dieties/" },
            ],
          },
          {
            text: "Almanach",
            items: [
              { text: "Idées et intrigues", link: "/fr/almanac/adventures.md" },
              { text: "Créatures", link: "/fr/almanac/creatures.md" },
              { text: "Items", link: "/fr/almanac/items.md" },
              { text: "PNJ", link: "/fr/almanac/characters.md" },
              { text: "Les Figures", link: "/fr/almanac/figures.md" },
              { text: "Tables", link: "/fr/almanac/tables.md" },
            ],
          },
        ],
      },
      // "/es/": {
      //   repoLabel: "Contribuir",
      //   selectLanguageName: "🇪🇸 Español",
      //   selectLanguageText: "Idioma",
      //   lastUpdated: "Última actualización",
      //   editLinkText: "Editar esta página en GitHub",
      //   navbar: [
      //     { text: "Inicio", link: "/es/" },
      //     { text: "Geografía", link: "/es/geography/" },
      //     { text: "Sociedad", link: "/es/society/" },
      //     { text: "Cronología", link: "/es/chronology/" },
      //     { text: "Multiverso", link: "/es/multiverse/" },
      //     { text: "Dioses", link: "/es/dieties/" },
      //     {
      //       text: "Almanaque",
      //       items: [
      //         { text: "Ideas y Tramas", link: "/es/almanac/adventures/" },
      //         { text: "Criaturas", link: "/es/almanac/creatures/" },
      //         { text: "Objetos", link: "/es/almanac/items/" },
      //         { text: "PNJs", link: "/es/almanac/characters/" },
      //         { text: "Las Figuras", link: "/es/almanac/figures/" },
      //       ],
      //     },
      //   ],
      // },
      // "/de/": {
      //   repoLabel: "Beitragen",
      //   selectLanguageName: "🇩🇪 Deutsch",
      //   selectLanguageText: "Sprache",
      //   lastUpdated: "Zuletzt aktualisiert",
      //   editLinkText: "Bearbeiten Sie diese Seite auf GitHub",
      //   navbar: [
      //     { text: "Startseite", link: "/de/" },
      //     { text: "Geographie", link: "/de/geography/" },
      //     { text: "Gesellschaft", link: "/de/society/" },
      //     { text: "Chronologie", link: "/de/chronology/" },
      //     { text: "Multiversum", link: "/de/multiverse/" },
      //     { text: "Gottheiten", link: "/de/dieties/" },
      //     {
      //       text: "Almanach",
      //       items: [
      //         {
      //           text: "Ideen und Handlungsstränge",
      //           link: "/de/almanac/adventures/",
      //         },
      //         { text: "Kreaturen", link: "/de/almanac/creatures/" },
      //         { text: "Gegenstände", link: "/de/almanac/items/" },
      //         { text: "NPCs", link: "/de/almanac/characters/" },
      //         { text: "Die Figuren", link: "/de/almanac/figures/" },
      //       ],
      //     },
      //   ],
      // },
    },
  }),

  plugins: [
    pwaPlugin({
      update: "available",
      locales: {
        "/": { hint: "Nuovi contenuti disponibili", update: "Nuovi contenuti disponibili: aggiorna" },
        "/en/": { hint: "New content is available", update: "New content available: refresh" },
        "/fr/": { hint: "Nouveau contenu disponible", update: "Nouveau contenu disponible : actualiser" },
      },
    }),
    searchPlugin({
      locales: {
        "/": { placeholder: "Cerca" },
        "/en/": { placeholder: "Search" },
        "/fr/": { placeholder: "Rechercher" },
      },
    }),
  ],
});
