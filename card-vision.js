// Finds separate face-up cards in a frame, straightens them, and compares them with pictures of known cards.
// Plain JavaScript so the same code can run on a phone.
// shortcut: needs each card fully visible, overlapping cards merge into one shape; add corner matching for fanned plays
const CW = 60, CH = 84;

/** Tries several brightness levels, because a lamp's reflection can touch a card at one level and not at another.
 *  The result's .cut lists card-like shapes that run off the edge of the picture. */
function findCards(img) {
  const all = [];
  for (const level of [110, 125, 140, 155, 170, 185, 200]) all.push(...findAt(img, level));
  all.sort((a, b) => b.fit - a.fit); // most rectangular version of each card wins
  const once = a => a.filter((c, i) => !a.slice(0, i).some(o => Math.hypot(o.x - c.x, o.y - c.y) < Math.sqrt(o.area) * .6)), whole = once(all.filter(c => !c.cut));
  whole.cut = once(all.filter(c => c.cut)).filter(c => !whole.some(o => Math.hypot(o.x - c.x, o.y - c.y) < Math.sqrt(o.area) * .6));
  return whole;
}
function findAt({ data, width: W, height: H }, level, minArea = 0.0015, maxArea = 0.03) {
  const N = W * H, mask = new Uint8Array(N), seen = new Uint8Array(N), out = [];
  for (let i = 0; i < N; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    mask[i] = lo > level && hi - lo < 58 ? 1 : 0; // pale and nearly colourless: card stock, not wood or red card backs
  }
  const stack = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (!mask[s] || seen[s]) continue;
    let n = 0, top = 0, edge = false; const pts = [];
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = stack[--top], x = i % W, y = i / W | 0; n++;
      if (!x || !y || x === W - 1 || y === H - 1) edge = true;
      let rim = false;
      for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= N || !mask[j]) { rim = true; continue; }
        if (!seen[j]) { seen[j] = 1; stack[top++] = j; }
      }
      if (rim) pts.push([x, y]);
    }
    if (n < N * minArea * 0.4) continue;
    if (edge) { const h = hull(pts), a = areaOf(h), b = h.length > 3 && smallestBox(h); if (b && a > N * minArea * .5 && a < N * maxArea && a / b.A > .84 && n / a > .6) out.push({ ...middle(boxCorners(b)), corners: boxCorners(b), area: a, fit: a / b.A, cut: true }); continue; }
    const q = quad(pts); if (!q) continue;
    if (q.area < N * minArea || q.area > N * maxArea) continue;
    out.push({ ...q, solid: n / q.area });
  }
  return out;
}

