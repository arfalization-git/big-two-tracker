// Game logic for the live tracker: turns steady sightings into plays, works out who played, and scores the round.
// Card = rank*4+suit; rank 0..12 = 3..A,2; suit 0..3 = diamond, club, heart, spade. Same rules as the online game.
const RANK = ['3','4','5','6','7','8','9','10','J','Q','K','A','2'], SUIT = ['♦','♣','♥','♠'];
const rk = c => c >> 2, su = c => c & 3, cardName = c => RANK[rk(c)] + SUIT[su(c)];
const nOf = c => { const r = rk(c); return r === 11 ? 1 : r === 12 ? 2 : Math.min(r + 3, 10); };
const targetOf = c => 4 - su(c);

function classify(cards) {
  const c = [...cards].sort((a, b) => a - b), n = c.length, r = c.map(rk), top = c[n - 1];
  if (n === 1) return { n, v: top };
  if (n === 2 || n === 3) return r.every(x => x === r[0]) ? { n, v: n === 2 ? top : r[0] } : null;
  if (n !== 5) return null;
  const wrap = r.join(), high = wrap === '0,1,2,3,12' ? 47 + (su(top) + 1) / 5 : top; // 2-3-4-5-6 sits between 10-J-Q-K-A (up to 47) and A-2-3-4-5 (from 48)
  const straight = wrap === '0,1,2,11,12' || wrap === '0,1,2,3,12' || (r.every((x, i) => x === r[0] + i) && r[4] < 12), flush = c.every(x => su(x) === su(c[0]));
  if (straight && flush) return { n, v: 400 + high };
  if (r[0] === r[3] || r[1] === r[4]) return { n, v: 300 + r[2] };
  if (r[0] === r[1] && r[3] === r[4] && (r[2] === r[1] || r[2] === r[3])) return { n, v: 200 + r[2] };
  return flush ? { n, v: 100 + (r.reduceRight((v, x) => v * 13 + x, 0) * 4 + su(top)) / 2e6 } : straight ? { n, v: high } : null; // all five numbers from the highest down, then suit; stays below 101
}
const places = counts => counts.map(c => 1 + counts.filter(o => o < c).length); // ties: 1,2,2,4
/** hell: the +20 for finishing position is multiplied too. */
function tally(counts, special, held, lateBy, hell = false) {
  const N = nOf(special), pos = places(counts);
  return counts.map((cards, i) => {
    const mult = cards >= N + 3 ? 3 : cards && cards >= N ? 2 : 1, hold = held === i ? 10 : 0;
    const pen = pos[i] === targetOf(special) ? 20 : 0, late = lateBy === i ? 10 : 0;
    return { cards, mult, hold, pen, late, pos: pos[i], total: (cards + hold + (hell ? pen : 0)) * mult + (hell ? 0 : pen) - late };
  });
}

/** notes[i] is '' or [English, Cantonese]. Everything that follows from the list of plays, so correcting one play corrects the rest. play: {who, cards}
 *  starter: who won the round before and so starts, or null when 3♦ starts. */
function replay(plays, special, starter = null) {
  const left = [13, 13, 13, 13], notes = []; let table = null, by = null, playedBy = null, late = false;
  plays.forEach((p, i) => {
    const k = classify(p.cards), lead = !table || p.who === by; let note = '';
    if (!k) note = [`${p.cards.length} cards that don’t make a combination`, `呢 ${p.cards.length} 張牌砌唔成一手`];
    else if (!i && starter !== null) { if (p.who !== starter) note = ['the winner of the last round should start', '應該由上局贏家先出']; }
    else if (!i && !p.cards.includes(0)) note = ['the first play should include 3♦', '第一手應該有 3♦'];
    else if (!lead && k.n !== table.n) note = [`should be ${table.n} card${table.n > 1 ? 's' : ''}`, `應該出 ${table.n} 張牌`];
    else if (!lead && k.v <= table.v) note = ['doesn’t beat the play before', '大唔過上一手'];
    if (p.cards.includes(special)) { playedBy = p.who; late = Math.min(...left.filter((_, j) => j !== p.who)) <= 5; }
    left[p.who] -= p.cards.length;
    if (left[p.who] < 0) note = ['more than 13 cards played', '出咗多過 13 張牌'];
    if (k) { table = k; by = p.who; }
    notes.push(note);
  });
  return { left, notes, playedBy, late, out: left.findIndex(n => n <= 0), table, by };
}

