// The town model: one WebGL2 layer inside MapLibre, sharing its camera and depth.
// Buildings are one mesh; trees and boats are one small mesh each, repeated. All data comes from town.json.
const WALL = 0, ROOF = 1, TILES = 2, BOX = 3, LEAF = 4, HULL = 5, GLASS = 6, TRIM = 7;

const VERT = `#version 300 es
layout(location=0) in vec4 a_pos;    // x east, y south, z up from the ground; w = ground height
layout(location=1) in vec3 a_normal;
layout(location=2) in vec2 a_uv;     // window units along the wall, floors up it
layout(location=3) in vec2 a_mat;    // material, random number of the building
layout(location=4) in vec4 i_pos;    // repeated things: x, y, ground, turn
layout(location=5) in vec4 i_size;   // scale x y z, random number
uniform mat4 u_matrix; uniform float u_hills;
out vec3 v_normal; out vec2 v_uv; out float v_up; flat out int v_mat; flat out float v_seed;
void main() {
  float c = cos(i_pos.w), s = sin(i_pos.w);
  vec3 p = a_pos.xyz * i_size.xyz;
  p = vec3(p.x * c - p.y * s + i_pos.x, p.x * s + p.y * c + i_pos.y, p.z + (a_pos.w + i_pos.z) * u_hills);
  vec3 n = a_normal / i_size.xyz;
  v_normal = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
  v_uv = a_uv; v_up = a_pos.z * i_size.z; v_mat = int(a_mat.x + .5); v_seed = a_mat.y + i_size.w;
  gl_Position = u_matrix * vec4(p, 1.);
}`;
const FRAG = `#version 300 es
precision highp float;
in vec3 v_normal; in vec2 v_uv; in float v_up; flat in int v_mat; flat in float v_seed;
uniform float u_night; uniform float u_simple;
out vec4 color;
float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 pick(float k, vec3 a, vec3 b, vec3 c, vec3 d) { return k < .4 ? a : k < .65 ? b : k < .85 ? c : d; }
// 1 inside the box lo..hi of a unit cell, softened by the size of a pixel so nothing flickers
float slot(float x, float lo, float hi, float w) { return clamp((x - lo) / w + .5, 0., 1.) * clamp((hi - x) / w + .5, 0., 1.); }
void main() {
  vec3 n = normalize(v_normal); float k = fract(v_seed * 7.31);
  vec3 base = vec3(1.), glow = vec3(0.);
  if (v_mat == ${WALL}) {
    base = pick(k, vec3(.985, .985, .975), vec3(.97, .945, .90), vec3(.965, .915, .86), vec3(.95, .90, .875));
    if (v_uv.x >= 0. && u_simple < .5) {
      vec2 w = max(fwidth(v_uv), vec2(1e-4)), cell = floor(v_uv), f = fract(v_uv);
      float far = smoothstep(.22, .6, max(w.x, w.y));
      float tower = step(.5, fract(v_seed * 3.7)); // half the buildings have balconies along every floor
      float pane = slot(f.x, mix(.27, .10, tower), mix(.73, .90, tower), w.x) * slot(f.y, mix(.24, .16, tower), .80, w.y);
      float area = mix(.26, .51, tower);
      float slab = tower * slot(f.y, -.2, .12, w.y);
      vec3 glass = mix(vec3(.50, .63, .72), vec3(.72, .84, .91), clamp(f.y * .7 + n.y * .25, 0., 1.));
      base = mix(mix(base, glass, pane) + slab * .05, mix(base, glass, area * .8), far);
      float r = hash(vec3(cell, floor(v_seed * 911.))), lit = step(.70, r);
      vec3 lamp = mix(vec3(1., .70, .36), vec3(1., .88, .66), fract(r * 17.));
      glow = lamp * mix(pane * lit, area * .30, far) * u_night;
    }
    base *= .80 + .20 * smoothstep(0., 9., v_up); // darker near the street
  } else if (v_mat == ${ROOF}) base = vec3(.925, .925, .915);
  else if (v_mat == ${TILES}) base = pick(k, vec3(.89, .72, .62), vec3(.86, .67, .57), vec3(.91, .77, .67), vec3(.83, .66, .58));
  else if (v_mat == ${BOX}) base = vec3(.86, .88, .89);
  else if (v_mat == ${LEAF}) base = mix(vec3(.44, .66, .50), vec3(.60, .77, .58), k) * (.82 + .25 * n.z);
  else if (v_mat == ${HULL}) base = vec3(.99);
  else if (v_mat == ${GLASS}) { base = vec3(.22, .34, .46); glow = vec3(1., .78, .45) * .8 * u_night * step(.35, k); }
  else base = vec3(.80, .66, .50);
  float sun = max(dot(n, normalize(vec3(-.55, .62, .75))), 0.);
  vec3 day = base * (vec3(.60, .665, .74) + vec3(.16, .14, .10) * n.z + vec3(.44, .40, .33) * sun);
  vec3 dark = base * (vec3(.115, .185, .29) + vec3(.05, .07, .10) * n.z + vec3(.05, .07, .10) * sun);
  color = vec4(mix(day, dark, u_night) + glow, 1.);
}`;