function hull(p) {
  p = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = a => { const h = []; for (const c of a) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (c[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (c[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(c); } h.pop(); return h; };
  return [...half(p), ...half(p.reverse())];
}
const areaOf = h => Math.abs(h.reduce((s, a, i) => { const b = h[(i + 1) % h.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;

function smallestBox(h) {
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    const us = h.map(p => p[0] * ux + p[1] * uy), vs = h.map(p => -p[0] * uy + p[1] * ux), u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs), A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A, ux, uy, u0, u1, v0, v1 };
  }
  return best;
}
const boxCorners = ({ ux, uy, u0, u1, v0, v1 }) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [u * ux - v * uy, u * uy + v * ux]);
const middle = c => ({ x: c.reduce((s, p) => s + p[0], 0) / 4, y: c.reduce((s, p) => s + p[1], 0) / 4 });

/** Four corners of a card-shaped blob, or null. */
function quad(pts) {
  const h = hull(pts); if (h.length < 4) return null;
  const best = smallestBox(h), { u0, u1, v0, v1 } = best, w = u1 - u0, k = v1 - v0, ratio = Math.max(w, k) / Math.min(w, k), area = areaOf(h);
  if (ratio < 1.15 || ratio > 1.75 || area / best.A < 0.86) return null; // not a card-like rectangle
  let c = boxCorners(best).map(t => h.reduce((m, p) => Math.hypot(p[0] - t[0], p[1] - t[1]) < Math.hypot(m[0] - t[0], m[1] - t[1]) ? p : m));
  if (w > k) c = [c[1], c[2], c[3], c[0]]; // short side first
  return { corners: c, area, fit: area / best.A, ...middle(c) };
}

/** Straightened card as two CW x CH channels: brightness and redness. */
function straighten({ data, width: W, height: H }, [a, b, c, d]) {
  const px = new Float32Array(CW * CH * 2);
  for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
    const u = (x + .5) / CW, v = (y + .5) / CH;
    const X = (a[0] * (1 - u) + b[0] * u) * (1 - v) + (d[0] * (1 - u) + c[0] * u) * v, Y = (a[1] * (1 - u) + b[1] * u) * (1 - v) + (d[1] * (1 - u) + c[1] * u) * v;
    const x0 = Math.min(W - 2, Math.max(0, X | 0)), y0 = Math.min(H - 2, Math.max(0, Y | 0)), fx = X - x0, fy = Y - y0, i = (y0 * W + x0) * 4;
    const at = o => (data[i + o] * (1 - fx) + data[i + 4 + o] * fx) * (1 - fy) + (data[i + W * 4 + o] * (1 - fx) + data[i + W * 4 + 4 + o] * fx) * fy;
    const r = at(0), g = at(1), bl = at(2), k = y * CW + x;
    px[k] = (r + g + bl) / 3; px[k + CW * CH] = r - (g + bl) / 2;
  }
  return px;
}

/** -1..1 likeness of two straightened cards, either way up, allowing `slip` pixels of misalignment. Colour counts, so ♥ and ♠ differ. */
function likeness(p, q, slip = 2, step = 1) {
  const M = CW * CH; let best = -1;
  for (const flip of [0, 1]) for (let dy = -slip; dy <= slip; dy += 1) for (let dx = -slip; dx <= slip; dx += 1) {
    let pq = 0, pp = 0, qq = 0;
    for (const ch of [0, M]) {
      let n = 0, sp = 0, sq = 0, a2 = 0, b2 = 0, ab = 0;
      for (let y = 4; y < CH - 4; y += step) for (let x = 4; x < CW - 4; x += step) {
        const X = x + dx, Y = y + dy, a = p[ch + y * CW + x], b = q[ch + (flip ? (CH - 1 - Y) * CW + CW - 1 - X : Y * CW + X)];
        n++; sp += a; sq += b; a2 += a * a; b2 += b * b; ab += a * b;
      }
      pp += a2 - sp * sp / n; qq += b2 - sq * sq / n; pq += ab - sp * sq / n;
    }
    best = Math.max(best, pq / Math.sqrt(pp * qq || 1));
  }
  return best;
}

/** Same scale for every photo: average 0, brightness spread 1, whatever the light. */
function evenOut(p) {
  const M = CW * CH, out = new Float32Array(M * 2), mean = [0, M].map(c => { let s = 0; for (let i = 0; i < M; i++) s += p[c + i]; return s / M; });
  let v = 0; for (let i = 0; i < M; i++) v += (p[i] - mean[0]) ** 2;
  const sd = Math.sqrt(v / M) || 1; for (let i = 0; i < M * 2; i++) out[i] = (p[i] - mean[i < M ? 0 : 1]) / sd;
  return out;
}
/** Mismatch of two cards in 4 x 5 patches, each patch free to slip 2 pixels, which absorbs small errors in the outline. */
function patches(p, r) {
  const M = CW * CH, S = 2, BW = 14, BH = 16, out = [];
  for (let by = S; by + BH <= CH - S; by += BH) for (let bx = S; bx + BW <= CW - S; bx += BW) {
    let best = Infinity;
    for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) {
      let e = 0;
      for (const c of [0, M]) for (let y = by; y < by + BH; y++) for (let x = bx; x < bx + BW; x++) { const d = p[c + y * CW + x] - r[c + (y + dy) * CW + x + dx]; e += d * d; }
      if (e < best) best = e;
    }
    out.push(best);
  }
  return out;
}
/** Which learned card is this? refs[id] = straightened picture; set refs.memo = null after changing one.
 *  Rivals are compared mainly in the patches where they differ, because 6♣ and 6♠ are the same almost everywhere. */
function recognise(px, refs) {
  const memo = refs.memo ||= { even: [], pair: {} }, M = CW * CH, sum = a => a.reduce((x, y) => x + y, 0);
  const turned = p => p.map((_, i) => p[i < M ? M - 1 - i : 3 * M - 1 - i]);
  // way = id * 2 + (1 if upside down): the learned pictures are turned to match the photo, so all candidates are compared the same way up
  const even = way => memo.even[way] ||= way & 1 ? turned(even(way - 1)) : evenOut(refs[way >> 1]), pair = (a, b) => memo.pair[a * 104 + b] ||= patches(even(a), even(b));
  const p = evenOut(px);
  const cands = refs.map((r, id) => r ? [likeness(px, r, 1, 2), id] : null).filter(Boolean).sort((a, b) => b[0] - a[0]).slice(0, 6)
    .map(([score, id]) => ({ id, score, ...[id * 2, id * 2 + 1].map(way => ({ way, cost: patches(p, even(way)) })).sort((a, b) => sum(a.cost) - sum(b.cost))[0] })).sort((a, b) => sum(a.cost) - sum(b.cost));
  if (!cands.length) return { id: null, score: 0, sure: 0, ok: false };
  // no patch may count for more than the two cards really differ there, so one washed-out by glare can't decide
  const lead = (a, b) => { const w = pair(a.way, b.way), v = pair(b.way, a.way); let n = 0, d = 0; w.forEach((x, i) => { const k = Math.min(x, v[i]); n += Math.max(-k, Math.min(k, b.cost[i] - a.cost[i])) * k; d += k * k; }); return n / (d || 1); };
  let best = cands[0]; for (const c of cands) if (c !== best && lead(best, c) < 0) best = c;
  const sure = Math.min(1, ...cands.filter(c => c !== best).map(c => lead(best, c))); // about 1 = exactly this card, 0 = halfway to a rival
  return { id: best.id, score: best.score, sure, ok: best.score > .7 && sure > .25 };
}

const pack = px => { const M = CW * CH, b = new Uint8Array(M * 2); for (let i = 0; i < M; i++) { b[i] = px[i]; b[i + M] = Math.max(0, Math.min(255, px[i + M] + 128)); } let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096)); return btoa(s); };
const unpack = t => { const s = atob(t), px = new Float32Array(s.length), M = CW * CH; for (let i = 0; i < s.length; i++) px[i] = s.charCodeAt(i) - (i < M ? 0 : 128); return px; };

/** Cards laid out in rows, in reading order: top row first, left to right. */
function readingOrder(cards) {
  const left = [...cards].sort((a, b) => a.y - b.y), rows = [];
  for (const c of left) { const row = rows.at(-1); if (row && c.y - row.reduce((s, k) => s + k.y, 0) / row.length < Math.sqrt(c.area) * .6) row.push(c); else rows.push([c]); }
  return rows.flatMap(r => r.sort((a, b) => a.x - b.x));
}
if (typeof module !== 'undefined') module.exports = { findCards, straighten, likeness, recognise, pack, unpack, readingOrder, CW, CH };
