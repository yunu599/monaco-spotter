// Monaco Spotter. This copy reads a public snapshot plus this browser’s additions.
import { localRequest } from "/v2/local.js";
import { townLayer } from "/v2/model.js";
import { SMALL } from "/v2/icons.js";
import { lap } from "/v2/lap.js";
import { coords, findPlace, forms, inMonaco } from "/v2/forms.js";
// The 2D path must also work if the GL module itself cannot load.
export const canGL = !sessionStorage.getItem("map2d") && !/[?&]nogl/.test(location.search) && !!document.createElement("canvas").getContext("webgl2");
const maplibregl = canGL ? await import("/v2/maplibre-gl.js") : await import("/v2/flat.js");
if (canGL) maplibregl.setWorkerUrl("/maplibre-gl-worker.js");

const oldLink = new URLSearchParams(location.search).get("pin"); // version 1 shared spots as /?pin=83
if (/^\d+$/.test(oldLink)) history.replaceState(null, "", `${location.pathname}#spot/${oldLink}`);

const $ = (s) => document.querySelector(s);
const wide = matchMedia("(min-width: 700px)");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const TIPI = { auto: "Cars", scale: "Stairs", sentiero: "Path", punto: "Point of interest" };

// Everything users typed goes through esc(): html`` escapes every value unless it is already html
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
class Html extends String {}
const put = (v) => (v instanceof Html ? v : Array.isArray(v) ? v.map(put).join("") : v === false || v == null ? "" : esc(v));
const html = (s, ...v) => new Html(s.reduce((o, x, i) => o + put(v[i - 1]) + x));

const S = { spots: [], saved: [], contest: null, user: undefined, admin: false, reports: [], users: [], link: null, proposals: [], back: "", places: null, q: "", show: "", when: "", on: null, routes: null, me: null };
const spot = (id) => S.spots.find((a) => a.id === id);
const get = (u) => u.startsWith('/api/') ? localRequest(u) : fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(u))));
let toastT;
const toast = (t) => { $("#toast").textContent = t; clearTimeout(toastT); toastT = setTimeout(() => ($("#toast").textContent = ""), 4500); };