/** Most likely player: whose spot is nearest, weighed against turn order and whether the play would be legal for them. */
function whoPlayed(plays, cards, x, y, seats, special, starter = null) {
  const { table, by, left } = replay(plays, special, starter), k = classify(cards);
  const d = seats.map(s => Math.hypot(s.x - x, s.y - y)), far = Math.max(...d) || 1;
  const cost = d.map((v, i) => {
    let c = v / far;
    if (by === null && starter !== null && i !== starter) c += .5;
    if (by !== null) {
      const passes = (i - by + 3) % 4; c += passes * .1; // the same player again means three passes
      if (passes < 3 && k && (k.n !== table.n || k.v <= table.v)) c += .5;
    }
    return left[i] < cards.length ? c + 5 : c;
  });
  return cost.indexOf(Math.min(...cost));
}

/** Collects recognised cards frame by frame. A play is reported once its cards have been steady and nothing new has appeared for a moment. */
class Watcher {
  constructor(need = 3, quiet = 1300) { this.need = need; this.quiet = quiet; this.reset(); }
  reset() { this.seen = new Map(); this.ready = []; this.lastNew = 0; }
  /** cards: [{id, x, y, size, weight}] (weight 1 = a confident look, less = a doubtful one that needs more agreeing looks), t in ms, known: Set of cards already played, unsure: [{x, y, size}] cards seen but not identified.
   *  Returns {cards, x, y, spots} or null. */
  feed(cards, t, known, unsure = []) {
    for (const c of cards) {
      const w = c.weight ?? 1;
      if (known.has(c.id) || this.ready.some(r => r.id === c.id)) continue;
      // a different reading of the same spot counts against the earlier one
      for (const [id, o] of this.seen) if (id !== c.id && Math.hypot(o.x - c.x, o.y - c.y) < c.size * .35 && (o.n -= w) <= 0) this.seen.delete(id);
      const s = this.seen.get(c.id);
      if (s && Math.hypot(s.x - c.x, s.y - c.y) < c.size * .35) { s.n += w; Object.assign(s, { x: c.x, y: c.y, last: t }); }
      else this.seen.set(c.id, { n: w, x: c.x, y: c.y, size: c.size, first: t, last: t });
    }
    for (const [id, s] of this.seen) {
      if (t - s.last > 3000) { this.seen.delete(id); continue; }
      if (s.n >= this.need && t - s.first >= 400) { this.ready.push({ id, x: s.x, y: s.y, size: s.size }); this.seen.delete(id); this.lastNew = t; }
    }
    // an unidentified card lying beside these probably belongs to the same play: give it time
    const beside = unsure.some(u => this.ready.some(r => Math.hypot(u.x - r.x, u.y - r.y) < u.size * 2));
    const coming = [...this.seen.values()].some(s => s.n > 1 && t - s.last < 500);
    if (!this.ready.length || t - this.lastNew < this.quiet || (coming && t - this.lastNew < this.quiet * 3) || (beside && t - this.lastNew < this.quiet * 5)) return null;
    const r = this.ready; this.ready = [];
    return { spots: r, cards: r.map(c => c.id).sort((a, b) => a - b), x: r.reduce((s, c) => s + c.x, 0) / r.length, y: r.reduce((s, c) => s + c.y, 0) / r.length };
  }
}
/** True when new cards finish the last play: that play was wrong as it stood, they lie beside it, and together they fit. */
function completes(plays, spots, hit, special, starter = null) {
  const last = plays.at(-1); if (!last || !spots.length || last.cards.length + hit.cards.length > 5) return false;
  const near = hit.spots.some(a => spots.some(b => Math.hypot(a.x - b.x, a.y - b.y) < a.size * 2)), joined = [...plays.slice(0, -1), { ...last, cards: [...last.cards, ...hit.cards] }];
  return near && !!replay(plays, special, starter).notes.at(-1) && (!replay(joined, special, starter).notes.at(-1) || joined.at(-1).cards.length < 5 && last.cards.length > 1);
}
if (typeof module !== 'undefined') module.exports = { completes, RANK, SUIT, cardName, classify, tally, replay, whoPlayed, Watcher, nOf, targetOf };
