/* The view as a picture (atlas.js, "Download image"; loaded when asked for). The map is WebGL and its names,
   pins and signs are HTML over it: both are drawn on one canvas, the HTML by hand from its computed styles
   (a page drawn through an SVG foreignObject taints the canvas in some browsers). Without the controls and
   the part under the panel; the scale and the credit of the license in the corners. */

const images = new Map(); // url → Promise of its image
const load = url => {
  if (!images.has(url)) images.set(url, new Promise(done => { const i = new Image(); i.onload = () => done(i); i.onerror = () => done(null); i.src = url; }));
  return images.get(url);
};
const svgUrl = (svg, w, h) => {
  const copy = svg.cloneNode(true);
  copy.setAttribute("width", w);
  copy.setAttribute("height", h);
  return `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
};
const px = v => parseFloat(v) || 0;
const clear = c => !c || c === "transparent" || /,\s*0\)$|\/\s*0\)$/.test(c);
// "rgb(…) 0px 1px 2px [spread], …" (text-shadow, box-shadow) and "drop-shadow(rgb(…) 0px 1px 2px)" (filter)
const shadows = css => [...(css ?? "").matchAll(/((?:rgb|color|oklch|hsl)a?\([^)]*\))((?:\s+-?[\d.]+px)+)/g)]
  .map(([, color, n]) => { const [x = 0, y = 0, blur = 0, spread = 0] = n.trim().split(/\s+/).map(px); return { color, x, y, blur, spread }; });

/**
 * @param map the MapLibre map, at rest; @param markers its HTML markers
 * @param crop { left, bottom } CSS px covered by the panel, left out
 * @param scale { width (CSS px), text }; @param credit the line at the bottom right
 * @returns Promise<HTMLCanvasElement>
 */
export async function mapPicture(map, { crop = {}, scale, credit }) {
  const root = map.getContainer(), box = root.getBoundingClientRect(), gl = map.getCanvas();
  const left = crop.left ?? 0, W = root.clientWidth - left, H = root.clientHeight - (crop.bottom ?? 0);
  const k = gl.width / root.clientWidth;
  const out = document.createElement("canvas");
  out.width = Math.round(W * k);
  out.height = Math.round(H * k);
  const g = out.getContext("2d");
  const shadow = s => { g.shadowColor = s.color; g.shadowOffsetX = s.x * k; g.shadowOffsetY = s.y * k; g.shadowBlur = s.blur * k; };
  const noShadow = () => { g.shadowColor = "transparent"; g.shadowOffsetX = g.shadowOffsetY = g.shadowBlur = 0; };

  // the names and signs in view, under the others first; what they need is read and loaded before drawing
  const marks = [...root.querySelectorAll(".maplibregl-marker")]
    .filter(el => el.checkVisibility({ visibilityProperty: true }) && px(getComputedStyle(el).opacity) > 0.02)
    .filter(el => { const r = el.getBoundingClientRect(); return r.right > box.left + left && r.left < box.right && r.bottom > box.top && r.top < box.top + H; })
    .map(el => ({ el, z: px(getComputedStyle(el).zIndex) })).sort((a, b) => a.z - b.z);
  const steps = [];
  for (const { el } of marks) await collect(el, 1);

  g.fillStyle = getComputedStyle(root).backgroundColor;
  g.fillRect(0, 0, out.width, out.height);
  map.redraw(); // drawn now, so the picture is not blank
  g.drawImage(gl, Math.round(left * k), 0, out.width, out.height, 0, 0, out.width, out.height);
  g.scale(k, k);
  g.translate(-left, 0);
  for (const draw of steps) { g.save(); draw(); g.restore(); }
  g.translate(left, 0);
  corners();
  return out;

  async function collect(el, above) {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return;
    const alpha = above * Number(s.opacity), r = el.getBoundingClientRect();
    const cx = r.left - box.left + r.width / 2, cy = r.top - box.top + r.height / 2;
    if (el instanceof SVGSVGElement) {
      const img = await load(svgUrl(el, r.width, r.height));
      if (img) steps.push(() => { g.globalAlpha = alpha; const f = shadows(getComputedStyle(el.parentElement).filter)[0]; if (f) shadow(f); g.drawImage(img, cx - r.width / 2, cy - r.height / 2, r.width, r.height); });
      return;
    }
    const w = el.offsetWidth, h = el.offsetHeight;
    block(s, cx - w / 2, cy - h / 2, w, h, alpha);
    const url = s.backgroundImage.match(/^url\("(.*)"\)$/)?.[1];
    if (url) {
      const img = await load(url), turn = px(s.rotate) * Math.PI / 180;
      if (img) steps.push(() => {
        g.globalAlpha = alpha;
        if (s.filter.includes("grayscale") && "filter" in g) g.filter = "grayscale(1)";
        else for (const f of shadows(s.filter).slice(0, 1)) shadow(f);
        g.translate(cx, cy);
        g.rotate(turn);
        const f = Math.min(w / (img.naturalWidth || w), h / (img.naturalHeight || h)), iw = (img.naturalWidth || w) * f, ih = (img.naturalHeight || h) * f;
        g.drawImage(img, -iw / 2, -ih / 2, iw, ih);
      });
    }
    // a summit: a triangle made of borders
    if (el.classList.contains("lbl-tri")) steps.push(() => {
      g.globalAlpha = alpha;
      g.fillStyle = s.borderBottomColor;
      g.beginPath(); g.moveTo(cx, cy - h / 2); g.lineTo(cx + w / 2, cy + h / 2); g.lineTo(cx - w / 2, cy + h / 2); g.fill();
    });
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE && n.data.trim()) text(n, s, alpha);
      else if (n.nodeType === Node.ELEMENT_NODE) await collect(n, alpha);
    }
    // the sign of an adventure hook, after the name
    const a = getComputedStyle(el, "::after");
    if (a.content !== "none" && a.content !== "normal" && !clear(a.backgroundColor)) {
      const d = px(a.width), b = px(a.borderTopWidth), full = a.boxSizing === "border-box" ? d / 2 : d / 2 + b;
      steps.push(() => {
        g.globalAlpha = alpha;
        const x = r.right - box.left - full;
        g.fillStyle = a.borderTopColor; g.beginPath(); g.arc(x, cy, full, 0, 7); g.fill();
        g.fillStyle = a.backgroundColor; g.beginPath(); g.arc(x, cy, full - b, 0, 7); g.fill();
      });
    }
  }
  // a patch of paper or a numbered disc: its background, over its ring (a box-shadow with a spread)
  function block(s, x, y, w, h, alpha) {
    if (clear(s.backgroundColor) || !w) return;
    const radius = s.borderTopLeftRadius.endsWith("%") ? Math.min(w, h) * px(s.borderTopLeftRadius) / 100 : Math.min(px(s.borderTopLeftRadius), w / 2, h / 2);
    const fill = (color, o) => { g.fillStyle = color; g.beginPath(); g.roundRect(x - o, y - o, w + 2 * o, h + 2 * o, radius + (radius ? o : 0)); g.fill(); };
    steps.push(() => {
      g.globalAlpha = alpha;
      for (const r of shadows(s.boxShadow)) if (r.spread) fill(r.color, r.spread);
      fill(s.backgroundColor, 0);
    });
  }
  function text(node, s, alpha) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getClientRects()[0];
    if (!r?.width) return;
    let t = node.data.replace(/\s+/g, " ");
    if (s.textTransform === "uppercase") t = t.toLocaleUpperCase(document.documentElement.lang);
    const space = px(s.letterSpacing), x = r.left - box.left;
    steps.push(() => {
      g.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      g.textBaseline = "alphabetic";
      const spaced = "letterSpacing" in g;
      if (spaced) g.letterSpacing = `${space}px`;
      const m = g.measureText(t), up = m.fontBoundingBoxAscent, y = r.top - box.top + (r.height - up - m.fontBoundingBoxDescent) / 2 + up;
      const write = at => {
        if (spaced || !space) return g.fillText(t, at, y);
        for (const c of t) { g.fillText(c, at, y); at += g.measureText(c).width + space; }
      };
      g.globalAlpha = alpha;
      // the halo alone (the letters that cast it are off the picture), then the letters
      const FAR = 10000;
      g.fillStyle = "#000";
      for (const h of shadows(s.textShadow).reverse()) { shadow({ ...h, x: h.x + FAR }); write(x - FAR); }
      noShadow();
      g.fillStyle = s.color;
      write(x);
    });
  }
  function corners() {
    const ui = getComputedStyle(root).getPropertyValue("--ui") || "system-ui, sans-serif";
    g.textBaseline = "middle";
    if (scale) {
      const x = 10, y = H - 28, h = 18;
      g.fillStyle = "rgb(255 255 255 / 75%)";
      g.fillRect(x, y, scale.width, h);
      g.strokeStyle = "#222"; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x + 1, y); g.lineTo(x + 1, y + h - 1); g.lineTo(x + scale.width - 1, y + h - 1); g.lineTo(x + scale.width - 1, y); g.stroke();
      g.font = `600 11px ${ui}`; g.fillStyle = "#222"; g.textAlign = "right";
      g.fillText(scale.text, x + scale.width - 6, y + h / 2 - 0.5);
    }
    g.font = `11px ${ui}`; g.textAlign = "right";
    const w = g.measureText(credit).width + 12;
    g.fillStyle = "rgb(255 255 255 / 75%)"; g.fillRect(W - w, H - 18, w, 18);
    g.fillStyle = "#333"; g.fillText(credit, W - 6, H - 8.5);
  }
}
