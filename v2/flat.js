// For browsers without WebGL2: the few MapLibre calls app.js makes, answered by Leaflet with ready-made map pictures.
import * as L from "/v2/leaflet-src.esm.js";
const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "/v2/leaflet.css"; document.head.append(css);
document.documentElement.dataset.flat = "";
const ll = (c) => (Array.isArray(c) ? [c[1], c[0]] : [c.lat, c.lng]);
const Z = 1; // Leaflet counts zoom one step higher
const TILES = { map: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png", "© OpenStreetMap contributors"], sat: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", "Imagery © Esri"] };
export class LngLatBounds {
  constructor(a, b) { this.b = L.latLngBounds(ll(a), ll(b)); }
  extend(c) { this.b.extend(ll(c)); return this; }
  contains(c) { return this.b.contains(ll(c)); }
}
export class Marker {
  constructor({ element }) { this.el = element; this.o = { x: 0, y: 0 }; }
  getElement() { return this.el; }
  setLngLat(c) { this.c = ll(c); this.m?.setLatLng(this.c); return this; }
  getLngLat() { return { lat: this.c[0], lng: this.c[1] }; }
  addTo(map) { this.m ??= L.marker(this.c, { interactive: false, keyboard: false, icon: L.divIcon({ html: this.el, className: "flat-pin", iconSize: [0, 0] }) }); this.m.addTo(map.l); return this; }
  remove() { this.m?.remove(); return this; }
  setOffset([x, y]) { this.o = { x, y }; this.el.style.translate = `${x}px ${y}px`; return this; }
  getOffset() { return this.o; }
}
export class Map {
  constructor(o) {
    document.getElementById(o.container).setAttribute('aria-label', '2D map of Monaco');
    this.max = new LngLatBounds(...o.maxBounds);
    this.l = L.map(o.container, { zoomControl: false, center: ll(o.center), zoom: Math.round(o.zoom + Z), minZoom: 13, maxZoom: 19, maxBounds: this.max.b });
    this.routeLine = L.geoJSON(null, { style: { color: "#ce1126", weight: 6 } }).addTo(this.l);
    this.l.on("dragstart", () => { this.focus = null; });
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No map tiles loaded')), 15000);
      this.firstTile = () => { clearTimeout(timer); resolve(); };
    });
    this.setTiles("map");
  }
  setTiles(k) {
    this.t?.remove();
    this.t = L.tileLayer(TILES[k][0], { attribution: TILES[k][1], maxZoom: 19, className: k });
    this.t.once('tileload', this.firstTile);
    this.t.addTo(this.l);
  }
  on(e, f) { if (["move", "zoom", "click", "moveend"].includes(e)) this.l.on(e, f); return this; }
  once(e, f) { if (e === "load") setTimeout(f); return this; }
  project(c) { return this.l.latLngToContainerPoint(ll(c)); }
  unproject(p) { return this.l.containerPointToLatLng(p); }
  getCenter() { return this.focus ?? this.l.getCenter(); }
  getZoom() { return this.l.getZoom() - Z; }
  getBearing() { return 0; }
  getMaxBounds() { return this.max; }
  getSource() { return { setData: (g) => { this.routeLine.clearLayers(); this.routeLine.addData(g); } }; }
  easeTo({ center, zoom, padding: p }) {
    const z = zoom ? Math.min(19, Math.round(zoom + Z)) : this.l.getZoom();
    if (!center) return this.l.setZoom(z);
    this.focus = { lat: ll(center)[0], lng: ll(center)[1] }; // the panels push it off the middle
    let c = this.l.project(ll(center), z); // leave the target in the part the panels do not cover
    if (p) c = c.add([(p.right - p.left) / 2, (p.bottom - p.top) / 2]);
    this.l.flyTo(this.l.unproject(c, z), z, { duration: 0.6 });
  }
  fitBounds(b, { padding: p }) { this.l.flyToBounds(b.b, { paddingTopLeft: [p.left, p.top], paddingBottomRight: [p.right, p.bottom], duration: 0.6 }); }
}