// ---------- Dates and derived data ----------
const day = (back = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Monaco" }).format(Date.now() - back * 864e5);
const nice = (d) => new Date(d + "T12:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const days = (d) => Math.round((Date.parse(day()) - Date.parse(d)) / 864e5);
const ago = (d) => {
  const n = days(d);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : n < 60 ? `${n} days ago` : `on ${nice(d)}`;
};
const cars = (a) => a.media.filter((m) => !m.luogo);
const cover = (a) => a.media.find((m) => m.tipo === "image");
const thumb = (m, size = "w_480,h_320") => m.anteprima.replace("w_160,h_120", size);
const lastUpload = (a) => cars(a).reduce((x, m) => (m.creato_il > x ? m.creato_il : x), a.creato_il);
const crown = (n) => (S.contest?.corona === n ? `${n} 👑` : n);
const savedRow = (id) => S.saved.find((s) => s.id === id);
const isNew = (s) => { const a = spot(s.id); return !!a && cars(a).some((m) => m.creato_il > s.visto); };

function visible() {
  const from = { "": "", 1: day(), 7: day(6), 30: day(29) }[S.when];
  const q = S.q.trim().toLowerCase();
  return S.spots.filter((a) =>
    (!S.show || a.tipo === S.show || a.accesso === S.show) && lastUpload(a) >= from &&
    (!q || `${a.auto} ${a.macchine ?? ""}`.toLowerCase().includes(q)))
    // spots with car photos first, then the most recent sighting
    .sort((a, b) => !!cars(b).length - !!cars(a).length || b.ultimo_avvistamento.localeCompare(a.ultimo_avvistamento));
}
function today() {
  const d = day();
  return S.spots.flatMap((a) => {
    const f = cars(a).filter((m) => m.tipo === "image" && m.creato_il.startsWith(d)).sort((x, y) => y.creato_il.localeCompare(x.creato_il));
    const fresh = a.creato_il.startsWith(d);
    if (!fresh && !f.length) return [];
    return [{ a, at: f[0]?.creato_il ?? a.creato_il, what: fresh ? "New spot" : "New photos", by: f[0]?.autore ?? a.autore, img: f[0] }];
  }).sort((x, y) => y.at.localeCompare(x.at));
}

// ---------- Map: a scale model of the town ----------
const DAY = { land: "#dfecf2", sea: "#7fc0e0", park: "#bfdccb", road: "#ffffff", edge: "#ffffff", rail: "#9db7c7", red: "#ce1126", route: "#0c2844", name: "#35536e", halo: "#ffffff",
  sky: "#cfe6f2", block: "#f4f8fa", shade: "rgba(38,74,104,.20)" };
const NIGHT = { land: "#10233a", sea: "#081a30", park: "#14332f", road: "#2b4a68", edge: "#0b1a2b", rail: "#2a4058", red: "#f0283f", route: "#8fd0ff", name: "#b9d2e6", halo: "#0b1a2b",
  sky: "#0a1a30", block: "#2a4664", shade: "rgba(0,0,0,.35)" };
let C = DAY;
const cls = (...c) => ["match", ["get", "class"], c, true, false];
const notTunnel = ["!=", ["get", "brunnel"], "tunnel"];
const width = (a, b, c) => ["interpolate", ["exponential", 1.6], ["zoom"], 13, a, 16, b, 19, c];
const line = (id, filter, w, extra = {}) => ({ id, type: "line", source: "osm", "source-layer": "transportation", filter, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": C.road, "line-width": w, ...extra } });
const names = (id, filter, size, minzoom) => ({
  id, type: "symbol", source: "osm", "source-layer": "transportation_name", minzoom, filter,
  layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": size },
  paint: { "text-color": "#35536e", "text-halo-color": "#fff", "text-halo-width": 1.5 },
});
const EMPTY = { type: "FeatureCollection", features: [] };
let sat = false, routeLine = EMPTY;
// How much map this device can take: 0 everything, 1 no hills, trees or windows, 2 flat. "auto" starts at 0 and steps down if it stutters
const detail = () => localStorage.getItem("detail") ?? "auto";
let level = detail() === "auto" ? +(localStorage.getItem("autodetail") ?? 0) : +detail();
const style = () => ({
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    osm: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    sat: { type: "raster", tileSize: 256, maxzoom: 19, tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"], attribution: "Imagery © Esri" },
    hills: { type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 14, tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], attribution: "Terrain: Mapzen, IGN" },
    circuit: { type: "geojson", data: "/v2/circuit.json" },
    route: { type: "geojson", data: routeLine },
  },
  ...(level === 0 && { terrain: { source: "hills", exaggeration: 1 } }),
  sky: { "sky-color": C.sky, "horizon-color": C.sky, "fog-color": C.sky, "fog-ground-blend": 0.7, "horizon-fog-blend": 0.6, "sky-horizon-blend": 0.6 },
  layers: [
    { id: "land", type: "background", paint: { "background-color": C.land } },
    { id: "green", type: "fill", source: "osm", "source-layer": "landcover", filter: cls("wood", "grass"), paint: { "fill-color": C.park } },
    { id: "sea", type: "fill", source: "osm", "source-layer": "water", paint: { "fill-color": C.sea } },
    line("piers", cls("pier"), width(1, 4, 18)),
    line("tunnels", ["all", ["==", ["get", "brunnel"], "tunnel"], cls("motorway", "trunk", "primary", "secondary", "tertiary")], width(0.6, 2, 6), { "line-dasharray": [2, 3], "line-opacity": 0.8 }),
    line("rail", ["all", notTunnel, cls("rail")], width(0.6, 1.6, 4), { "line-color": C.rail }),
    line("paths", cls("path"), width(0.3, 1.2, 5), { "line-dasharray": [1, 2] }),
    line("small", ["all", notTunnel, cls("minor", "service", "track", "tertiary")], width(0.8, 6, 30)),
    line("big", ["all", notTunnel, cls("motorway", "trunk", "primary", "secondary")], width(2, 10, 44)),
    ...(sat || level === 2 ? [] : [{ id: "shade", type: "fill", source: "osm", "source-layer": "building", minzoom: 13, paint: { "fill-color": C.shade, "fill-antialias": false, "fill-translate-anchor": "map", "fill-translate": ["interpolate", ["exponential", 2], ["zoom"], 14, ["literal", [0.6, -0.7]], 19, ["literal", [19, -22]]] } }]),
    { id: "sat", type: "raster", source: "sat", layout: { visibility: sat ? "visible" : "none" } },
    { id: "circuit-tunnel", type: "line", source: "circuit", filter: ["==", ["get", "kind"], "tunnel"], paint: { "line-color": C.red, "line-width": width(1.5, 3, 8), "line-dasharray": [2, 2] } },
    { id: "circuit-edge", type: "line", source: "circuit", filter: ["==", ["get", "kind"], "open"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": C.edge, "line-width": width(5, 12, 34) } },
    { id: "circuit", type: "line", source: "circuit", filter: ["==", ["get", "kind"], "open"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": C.red, "line-width": width(2.5, 6, 16) } },
    { id: "route-edge", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": C.edge, "line-width": 11 } },
    { id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": C.route, "line-width": 6 } },
    names("names", cls("minor", "service", "tertiary", "path"), 12, 16),
    names("names-big", cls("motorway", "trunk", "primary", "secondary"), 13, 14.5),
    ...(sat || level < 2 ? [] : [{ id: "blocks", type: "fill", source: "osm", "source-layer": "building", minzoom: 13, paint: { "fill-color": C.block, "fill-outline-color": C.rail } }]),
  ],
});
const system = matchMedia("(prefers-color-scheme: dark)");
const theme = () => localStorage.getItem("theme") ?? "auto";
function paint() {
  const dark = theme() === "night" || (theme() === "auto" && system.matches);
  C = dark ? NIGHT : DAY;
  document.documentElement.dataset.theme = dark ? "night" : "day";
  $('meta[name="theme-color"]').content = C.sea;
}
paint();
const HOME = { center: [7.4245, 43.7375], zoom: wide.matches ? 14.6 : 14.1, bearing: 38, pitch: 52 };
const intro = !calm && !location.hash; // one opening move: the flat map tilts into the model
const map = new maplibregl.Map({
  container: "map", style: canGL ? style() : null, ...HOME, pitch: intro ? 0 : HOME.pitch, zoom: intro ? 13.6 : HOME.zoom, minZoom: 12.5, maxZoom: 19.5, maxPitch: 65,
  maxBounds: [[7.36, 43.69], [7.49, 43.785]], attributionControl: { compact: true },
});
// A WebGL context alone doesn't guarantee the worker can draw streets. Only
// count visible time: iOS suspends animation frames in background tabs.
export const mapReady = !canGL ? map.ready : new Promise((resolve, reject) => {
  let timer;
  function start() {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(() => {
      cleanup();
      reject(new Error('3D map did not render street tiles'));
    }, 12000);
  }
  function cleanup() {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', start);
    map.off('render', check);
  }
  function check() {
    if (!map.getSource('osm')) return;
    if (!map.queryRenderedFeatures({ layers: [sat ? 'sat' : 'big', 'small', 'sea'] }).length) return;
    cleanup();
    resolve();
  }
  document.addEventListener('visibilitychange', start);
  start();
  map.on('render', check);
});
const restyle = () => (canGL ? map.setStyle(style(), { diff: false }) : map.setTiles(sat ? "sat" : "map"));
let town = null, tilt = true;
const look = () => ({ night: C === NIGHT, light: level === 1, zoom: map.getZoom() });
function addTown() { if (town && canGL && !sat && level < 2 && !map.getLayer("town") && map.getSource("osm")) map.addLayer(townLayer(town, look)); }
map.on("style.load", addTown);
map.on("webglcontextrestored", () => restyle());
function setLevel(l) {
  level = l;
  if (canGL) {
    map.setPixelRatio(l === 0 ? Math.min(devicePixelRatio, 2.5) : Math.min(devicePixelRatio, l === 1 ? 1.5 : 1));
    if (l === 2) map.easeTo({ pitch: 0, bearing: 0, duration: 0 });
    map.setMaxPitch(l === 2 ? 0 : 65);
  }
}
setLevel(level);
// Stutter watch: while the map moves, time the frames; if half of them are slower than 50 ms, use a lighter map from now on
let last = 0, slow = [], spent = 0, ready = false;
map.on("moveend", () => { last = 0; });
map.on("render", () => {
  if (!ready || detail() !== "auto" || level === 2 || document.hidden || !map.isMoving()) { last = 0; return; }
  const now = performance.now();
  if (last && now - last < 1500) { slow.push(now - last); spent += now - last; }
  last = now;
  if (slow.length < 60 && (spent < 4000 || slow.length < 4)) return;
  const mid = slow.sort((a, b) => a - b)[slow.length >> 1]; slow = []; spent = 0;
  if (mid <= 50) return;
  localStorage.setItem("autodetail", level + 1);
  setLevel(level + 1); restyle();
  toast(level === 1 ? "Switched to a lighter map, so it runs smoothly." : "Switched to the flat map, so it runs smoothly.");
});
if (canGL) setTimeout(() => (ready = true), 6000); // loading is always bumpy: don't judge it
system.addEventListener("change", () => { paint(); restyle(); });
window.map = map; // handy from the console
if (canGL) get("/v2/town.json").then((t) => { town = t; if (map.isStyleLoaded()) addTown(); else map.once("idle", addTown); }).catch(() => {});
map.once("load", () => { $(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"); if (intro && S.on == null && level < 2) map.easeTo({ ...HOME, duration: 1800 }); });
map.on("click", () => { dropAt(null); if (S.on != null) { select(null); if (location.hash.startsWith("#spot")) go(""); } });
// Search on top, buttons on the right, "Add a spot" below: keep targets in the free part
const pad = () => ({ top: wide.matches ? 60 : 110, bottom: !wide.matches && location.hash.startsWith("#spot") ? innerHeight * 0.52 : 100, left: wide.matches && !$("#sheet").hidden ? 450 : 40, right: 70 });

let touring = null; // while the lap runs: the function that stops it
const pins = new Map();
function drawPins() {
  const keep = new Set(visible().map((a) => a.id));
  for (const [id, m] of pins) if (!spot(id)) { m.remove(); pins.delete(id); }
  for (const a of S.spots) {
    let m = pins.get(a.id);
    if (!m) {
      const el = document.createElement("button");
      el.addEventListener("click", (e) => { e.stopPropagation(); go(`spot/${a.id}`); });
      m = new maplibregl.Marker({ element: el }).setLngLat([a.lng, a.lat]).addTo(map);
      pins.set(a.id, m);
    }
    const el = m.getElement(), n = cars(a).length;
    for (const c of ["num", "dot", "punto", "on"]) el.classList.remove(c);
    el.classList.add("pin", n ? "num" : "dot");
    if (a.tipo === "punto") el.classList.add("punto");
    if (S.on === a.id) el.classList.add("on");
    el.innerHTML = html`<i>${n || (a.tipo === "punto" ? ICON.star : "")}</i><b>${a.auto}</b>`;
    el.setAttribute("aria-label", n ? `${a.auto}, ${n} car photos` : a.auto);
    el.style.display = keep.has(a.id) || S.on === a.id ? "" : "none";
  }
  named = 0;
  spread();
}

function spread() {
  const p = [];
  for (const [id, m] of pins) { const el = m.getElement(); if (el.style.display === "none" || (touring && !el.classList.contains("near"))) continue; const q = map.project(m.getLngLat()); p.push({ m, x: q.x, y: q.y, x0: q.x, y0: q.y, r: S.on === id ? 24 : el.classList.contains("num") ? 17.5 : 14.5, id, el }); }
  for (let k = 0; k < 24; k++) for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
    const a = p[i], b = p[j]; let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); const min = a.r + b.r;
    if (d >= min) continue;
    if (d < 0.5) { dx = 1; dy = i % 2 ? 1 : -1; d = 1.4; }
    const push = (min - d) / 2 / d, wa = (2 * b.r) / min, wb = (2 * a.r) / min; // the small one moves more
    a.x -= dx * push * wa; a.y -= dy * push * wa; b.x += dx * push * wb; b.y += dy * push * wb;
  }
  for (const a of p) {
    const o = [Math.round(a.x - a.x0), Math.round(a.y - a.y0)], was = a.m.getOffset();
    if (o[0] !== was.x || o[1] !== was.y) a.m.setOffset(o);
  }
  if (performance.now() - named > 160) label(p);
}
// Names are always on. Where two would cover each other, the spot with more photos keeps its name and the other gets it back as you zoom in
let named = 0;
const SIDES = ["up", "down", "right", "left"];
function label(p) {
  named = performance.now();
  const W = $("#map").clientWidth, H = innerHeight, side = $("#map").offsetLeft, taken = p.map((a) => [a.x - a.r + 2, a.y - a.r + 2, a.x + a.r - 2, a.y + a.r - 2, a.id]);
  for (const e of [$("#tools"), $("#btn-add"), $("#lap"), $(".brand"), wide.matches && !$("#sheet").hidden && $("#sheet")]) if (e) { const r = e.getBoundingClientRect(); taken.push([r.left - side - 4, r.top, r.right - side + 4, r.bottom, -1]); } // no name under a button
  const weight = (a) => (a.id === S.on ? 1e6 : a.el.classList.contains("num") ? 100 + +a.el.firstChild.textContent : a.el.classList.contains("punto") ? 1 : 2);
  for (const a of p.slice().sort((x, y) => weight(y) - weight(x))) {
    const b = a.el.lastChild, was = b.dataset.side;
    if (a.x < -60 || a.y < -60 || a.x > W + 60 || a.y > H + 60) continue;
    const [w, h] = (b.size ??= [b.offsetWidth, b.offsetHeight]), g = a.r + 1;
    const at = { up: [a.x - w / 2, a.y - g - h], down: [a.x - w / 2, a.y + g], right: [a.x + g, a.y - h / 2], left: [a.x - g - w, a.y - h / 2] };
    const free = (s) => { const [x, y] = at[s]; return x > 0 && x + w < W && !taken.some((t) => t[4] !== a.id && x < t[2] && x + w > t[0] && y < t[3] && y + h > t[1]); };
    const pos = a.id === S.on ? "up" : [was, ...SIDES].find((s) => s && free(s)) ?? "";
    if (pos !== was) b.dataset.side = pos;
    if (pos) taken.push([at[pos][0], at[pos][1], at[pos][0] + w, at[pos][1] + h, -1]);
  }
}
map.on("move", spread);
map.on("moveend", () => { named = 0; spread(); });
document.fonts?.ready.then(() => { for (const m of pins.values()) m.getElement().lastChild.size = null; named = 0; spread(); });

// ---------- List of spots, open only while searching ----------
const card = (a, extra) => {
  const c = cover(a);
  return html`${c ? html`<img src="${thumb(c)}" alt="" loading="lazy">` : html`<span class="ph"></span>`}
    <span><strong>${a.auto}</strong>${extra ?? html`<small>Last seen ${ago(a.ultimo_avvistamento)}</small>
    <small class="cars">${a.macchine || (a.accesso === "privato" ? "Private" : a.accesso === "pubblico" ? "Public" : TIPI[a.tipo])}</small>`}</span>`;
};
function drawList() {
  const l = visible(), q = S.q.trim();
  const other = q.length > 2 && html`<button class="card find" data-find><span class="ph">${ICON.pin}</span><span><strong>${coords(q) ? "Go to this point" : `Find the place “${q.length > 30 ? q.slice(0, 30) + "…" : q}”`}</strong><small>Search streets and buildings</small></span></button>`;
  $("#list").innerHTML = S.places ? put(S.places.map((p, i) => html`<button class="card find" data-place="${i}"><span class="ph">${ICON.pin}</span><span><strong>${p.name}</strong><small>${p.where}</small></span></button>`))
    : l.length ? put([l.map((a) => html`<button class="card${S.on === a.id ? " on" : ""}" data-id="${a.id}">${card(a)}</button>`), other])
    : put([(!other || !S.spots.length) && html`<p class="none">${S.spots.length ? "No spots match. Try another name or clear the filter." : "Loading spots…"}</p>`, other]);
}
function select(id, fromMap = false, fly = true) {
  if (id !== S.on) clearRoute();
  S.on = id;
  for (const [k, m] of pins) m.getElement().classList.toggle("on", k === id);
  for (const c of $("#list").querySelectorAll("[data-id]")) c.classList.toggle("on", +c.dataset.id === id);
  named = 0;
  spread();
  if (id == null) return;
  dropAt(null);
  if (fromMap && wide.matches) $("#list").querySelector(`[data-id="${id}"]`)?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
  const a = spot(id);
  if (fly && a) map.easeTo({ center: [a.lng, a.lat], zoom: Math.max(map.getZoom(), 16), padding: pad(), duration: calm ? 0 : 700 });
}
const searching = (on) => document.body.classList.toggle("searching", on && !!S.q.trim());
function setQ(q) { S.q = q; S.places = null; if ($("#q").value !== q) $("#q").value = q; $("#btn-clear").hidden = !q; searching(true); drawList(); drawPins(); $("#list").scrollTo(0, 0); }
$("#q").addEventListener("input", (e) => setQ(e.target.value));
$("#q").addEventListener("focus", () => searching(true));
$("#btn-clear").onclick = () => { setQ(""); $("#q").focus(); };
$("#map").addEventListener("pointerdown", (e) => { if (touring) { if (!e.target.closest(".pin")) go(""); return; } searching(false); $("#q").blur(); });
$("#q").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.target.blur(); if (S.q.trim().length > 2 && (coords(S.q) || !visible().length)) search(); } });
async function search() {
  try { S.places = await findPlace(S.q.trim()); drawList(); $("#list").scrollTo(0, 0); if (S.places.length === 1) showPlace(0); } catch (e) { toast(e.message); }
}
function showPlace(i) {
  const p = S.places[i];
  setQ(""); $("#q").blur(); // the word was for the place: show all the spots again
  select(null); dropAt([p.lng, p.lat]);
  map.easeTo({ center: [p.lng, p.lat], zoom: 17, padding: pad(), duration: calm ? 0 : 900 });
}
let dropped;
function dropAt(c) { // a plain marker for a searched place or for the spot being added
  if (!c) return dropped?.remove();
  if (!dropped) { const el = document.createElement("div"); el.className = "drop"; dropped = new maplibregl.Marker({ element: el }); }
  dropped.setLngLat(c).addTo(map);
}

// ---------- Adding: the map moves under a fixed cross ----------
let placing = false;
function setPlacing(on) {
  if (on === placing) return;
  placing = on;
  document.body.classList.toggle("placing", on);
  $("#place").hidden = !on;
  if (on) {
    select(null); dropAt(null);
    map.easeTo({ center: map.getCenter(), zoom: Math.max(map.getZoom(), 16.5), pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: calm ? 0 : 600 });
  } else if (canGL && level < 2 && tilt) map.easeTo({ pitch: HOME.pitch, duration: calm ? 0 : 600 });
}
$("#btn-here").onclick = () => {
  const c = map.unproject([$("#map").clientWidth / 2, $("#map").clientHeight / 2]);
  if (!inMonaco(c.lat, c.lng)) return toast("That point is outside Monaco. Move the map back a little.");
  dropAt([c.lng, c.lat]);
  go(`new/${c.lat.toFixed(6)},${c.lng.toFixed(6)}`);
};

// ---------- A lap of the circuit ----------
let car, circuit;
const near = (test) => { for (const m of pins.values()) { const c = m.getLngLat(); m.getElement().classList.toggle("near", test([c.lng, c.lat])); } }; // the spots the lap is passing by
async function setTour(on) {
  if (on === !!touring) return;
  document.body.classList.toggle("touring", on);
  $("#lap").hidden = !on;
  if (!on) {
    touring(); touring = null;
    if (!location.hash.startsWith("#spot")) map.easeTo({ ...HOME, ...((level === 2 || !tilt) && { pitch: 0, bearing: 0 }), padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: calm ? 0 : 1500 });
    return;
  }
  touring = () => {};
  select(null); dropAt(null);
  circuit ??= await get("/v2/circuit.json").catch(() => null);
  if (!touring) return;
  if (!circuit) { toast("Couldn’t load the circuit. Try again."); return go(""); }
  if (!car) { const el = document.createElement("div"); el.className = "drop"; car = new maplibregl.Marker({ element: el, opacityWhenCovered: "1" }); }
  touring = lap({ map, car, calm, line: circuit.features[0].geometry.coordinates, tunnel: circuit.features[2].geometry.coordinates, flat: level === 2, near,
    dot: (c) => { const el = document.createElement("i"); el.className = "dash"; return new maplibregl.Marker({ element: el, opacityWhenCovered: "1" }).setLngLat(c).addTo(map); }, say: (t) => { $("#lap strong").textContent = t; }, end: () => go("") });
}

// ---------- Pages. The address (#today, #spot/83…) decides the page, so the phone's back button works ----------
// trail = the pages behind this one. Going to one of them really goes back, so after closing a spot the phone's back button doesn't reopen it
const trail = [];
let at = history.state?.i ?? 0, swapping = false;
trail[at] = location.hash.slice(1); history.replaceState({ i: at }, "");
function go(h, swap = false) {
  if (h === location.hash.slice(1)) return;
  const i = at > 0 ? trail.lastIndexOf(h, at - 1) : -1;
  if (i >= 0) history.go(i - at);
  else if (swap || h === "") { swapping = true; location.replace(`#${h}`); }
  else location.hash = h;
}
addEventListener("hashchange", () => { // runs before render
  if (history.state?.i != null) at = history.state.i;
  else { if (!swapping) at++; trail.length = at; history.replaceState({ i: at }, ""); }
  swapping = false; trail[at] = location.hash.slice(1);
});
const signIn = html`<button class="btn go" data-go="signin">Sign in</button>`;
const radios = (name, legend, opts, now) => html`<fieldset><legend>${legend}</legend><div class="opts">${opts.map(([v, l]) => html`<label><input type="radio" name="${name}" value="${v}"${now === v && new Html(" checked")}><span>${l}</span></label>`)}</div></fieldset>`;
const svg = (d) => new Html(`<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`);
const ICON = {
  today: svg('<circle cx="12" cy="12" r="9"/><path d="M12 6.500V12l3.500 2.500"/>'),
  saved: svg('<path d="M6 3h12v18l-6-4.500L6 21z"/>'), contest: svg('<path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H3.500c0 3.500 1.500 5 4 5M17 6h3.500c0 3.500-1.500 5-4 5M12 15v5M8 20.500h8"/>'),
  account: svg('<circle cx="12" cy="8" r="4.500"/><path d="M3.500 21c.7-4.500 4-6.500 8.500-6.500s7.800 2 8.500 6.500"/>'), close: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
  route: svg('<path d="M21 3 10.500 13.500M21 3l-6.500 18-4-7.500L3 9.500z"/>'), photo: svg('<path d="M3 7.500h4L8.500 5h7L17 7.500h4V19H3z"/><circle cx="12" cy="13" r="3.500"/>'),
  pin: svg('<path d="M12 21.500c4.500-5 6.500-8.300 6.500-11.500a6.500 6.500 0 0 0-13 0c0 3.200 2 6.500 6.500 11.500z"/><circle cx="12" cy="10" r="2.300"/>'), play: svg('<path d="M8 5v14l11-7z"/>'),
  filter: svg('<path d="M4 7h16M7 12h10M10 17h4"/>'), sat: svg('<path d="m12 3 9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5"/>'), me: svg('<circle cx="12" cy="12" r="6.500"/><circle cx="12" cy="12" r="1.500"/><path d="M12 2v3.500M12 18.500V22M2 12h3.500M18.500 12H22"/>'),
  lap: svg('<path d="M5 22V3h14v11H5M5 8.500h14M9.700 3v11M14.300 3v11"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'), minus: svg('<path d="M5 12h14"/>'),
  star: svg('<path d="m12 2 3 6.600 7 .8-5.200 4.800 1.400 7L12 17.700 5.800 21.200l1.400-7L2 9.400l7-.8z"/>'),
  ...Object.fromEntries(Object.entries(SMALL).map(([k, d]) => [k, svg(d)])),
};
const head = (title, back = "") => html`<div class="title"><div><h2>${title}</h2></div><button class="close" data-go="${back}" aria-label="Close">${ICON.close}</button></div>`;
const PAGES = {
  today() {
    const l = today();
    return html`<div class="page">${head("Added today")}${l.length ? html`<ul class="rows">${l.map((t) => html`<li><button class="card" data-go="spot/${t.a.id}">
      ${card(t.a, html`<small>${t.what} at ${t.at.slice(11, 16)}</small><small>by ${crown(t.by)}</small>`)}</button></li>`)}</ul>`
      : html`<p class="lead">Nothing new yet. New spots and car photos show up here until midnight.</p>`}</div>`;
  },
  saved() {
    if (!S.user) return html`<div class="page">${head("Saved spots")}<p class="lead">Sign in to keep your favourite spots here and see when someone posts a new sighting.</p>${signIn}</div>`;
    const l = S.saved.filter((s) => spot(s.id)).map((s) => ({ s, a: spot(s.id), last: cars(spot(s.id))[0]?.visto_il ?? "" }))
      .sort((x, y) => y.last.localeCompare(x.last) || y.s.salvato.localeCompare(x.s.salvato));
    return html`<div class="page">${head("Saved spots")}${l.length ? html`<ul class="rows">${l.map(({ s, a, last }) => html`<li><button class="card" data-go="spot/${a.id}">
      ${card(a, html`<small>${last ? `Last seen ${ago(last)}` : "No sightings yet"}</small>${isNew(s) && html`<small class="new">New sighting</small>`}`)}</button>
      <button class="off" data-save="${a.id}" aria-label="Remove ${a.auto}">Remove</button></li>`)}</ul>`
      : html`<p class="lead">No saved spots yet. Open a spot and choose Save.</p>`}</div>`;
  },
  contest() {
    const g = S.contest ?? { classifica: [], hall: [] };
    const champ = g.corona && g.hall[0];
    return html`<div class="page">${head("Weekly contest")}
      <p class="lead">Spot supercars from Monday to Sunday. The most points wins the crown for a week and a place in the Hall of Fame.</p>
      ${champ && html`<div class="champ"><span>Last week’s winner</span><strong>${champ.nome} 👑</strong><span>${champ.punti} points</span></div>`}
      <section class="block"><h3>This week · snapshot</h3>${g.classifica.length ? html`<ol class="board">${g.classifica.map((c, i) => html`<li><span class="n">${i + 1}</span><span>${crown(c.nome)}</span><span>${c.punti} pts</span></li>`)}</ol>`
        : html`<p>No points yet. The first approved photo takes the lead.</p>`}</section>
      <section class="block"><h3>How photos score</h3><dl class="score"><div><dt>Supercar</dt><dd>1 pt</dd></div><div><dt>Rare or limited</dt><dd>3 pts</dd></div><div><dt>Hypercar</dt><dd>5 pts</dd></div></dl>
      <p class="muted">Photos only, seen this week, up to 10 per person. The same car in the same spot counts once a week. No photos from the internet, and plates must be unreadable.</p></section>
      <div class="links"><a href="https://monaco-spotter.vercel.app/#contest" target="_blank" rel="noopener noreferrer">${ICON.out}View live standings and enter</a></div>
      ${g.hall.length > 0 && html`<section class="block"><h3>Hall of Fame</h3><ol class="board">${g.hall.map((h) => html`<li><span class="n">👑</span><span>${h.nome}<br><small class="muted">Week of ${nice(h.settimana)}</small></span><span>${h.punti} pts</span></li>`)}</ol></section>`}</div>`;
  },
  account() {
    const u = S.user, mine = u ? S.spots.filter((a) => a.autore === u.name).length : 0, shots = u ? S.spots.flatMap(cars).filter((m) => m.autore === u.name).length : 0;
    const pts = u ? S.contest?.classifica.find((c) => c.nome === u.name)?.punti ?? 0 : 0;
    return html`<div class="page">${head(u ? crown(u.name) : "Your account")}
      ${u ? html`<dl class="score"><div><dt>Spots added</dt><dd>${mine}</dd></div><div><dt>Car photos</dt><dd>${shots}</dd></div><div><dt>Points this week</dt><dd>${pts}</dd></div></dl>`
        : html`<p class="lead">Sign in locally to save spots and add photos in this browser.</p>${signIn}`}
      ${u && html`<div class="menu"><button data-go="suggestions">${ICON.car}Suggestions${S.proposals.length > 0 && html`<em>${S.proposals.length}</em>`}</button>
        ${S.admin && html`<button data-go="admin">${ICON.shield}Admin${adminN() > 0 && html`<em>${adminN()}</em>`}</button>`}<button data-act="signout">${ICON.exit}Sign out</button><button class="bad" data-go="goodbye">${ICON.trash}Delete account</button></div>`}
      ${radios("theme", "Colours", [["auto", "Automatic"], ["day", "Day"], ["night", "Night"]], theme())}
      ${canGL && level < 2 && radios("tilt", "View", [["1", "3D"], ["", "From above"]], tilt ? "1" : "")}
      ${canGL && radios("detail", "Map detail", [["auto", "Automatic"], ["0", "Full 3D"], ["1", "Light 3D"], ["2", "Flat"]], detail())}
      <button type="button" class="btn quiet" data-map="renderer">${canGL ? "Use 2D map" : "Try 3D map"}</button>
      <div class="links"><a href="/regole/index.html" target="_blank" rel="noopener">${ICON.book}Rules and privacy</a></div></div>`;
  },
  filter() {
    return html`<div class="page">${head("Filter")}
      <ul class="legend"><li><span class="pin num"><i>5</i></span>Number of car photos</li><li><span class="pin dot"><i></i></span>No photos yet</li><li><span class="pin dot punto"><i>${ICON.star}</i></span>Point of interest</li></ul>
      ${radios("show", "Show", [["", "All spots"], ["pubblico", "Public"], ["privato", "Private"], ...Object.entries(TIPI)], S.show)}
      ${radios("when", "Uploaded", [["", "Any time"], ["1", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"]], S.when)}
      <button class="btn go" data-go="" id="apply">${showN()}</button></div>`;
  },
  spot(id) {
    const a = spot(+id);
    if (!a) return html`<div class="page"><h2>${S.spots.length ? "Spot not found" : "Loading…"}</h2>${S.spots.length > 0 && html`<p>It may have been deleted.</p><button class="btn" data-go="">Back to the map</button>`}</div>`;
    const place = a.media.filter((m) => m.luogo), seen = cars(a);
    const link = (l) => { try { const u = new URL(igLink(l)); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };
    const links = (a.link ?? "").split("\n").map(link).filter(Boolean);
    const fig = (m, cap) => html`<figure><button class="open" data-go="photo/${a.id}/${m.id}"><img src="${thumb(m, "w_960,h_640")}" alt="${m.tipo === "video" ? "Video, " : ""}${cap || `${a.auto}, the place`}" loading="lazy">${m.tipo === "video" && ICON.play}</button>
      <div class="over">${S.admin && m.luogo ? html`<button data-act="cover" data-n="${m.id}" aria-pressed="${String(m.copertina)}" aria-label="${m.copertina ? "Unlock cover" : "Lock as cover"}" title="${m.copertina ? "Cover locked: tap to unlock" : "Lock as cover"}">${m.copertina ? ICON.unlockcover : ICON.lockcover}</button>` : m.copertina && html`<span title="Cover">${ICON.lockcover}</span>`}
        ${S.user && m.id < 1000000 && html`<button data-go="report/${a.id}/${m.id}" aria-label="Report this ${m.tipo === "video" ? "video" : "photo"}" title="Report">${ICON.flag}</button>`}
        ${m.modificabile && html`<button data-act="unphoto" data-n="${m.id}" data-spot="${a.id}" aria-label="Delete this ${m.tipo === "video" ? "video" : "photo"}" title="Delete">${ICON.trash}</button>`}</div>${cap && html`<figcaption>${cap}</figcaption>`}</figure>`;
    const title = html`<div class="title"><div><h2>${a.auto}</h2><p class="facts"><span><i class="age ${days(a.ultimo_avvistamento) <= 14 ? "hot" : days(a.ultimo_avvistamento) <= 60 ? "warm" : ""}"></i>Last seen ${ago(a.ultimo_avvistamento)}</span>
          ${a.accesso && html`<span>${a.accesso === "privato" ? ICON.lock : ICON.unlock}${a.accesso === "privato" ? "Private" : "Public"}</span>`}${a.tipo !== "auto" && html`<span>${TIPI[a.tipo]}</span>`}</p></div>
          <button class="close" data-back aria-label="Close">${ICON.close}</button></div>`;
    const acts = html`<div class="acts"><button class="go" data-route="${a.id}">${ICON.route}<span>Directions</span></button>
          <button data-save="${a.id}" aria-pressed="${String(!!savedRow(a.id))}">${ICON.saved}<span>${savedRow(a.id) ? "Saved" : "Save"}</span></button>
          <button data-go="photos/${a.id}">${ICON.photo}<span>Add car photos</span></button></div>
        <div id="routes" class="block" hidden></div>`;
    const strip = (l, cap) => l.length > 0 && html`<div class="strip${l.length > 1 && " many"}">${l.map((m) => fig(m, cap?.(m)))}</div>`;
    const by = (m) => `${nice(m.visto_il)}, ${crown(m.autore)}`;
    const tips = a.come_arrivare && html`<div class="tips">${ICON.tip}<p>${a.come_arrivare}</p></div>`;
    const known = a.macchine && html`<ul class="known" aria-label="Cars seen here">${a.macchine.split(/,\s*/).filter(Boolean).map((c) => html`<li>${ICON.car}<span>${c}</span></li>`)}</ul>`;
    const none = !seen.length && html`<p class="muted">No car photos yet. Seen something here? Add the first one.</p>`;
    const videos = links.length > 0 && html`<div class="links">${links.map((u) => html`<a href="${u.href}" target="_blank" rel="noopener noreferrer nofollow">${ICON.play}${site(u)}<span class="end">${ICON.out}</span></a>`)}</div>`;
    const added = html`<p class="muted">Added on ${nice(a.visto_il)} by ${crown(a.autore)}</p>`;
    // Only what this person can really do; signed out, nothing
    const menu = S.user && html`<div class="menu">${a.modificabile ? html`<button data-go="edit/${a.id}">${ICON.edit}Edit spot</button><button data-go="place/${a.id}">${ICON.addphoto}Add photos of the place</button><button class="bad" data-act="unspot" data-n="${a.id}">${ICON.trash}Delete spot</button>`
      : html`<button data-go="suggest/${a.id}">${ICON.car}Suggest a car for this spot</button><button class="bad" data-go="report/${a.id}">${ICON.flag}Report this spot</button>`}</div>`;
    const grip = html`<div class="grip" data-grip><button aria-label="Show more or less"></button></div>`;
    return html`${grip}<article class="spot">${title}${strip(place)}${acts}${tips}
        <section class="block"><h3>${seen.length ? `Cars (${seen.length})` : "Cars"}</h3>${known}${strip(seen, by)}${none}</section>
        ${videos}${added}${menu}</article>`;
  },
};
// Instagram "/s/…" share links open the list of highlights: point to the story itself
function igLink(l) {
  const m = l.match(/instagram\.com\/s\/([^?]+)\?.*story_media_id=(\d+)/);
  try { const id = m && atob(decodeURIComponent(m[1])).match(/^highlight:(\d+)$/)?.[1]; if (id) return `https://www.instagram.com/stories/highlights/${id}/?story_media_id=${m[2]}`; } catch {}
  return l;
}
const adminN = () => S.reports.length + (S.contest?.coda?.length ?? 0);
const site = (u) => {
  const h = u.hostname.replace(/^(www|vm|m)\./, "");
  return { "tiktok.com": "Watch on TikTok", "instagram.com": "Open on Instagram", "youtube.com": "Watch on YouTube", "youtu.be": "Watch on YouTube" }[h] ?? h;
};
const showN = () => { const n = visible().length; return n === 1 ? "Show 1 spot" : `Show ${n} spots`; };

let shown = null;
function render() {
  const [page, arg, arg2] = location.hash.slice(1).split("/");
  const el = $("#sheet"), key = location.hash, open = Object.hasOwn(PAGES, page);
  drawNav();
  if (open) searching(false);
  setPlacing(page === "add" && !!S.user);
  setTour(page === "lap" && canGL);
  if (page === "add" && !S.user && S.user !== undefined) { shown = key; return go("signin", true); }
  if (key === shown && open && el.querySelector("form")) return; // never wipe what someone is typing
  if (/^#sign/.test(key) && !/^#(sign|forgot|reset)/.test(shown ?? "#sign")) S.back = shown.slice(1);
  if (key !== shown) S.routes = null;
  el.hidden = !open;
  if (open) {
    const top = key === shown ? el.scrollTop : 0;
    el.classList.toggle("drawer", page === "spot");
    if (key !== shown) el.classList.toggle("half", page === "spot" && !/^#(photo|edit|place|report|suggest)/.test(shown ?? ""));
    el.innerHTML = PAGES[page](arg, arg2);
    el.scrollTop = top;
    drawRoutes();
    if (key !== shown) { el.classList.remove("in"); void el.offsetWidth; el.classList.add("in"); if (shown !== null) el.focus({ preventScroll: true }); }
  }
  if (page === "spot" && spot(+arg) && key !== shown) { select(+arg, true); seenSaved(+arg); }
  shown = S.spots.length || page !== "spot" ? key : null; // a direct link to a spot is handled once the spots arrive
}
function drawNav() {
  const btn = (attr, icon, label, n = 0, on = false) => html`<button ${new Html(attr)} aria-label="${label}${n > 0 && `, ${n}`}" title="${label}"${on && new Html(' class="active"')}>${ICON[icon]}${n > 0 && html`<em>${n}</em>`}</button>`;
  const n = !!S.show + !!S.when;
  const bar = put([
    btn('data-map="sat"', "sat", sat ? "Show the drawn map" : "Satellite", 0, sat), btn('data-go="filter"', "filter", "Filter", n, n > 0),
    btn('data-go="contest"', "contest", "Weekly contest"), btn('data-go="today"', "today", "Added today", today().length), btn('data-go="saved"', "saved", "Saved spots", S.saved.filter(isNew).length),
    canGL ? btn('data-go="lap"', "lap", "Lap of the F1 circuit") : "", btn('data-map="me"', "me", "Where am I"), btn('data-map="in"', "plus", "Zoom in"), btn('data-map="out"', "minus", "Zoom out")]);
  if (bar !== drawNav.was) { $("#tools").innerHTML = drawNav.was = bar; }
  const todo = S.proposals.length + adminN();
  $("#btn-you").innerHTML = html`${S.user ? S.user.name.trim()[0]?.toUpperCase() ?? "?" : ICON.account}${todo > 0 && html`<em>${todo}</em>`}`;
}
const MAP = {
  renderer() {
    if (canGL) sessionStorage.setItem("map2d", "1");
    else sessionStorage.removeItem("map2d");
    history.replaceState(null, "", location.pathname);
    location.reload();
  },
  sat() { sat = !sat; restyle(); drawNav(); },
  in() { map.easeTo({ zoom: map.getZoom() + 1, duration: 300 }); },
  out() { map.easeTo({ zoom: map.getZoom() - 1, duration: 300 }); },
  async me() {
    const p = await locate().catch(() => null);
    if (!p) return toast("Couldn’t find your position. Allow location access and try again.");
    if (!map.getMaxBounds().contains(p)) return toast("You’re outside Monaco, so the map can’t show where you are.");
    showMe(p);
    map.easeTo({ center: p, zoom: 16.5, padding: pad() });
  },
};
const redraw = () => { drawList(); drawPins(); render(); };

// ---------- Saved ----------
const loadSaved = async () => { S.saved = S.user ? await get("/api/salvati") : []; };
async function toggleSave(id) {
  if (!S.user) return go("signin");
  const had = !!savedRow(id);
  try {
    await localRequest("/api/salvati", had ? "DELETE" : "POST", { id });
    await loadSaved();
    toast(had ? "Removed from saved spots" : "Saved");
  } catch { toast("Couldn’t save. Check your connection and try again."); }
  render();
}
async function seenSaved(id) {
  if (!savedRow(id)) return;
  try {
    await localRequest("/api/salvati", "POST", { id });
    await loadSaved(); drawNav();
  } catch { toast("Couldn’t update saved spots."); }
}

// ---------- Directions ----------
const MODES = [["foot", "On foot", "walking"], ["bike", "By bike", "bicycling"], ["car", "By car", "driving"]];
const locate = () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition((p) => ok([p.coords.longitude, p.coords.latitude]), no, { enableHighAccuracy: true, timeout: 15000 }));
async function route(id, btn) {
  const a = spot(id), here = location.hash;
  const word = btn.querySelector("span");
  btn.disabled = true; word.textContent = "Finding you…";
  try {
    const from = await locate().catch(() => { throw new Error("Couldn’t find your position. Allow location access and try again."); });
    showMe(from);
    const r = await Promise.all(MODES.map(([p]) => get(`https://routing.openstreetmap.de/routed-${p}/route/v1/driving/${from};${a.lng},${a.lat}?overview=full&geometries=geojson`).then((j) => j.routes[0]).catch(() => null)));
    if (!r.some(Boolean)) throw new Error("Couldn’t work out a route right now. Try again in a minute.");
    if (location.hash !== here) return;
    S.routes = { a, r, i: null };
    drawRoutes();
  } catch (e) { toast(e.message); }
  btn.disabled = false; word.textContent = "Directions";
}
function drawRoutes() {
  const box = $("#routes"), R = S.routes;
  if (!box || !R) return;
  box.hidden = false;
  box.innerHTML = html`<div class="modes">${MODES.map(([p, l], i) => R.r[i] && html`<button data-mode="${i}" aria-pressed="${String(R.i === i)}"><span>${ICON[p]}${l}</span><strong>${Math.max(1, Math.round(R.r[i].duration / 60))} min</strong><span class="muted">${(R.r[i].distance / 1000).toFixed(1)} km</span></button>`)}</div>
    <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${R.a.lat},${R.a.lng}&travelmode=${MODES[R.i ?? 0][2]}">${ICON.out}Start in Google Maps</a>`;
}
function pickMode(i) {
  const g = S.routes.r[i].geometry;
  S.routes.i = i;
  drawRoutes();
  routeLine = { type: "Feature", properties: {}, geometry: g };
  map.getSource("route")?.setData(routeLine);
  const b = g.coordinates.reduce((x, c) => x.extend(c), new maplibregl.LngLatBounds(g.coordinates[0], g.coordinates[0]));
  if (!wide.matches) go(""); // on a phone the page covers the map: go and look at the route
  if (canGL) map.jumpTo({ center: map.unproject([map.getContainer().clientWidth / 2, map.getContainer().clientHeight / 2]), padding: { top: 0, bottom: 0, left: 0, right: 0 } }); // the open spot left its own margins on the camera
  setTimeout(() => map.fitBounds(b, { padding: pad(), pitch: 30, bearing: map.getBearing(), duration: calm ? 0 : 900 }), 150); // after the page has closed
}
const clearRoute = () => { routeLine = EMPTY; map.getSource("route")?.setData(EMPTY); };
let meMarker;
function showMe(p) {
  S.me = p;
  if (!meMarker) { const el = document.createElement("div"); el.className = "me"; meMarker = new maplibregl.Marker({ element: el }); }
  meMarker.setLngLat(p).addTo(map);
}

// ---------- Phone: the spot opens over half the map; drag it up for the rest, down to close ----------
{
  const el = $("#sheet"); let y0 = null, x0 = 0, dy = 0, moved = false;
  const half = () => el.classList.contains("half");
  el.addEventListener("pointerdown", (e) => {
    moved = false; // a drag does not always end with a click: never swallow the next tap
    if (wide.matches || !el.classList.contains("drawer") || !e.isPrimary || (!half() && !e.target.closest("[data-grip]"))) return;
    y0 = e.clientY; x0 = e.clientX; dy = 0;
  });
  addEventListener("pointermove", (e) => {
    if (y0 == null || !e.isPrimary) return;
    dy = e.clientY - y0;
    if (!moved) { if (Math.abs(dy) < 8) return; if (Math.abs(e.clientX - x0) > Math.abs(dy)) { y0 = null; return; } moved = true; el.style.transition = "none"; }
    const h = el.offsetHeight, from = half() ? h * 0.5 : 0;
    el.style.transform = `translateY(${Math.max(0, from + dy)}px)`;
  });
  const end = (e) => {
    if (y0 == null) return;
    y0 = null; el.style.transition = el.style.transform = "";
    if (!moved || e.type === "pointercancel") return;
    if (half()) { if (dy < -40) el.classList.remove("half"); else if (dy > 70) go(""); } else if (dy > 60) { el.scrollTop = 0; el.classList.add("half"); }
  };
  addEventListener("pointerup", end); addEventListener("pointercancel", end);
  // a drag that ends on a button or photo is not a tap
  el.addEventListener("click", (e) => { if (moved) { moved = false; e.preventDefault(); e.stopPropagation(); } else if (e.target.closest("[data-grip]")) { el.scrollTop = 0; el.classList.toggle("half"); } }, true);
  el.addEventListener("focusin", (e) => { if (half() && e.target !== el && e.target.matches(":focus-visible")) el.classList.remove("half"); });
}

// ---------- Clicks ----------
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-go],[data-save],[data-route],[data-mode],[data-back],[data-act],[data-map],[data-find],[data-place],#list .card");
  if (!t) return;
  const d = t.dataset;
  if ("go" in d) go(d.go);
  else if (d.map) MAP[d.map]();
  else if (d.act) act(t);
  else if ("find" in d) search();
  else if (d.place) showPlace(+d.place);
  else if (d.save) toggleSave(+d.save);
  else if (d.route) route(+d.route, t);
  else if (d.mode) pickMode(+d.mode);
  else if ("back" in d) go("");
  else if (d.id) { searching(false); go(`spot/${d.id}`); }
});
$("#sheet").addEventListener("change", (e) => {
  if (e.target.name === "theme") { localStorage.setItem("theme", e.target.value); paint(); restyle(); return; }
  if (e.target.name === "tilt") { tilt = !!e.target.value; map.easeTo({ pitch: tilt ? HOME.pitch : 0, bearing: tilt ? HOME.bearing : 0, duration: 0 }); return; }
  if (e.target.name === "detail") { localStorage.setItem("detail", e.target.value); localStorage.removeItem("autodetail"); setLevel(e.target.value === "auto" ? 0 : +e.target.value); restyle(); if (level < 2) map.easeTo({ pitch: tilt ? HOME.pitch : 0, duration: 0 }); return; }
  if (!["show", "when"].includes(e.target.name)) return;
  S[e.target.name] = e.target.value;
  drawList(); drawPins(); drawNav();
  $("#apply").textContent = showN();
});
$("#btn-add").onclick = () => go("add");
addEventListener("keydown", (e) => { if (e.key === "Escape" && location.hash.length > 1) go(""); });
addEventListener("hashchange", render);

// ---------- Start ----------
const load = () => get("/api/avvistamenti").then((l) => { S.spots = l; redraw(); });
async function refreshUser() {
  S.user = (await get("/api/auth/get-session"))?.user ?? null;
  const [io, contest, proposals] = await Promise.all([S.user && get("/api/io").catch(() => null), get("/api/gara").catch(() => S.contest), S.user ? get("/api/proposte").catch(() => []) : [], loadSaved().catch(() => {})]);
  S.admin = !!io?.admin; S.contest = contest; S.proposals = proposals;
  [S.reports, S.users] = S.admin ? await Promise.all([get("/api/segnalazioni").catch(() => []), get("/api/utenti").catch(() => [])]) : [[], []];
  render();
}
const { PAGES: FORMS, act } = forms({ S, html, head, spot, day, nice, ICON, TIPI, radios, crown, toast, go, load, refreshUser, $ });
Object.assign(PAGES, FORMS);
redraw();
load().catch(() => { $("#list").innerHTML = html`<p class="none">Couldn’t load the spots. Check your connection and reload the page.</p>`; toast("Couldn’t load the spots. Check your connection and reload the page."); });
refreshUser().catch(() => { S.user ??= null; render(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) load().catch(() => {}); });