const undm = (d) => { const r = []; let x = 0, y = 0; for (let i = 0; i < d.length; i += 2) { x += d[i]; y += d[i + 1]; r.push([x / 10, y / 10]); } return r; };
class Mesh {
  v = []; m = []; i = []; n = 0;
  // m: normal and material, packed apart from the positions
  add(x, y, z, g, nx, ny, nz, u, f, mat, seed) { this.v.push(x, y, z, g, u, f, seed); this.m.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), mat); return this.n++; }
  tri(a, b, c) { this.i.push(a, b, c); }
}
function town(list) {
  const M = new Mesh();
  list.forEach(([H, B, G, D, R, rings, top, tris], id) => {
    const h = H / 10, b = B / 10, g = G / 10, rise = R / 10, seed = ((id * 0.61803) % 1) + 0.001, box = R === 1 && !top;
    const up = rise < 0 ? 0.9 : 0, zTop = h + up, zLow = b - D / 10, floors = Math.max(1, Math.round((h - b) / 3.1)), mat = box ? BOX : WALL;
    for (const r of rings.map(undm)) {
      const n = r.length, nor = r.map((p, i) => { const q = r[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[1] - p[1]) / l, (p[0] - q[0]) / l, l]; });
      const soft = nor.map((a, i) => { const o = nor[(i + n - 1) % n]; return a[0] * o[0] + a[1] * o[1] > 0.8; }); // a gentle corner is part of a curve: shade it round
      const mix = (a, o) => { const x = a[0] + o[0], y = a[1] + o[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
      let run = 0;
      for (let i = 0; i < n; i++) {
        const p = r[i], j = (i + 1) % n, q = r[j], e = nor[i], a = soft[i] ? mix(e, nor[(i + n - 1) % n]) : e, c = soft[j] ? mix(e, nor[j]) : e;
        if (!soft[i]) run = 0;
        const round = soft[i] || soft[j], cols = Math.round(e[2] / 2.8), u0 = box || (!round && !cols) ? -9 : run, u1 = u0 < 0 ? -9 : run + (round ? e[2] / 2.8 : cols);
        run = Math.max(0, u1);
        const f = (z) => ((z - b) / (h - b)) * floors;
        const k = [M.add(p[0], p[1], zLow, g, a[0], a[1], 0, u0, f(zLow), mat, seed), M.add(q[0], q[1], zLow, g, c[0], c[1], 0, u1, f(zLow), mat, seed),
          M.add(q[0], q[1], h, g, c[0], c[1], 0, u1, floors, mat, seed), M.add(p[0], p[1], h, g, a[0], a[1], 0, u0, floors, mat, seed)];
        M.tri(k[0], k[1], k[2]); M.tri(k[0], k[2], k[3]);
        if (up) { const t = [[p, h, a], [q, h, c], [q, zTop, c], [p, zTop, a]].map(([o, z, w]) => M.add(o[0], o[1], z, g, w[0], w[1], 0, -9, 0, WALL, seed)); M.tri(t[0], t[1], t[2]); M.tri(t[0], t[2], t[3]); }
      }
      if (top) { // from the wall in to the roof: a tiled slope, or the rim and inside of a low parapet
        const t = undm(top);
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n, e = nor[i], quad = (z0, z1, A, C, nx, ny, nz, m) => { const s = [[A[i], z0], [A[j], z0], [C[j], z1], [C[i], z1]].map(([o, z]) => M.add(o[0], o[1], z, g, nx, ny, nz, -9, 0, m, seed)); M.tri(s[0], s[1], s[2]); M.tri(s[0], s[2], s[3]); };
          if (rise > 0) quad(h, h + rise, r, t, e[0] * 0.39, e[1] * 0.39, 0.92, TILES);
          else { quad(zTop, zTop, r, t, 0, 0, 1, WALL); quad(zTop, h, t, t, -e[0], -e[1], 0, WALL); }
        }
      }
    }
    const cap = top ? undm(top) : rings.flatMap(undm), z = rise > 0 && !box ? h + rise : h, m0 = M.n;
    for (const p of cap) M.add(p[0], p[1], z, g, 0, 0, 1, -9, 0, box ? BOX : rise > 0 ? TILES : ROOF, seed);
    for (let i = 0; i < tris.length; i += 3) M.tri(m0 + tris[i], m0 + tris[i + 1], m0 + tris[i + 2]);
  });
  return M;
}
function tree() { // a lumpy ball on a trunk; size 1 = radius 1, height 1
  const M = new Mesh(), rows = 5, cols = 8, id = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const a = (r / rows) * Math.PI, t = ((c + (r % 2) / 2) / cols) * 2 * Math.PI, l = 1 + 0.13 * Math.sin(c * 2.4 + r * 1.7), x = Math.sin(a) * Math.cos(t), y = Math.sin(a) * Math.sin(t), z = Math.cos(a);
    id.push(M.add(x * l, y * l, 0.62 + z * 0.38 * l, 0, x, y, z, 0, 0, LEAF, 0));
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * cols + c, b = r * cols + ((c + 1) % cols); M.tri(id[a], id[b], id[a + cols]); M.tri(id[b], id[b + cols], id[a + cols]); }
  for (let c = 0; c < 4; c++) { const p = [0, 1].map((o) => ((c + o) * Math.PI) / 2), k = [[0, 0], [1, 0], [1, 0.4], [0, 0.4]].map(([o, z]) => M.add(Math.cos(p[o]) * 0.12, Math.sin(p[o]) * 0.12, z, 0, Math.cos(p[o]), Math.sin(p[o]), 0, 0, 0, TRIM, 0)); M.tri(k[0], k[1], k[2]); M.tri(k[0], k[2], k[3]); }
  return M;
}
function boat() { // one metre long, bow towards +x
  const M = new Mesh();
  const ring = (l0, l1, w, taper) => { const o = []; for (let i = 0; i <= 8; i++) { const t = i / 8, x = l0 + (l1 - l0) * t; o.push([x, w * Math.pow(1 - Math.pow(t, taper), 0.7)]); } return [...o.map(([x, y]) => [x, -y]), ...o.slice(0, -1).reverse()]; };
  const skin = (a, za, b, zb, mat) => a.forEach((p, i) => { const j = (i + 1) % a.length, q = a[j], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = (q[1] - p[1]) / l, ny = (p[0] - q[0]) / l, k = [[p, za], [q, za], [b[j], zb], [b[i], zb]].map(([o, z]) => M.add(o[0], o[1], z, 0, nx, ny, 0.25, 0, 0, mat, 0)); M.tri(k[0], k[1], k[2]); M.tri(k[0], k[2], k[3]); });
  const lid = (a, z, mat) => { const k = a.map((p) => M.add(p[0], p[1], z, 0, 0, 0, 1, 0, 0, mat, 0)); for (let i = 1; i < k.length - 1; i++) M.tri(k[0], k[i], k[i + 1]); };
  const deck = ring(-0.5, 0.5, 0.13, 2.6);
  skin(ring(-0.47, 0.42, 0.09, 2.2), -0.02, deck, 0.085, HULL); lid(deck, 0.085, TRIM);
  const c1 = ring(-0.33, 0.2, 0.095, 3), c2 = ring(-0.31, 0.13, 0.085, 3), c3 = ring(-0.24, 0.05, 0.065, 3), c4 = ring(-0.22, 0, 0.055, 3);
  skin(c1, 0.085, c2, 0.145, GLASS); lid(c2, 0.146, HULL); skin(c3, 0.146, c4, 0.19, GLASS); lid(c4, 0.191, HULL);
  return M;
}

