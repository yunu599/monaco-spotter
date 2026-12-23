// One lap of the Grand Prix circuit: the camera follows the track in race order, with the name of each corner
const START = [7.421341, 43.734614], SECONDS = 60;
const CORNERS = [[0, "Start line"], [230, "Sainte-Dévote"], [420, "Beau Rivage"], [800, "Massenet"], [920, "Casino Square"], [1150, "Mirabeau"], [1290, "Fairmont hairpin"], [1400, "Portier"], [1600, "Tunnel"],
  [2100, "Nouvelle Chicane"], [2400, "Tabac"], [2560, "Swimming pool"], [2940, "La Rascasse"], [3050, "Antony Noghès"], [3220, "Finish line"]]; // metres from the start
const KY = 111320, KX = KY * Math.cos((43.74 * Math.PI) / 180);
const gap = (a, b) => Math.hypot((b[0] - a[0]) * KX, (b[1] - a[1]) * KY);
const turn = (a) => ((a + 540) % 360) - 180;

export function track(line) {
  const d = [0];
  for (let i = 1; i < line.length; i++) d.push(d[i - 1] + gap(line[i - 1], line[i]));
  const length = d.at(-1), along = (p) => d[line.reduce((x, c, i) => (gap(c, p) < gap(line[x], p) ? i : x), 0)], s0 = along(START);
  const metre = (p) => (along(p) - s0 + length) % length; // of a point of the track
  const at = (m) => {
    m = (((m + s0) % length) + length) % length;
    const i = Math.max(1, d.findIndex((x) => x > m)), t = (m - d[i - 1]) / (d[i] - d[i - 1] || 1), a = line[i - 1], b = line[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  // seen from behind: look from a bit back to a bit ahead, so small kinks do not shake the view
  const heading = (m) => { const a = at(m - 50), b = at(m + 70); return (Math.atan2((b[0] - a[0]) * KX, (b[1] - a[1]) * KY) * 180) / Math.PI; };
  return { length, at, heading, metre };
}

// Returns the function that stops the lap
export function lap({ map, line, tunnel, car, dot, near, flat, calm, say, end }) {
  const T = track(line), view = { zoom: 16.9, pitch: flat ? 0 : 58, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
  let on = true, m = 0, last = 0, checked = -1, dots = [], bearing = T.heading(0), name = "";
  const clear = () => { for (const d of dots.splice(0)) d.remove(); };
  near(() => false);
  const step = (now) => {
    if (!on) return;
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0); last = now; // a pause (phone locked, other tab) does not skip track
    m += (T.length / SECONDS) * dt;
    if (m >= T.length) return end();
    bearing += turn(T.heading(m) - bearing) * (1 - Math.exp(-dt / 0.7));
    const a = T.at(m - 15), b = T.at(m), c = T.at(m + 15);
    map.jumpTo({ ...view, center: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3], bearing: flat ? 0 : bearing });
    car.setLngLat(b);
    if (m - checked > 12) {
      checked = m;
      const c = T.at(m + 60); near((p) => gap(p, c) < 150);
      // the tunnel runs under the buildings: while there, dashes on top show the way
      const show = m > T.metre(tunnel[0]) - 250 && m < T.metre(tunnel.at(-1));
      if (show && !dots.length) for (let x = T.metre(tunnel[0]) + 6; x < T.metre(tunnel.at(-1)); x += 14) dots.push(dot(T.at(x)));
      if (!show) clear();
    }
    const n = CORNERS.findLast(([x]) => x <= m)[1];
    if (n !== name) say((name = n));
    requestAnimationFrame(step);
  };
  const ms = calm ? 0 : 1800;
  car.setLngLat(T.at(0)).addTo(map); say("Start line");
  map.easeTo({ ...view, center: T.at(0), bearing: flat ? 0 : bearing, duration: ms });
  setTimeout(() => requestAnimationFrame(step), ms + 300);
  return () => { on = false; car.remove(); clear(); };
}