export function townLayer(data, look) {
  // Web Mercator, seen from the middle of town so 32-bit numbers stay exact
  const [lng, lat] = data.origin, OX = (lng + 180) / 360, OY = (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2, S = 1 / (40075016.686 * Math.cos((lat * Math.PI) / 180));
  const at = (l, a) => [((l + 180) / 360 - OX) / S, ((1 - Math.asinh(Math.tan((a * Math.PI) / 180)) / Math.PI) / 2 - OY) / S];
  const trees = data.trees.flatMap(([l, a, r, h, g], i) => { const thin = i % 7 === 0; return [...at(l, a), g, i, r * (thin ? 0.5 : 1.15), r * (thin ? 0.5 : 1.15), h * (thin ? 1.35 : 1), (i * 0.618) % 1]; });
  const boats = data.boats.flatMap(([l, a, t, len, g], i) => [...at(l, a), g, -t, len, len, len, (i * 0.618) % 1]);
  let prog, U, parts;
  const load = (gl, M, inst) => {
    const vao = gl.createVertexArray(), buf = (kind, d) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, d, gl.STATIC_DRAW); return b; };
    const attr = (loc, n, type, norm, stride, off, div = 0) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, type, norm, stride, off); gl.vertexAttribDivisor(loc, div); };
    gl.bindVertexArray(vao);
    const all = new ArrayBuffer(M.n * 32), f = new Float32Array(all), c = new Int8Array(all);
    for (let i = 0; i < M.n; i++) { for (let j = 0; j < 7; j++) f[i * 8 + (j < 6 ? j : 7)] = M.v[i * 7 + j]; for (let j = 0; j < 3; j++) c[i * 32 + 24 + j] = M.m[i * 4 + j]; c[i * 32 + 27] = M.m[i * 4 + 3]; }
    const bufs = [buf(gl.ARRAY_BUFFER, all)];
    attr(0, 4, gl.FLOAT, false, 32, 0); attr(2, 2, gl.FLOAT, false, 32, 16); attr(1, 3, gl.BYTE, true, 32, 24);
    // material (byte) and seed (float) live in different places, so they travel as two attributes joined in the shader
    attr(3, 1, gl.BYTE, false, 32, 27); attr(6, 1, gl.FLOAT, false, 32, 28);
    if (inst) { bufs.push(buf(gl.ARRAY_BUFFER, new Float32Array(inst))); attr(4, 4, gl.FLOAT, false, 32, 0, 1); attr(5, 4, gl.FLOAT, false, 32, 16, 1); }
    bufs.push(buf(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(M.i)));
    gl.bindVertexArray(null);
    return { vao, bufs, n: M.i.length, count: inst ? inst.length / 8 : 0 };
  };
  return {
    id: "town", type: "custom", renderingMode: "3d",
    onAdd(map, gl) {
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(o)); return o; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT.replace("in vec2 a_mat; ", "in float a_kind; layout(location=6) in float a_seed; ").replace("a_mat.x", "a_kind").replace("a_mat.y", "a_seed"))); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog);
      U = Object.fromEntries(["matrix", "hills", "night", "simple"].map((n) => [n, gl.getUniformLocation(prog, "u_" + n)]));
      parts = [load(gl, town(data.buildings))];
      if (!look().light) parts.push(load(gl, tree(), trees), load(gl, boat(), boats));
    },
    onRemove(map, gl) { for (const p of parts ?? []) { p.bufs.forEach((b) => gl.deleteBuffer(b)); gl.deleteVertexArray(p.vao); } gl.deleteProgram(prog); },
    render(gl, args) {
      const m = args.defaultProjectionData.mainMatrix, w = look(), k = new Float32Array(16);
      for (let i = 0; i < 4; i++) { k[i] = m[i] * S; k[4 + i] = m[4 + i] * S; k[8 + i] = m[8 + i] * S; k[12 + i] = m[i] * OX + m[4 + i] * OY + m[12 + i]; }
      gl.useProgram(prog); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      gl.uniformMatrix4fv(U.matrix, false, k); gl.uniform1f(U.hills, w.light ? 0 : 1); gl.uniform1f(U.night, w.night ? 1 : 0); gl.uniform1f(U.simple, w.light ? 1 : 0);
      parts.forEach((p, i) => {
        if (i && w.zoom < 14.4) return; // from afar trees and boats are only noise
        gl.bindVertexArray(p.vao);
        if (p.count) gl.drawElementsInstanced(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0, p.count);
        else { gl.vertexAttrib4f(4, 0, 0, 0, 0); gl.vertexAttrib4f(5, 1, 1, 1, 0); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0); }
      });
      gl.bindVertexArray(null); gl.enable(gl.BLEND);
    },
  };
}
