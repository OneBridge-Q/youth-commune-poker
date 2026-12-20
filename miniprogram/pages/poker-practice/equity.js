// The decision model sees only its two cards and the exposed board. This module
// builds its own deck and never touches the real deal or an opponent's cards.
const ranks = '23456789TJQKA';
const suits = 'shdc';
function id(card) {
 const rank = ranks.indexOf(card[0]), suit = suits.indexOf(card[1]);
 if (card.length !== 2 || rank < 0 || suit < 0) throw Error('Invalid equity card');
 return rank * 4 + suit;
}
const high = mask => 33 - Math.clz32(mask);
const removeHigh = mask => mask ^ (1 << (31 - Math.clz32(mask)));

function straight(mask) {
 const starts = mask & (mask >>> 1) & (mask >>> 2) & (mask >>> 3) & (mask >>> 4);
 return starts ? high(starts) + 4 : (mask & 0x100f) === 0x100f ? 5 : 0;
}

function topFive(mask) {
 let result = 0;
 for (let n = 0; n < 5; n++) {
  result = (result << 4) | high(mask);
  mask = removeHigh(mask);
 }
 return result;
}

// Category followed by up to five 4-bit values. This is independent of the
// authoritative settlement evaluator in table.js. Never use it to award chips.
function evaluate(ids) {
 let distinct = 0, pairs = 0, trips = 0, quads = 0;
 let spades = 0, hearts = 0, diamonds = 0, clubs = 0;
 let nS = 0, nH = 0, nD = 0, nC = 0;
 for (let i = 0; i < ids.length; i++) {
  const card = ids[i], bit = 1 << (card >> 2);
  quads |= bit & trips;
  trips |= bit & pairs;
  pairs |= bit & distinct;
  distinct |= bit;
  switch (card & 3) {
   case 0: spades |= bit; nS++; break;
   case 1: hearts |= bit; nH++; break;
   case 2: diamonds |= bit; nD++; break;
   default: clubs |= bit; nC++;
  }
 }
 const flush = nS >= 5 ? spades : nH >= 5 ? hearts : nD >= 5 ? diamonds : nC >= 5 ? clubs : 0;
 if (flush) {
  const run = straight(flush);
  // A flush excludes quads and full houses in at most seven cards.
  return run ? 0x800000 | (run << 16) : 0x500000 | topFive(flush);
 }
 if (quads) return 0x700000 | (high(quads) << 16) | (high(distinct ^ quads) << 12);
 const full = trips && (pairs & ~(1 << (31 - Math.clz32(trips))));
 if (full) return 0x600000 | (high(trips) << 16) | (high(full) << 12);
 const run = straight(distinct);
 if (run) return 0x400000 | (run << 16);
 if (trips) {
  const rest = distinct ^ trips;
  return 0x300000 | (high(trips) << 16) | (high(rest) << 12) | (high(removeHigh(rest)) << 8);
 }
 if (pairs) {
  const second = removeHigh(pairs);
  if (second) {
   const rest = (distinct ^ pairs) | removeHigh(second);
   return 0x200000 | (high(pairs) << 16) | (high(second) << 12) | (high(rest) << 8);
  }
  let rest = distinct ^ pairs;
  const first = high(rest);
  rest = removeHigh(rest);
  return 0x100000 | (high(pairs) << 16) | (first << 12) | (high(rest) << 8) | (high(removeHigh(rest)) << 4);
 }
 return topFive(distinct);
}

function score(cards) {
 return evaluate(cards.map(id));
}

// Approximate preflop priors, not observations of hidden cards. The same
// suited/offsuit class is weighted identically regardless of suit identities.
const all = [], broad = [], premium = [];
for (let b = 1; b < 52; b++) {
 for (let a = 0; a < b; a++) {
  const hi = (b >> 2) + 2, lo = (a >> 2) + 2;
  const suited = (a & 3) === (b & 3);
  const strong = (hi === lo && hi >= 10) || (hi === 14 && (lo >= 12 || (suited && lo >= 11)));
  const playable = strong || hi === lo || hi === 14 || (hi >= 11 && lo >= 9) ||
   (suited && (hi === 13 || (lo >= 5 && hi - lo <= 2)));
  const pair = { a, b, playable, strong };
  all.push(pair);
  if (playable) broad.push(pair);
  if (strong) premium.push(pair);
 }
}

function prior(hint) {
 const t = Math.max(0, Math.min(1, hint || 0));
 // Mix three nested ranges. Even the tightest prior leaves some bluff mass.
 const any = 0.03 + 0.97 * (1 - t) * (1 - t);
 const tight = 0.97 * t * t * t;
 return { any, tight, looseWeight: any / all.length, broadWeight: (1 - any - tight) / broad.length, tightWeight: tight / premium.length };
}

function weight(pair, p) {
 return p.looseWeight + (pair.playable ? p.broadWeight : 0) + (pair.strong ? p.tightWeight : 0);
}

// At most 23 known/selected cards in a supported game. Uniform draws and
// weighted draws are both bounded, including when testing with a constant RNG.
function drawPair(blocked, p, random) {
 for (let attempt = 0; attempt < 16; attempt++) {
  const roll = random();
  const pool = roll < p.any ? all : roll < p.any + p.tight ? premium : broad;
  const pair = pool[Math.floor(random() * pool.length)];
  if (!blocked[pair.a] && !blocked[pair.b]) return pair;
 }
 let total = 0;
 for (const pair of all) if (!blocked[pair.a] && !blocked[pair.b]) total += weight(pair, p);
 let target = random() * total;
 for (const pair of all) {
  if (blocked[pair.a] || blocked[pair.b]) continue;
  target -= weight(pair, p);
  if (target <= 0) return pair;
 }
 throw Error('Invalid equity draw');
}

function drawCard(blocked, random) {
 for (let attempt = 0; attempt < 12; attempt++) {
  const c = Math.floor(random() * 52);
  if (!blocked[c]) return c;
 }
 let available = 0;
 for (let c = 0; c < 52; c++) if (!blocked[c]) available++;
 let target = Math.floor(random() * available);
 for (let c = 0; c < 52; c++) if (!blocked[c] && target-- === 0) return c;
 throw Error('Invalid board draw');
}

function estimateEquity(cards, board, opponents, ranges, random = Math.random, samples = 160) {
 if (!Number.isInteger(opponents) || opponents < 1 || opponents > 8 ||
     cards.length !== 2 || ![0, 3, 4, 5].includes(board.length) ||
     !Number.isInteger(samples) || samples < 1) throw Error('Invalid equity input');
 const known = new Uint8Array(52);
 const runout = new Uint8Array(7);
 for (const c of cards.concat(board)) {
  const i = id(c);
  if (i < 0 || i >= 52 || known[i]) throw Error('Invalid equity cards');
  known[i] = 1;
 }
 for (let i = 0; i < board.length; i++) runout[i] = id(board[i]);
 const a = id(cards[0]), b = id(cards[1]);
 const priors = Array.from({ length: opponents }, (_, i) => prior(ranges && ranges[i]));
 let share = 0;
 if (board.length === 5 && opponents === 1) {
  runout[5] = a;
  runout[6] = b;
  const hero = evaluate(runout);
  let total = 0;
  for (const pair of all) {
   if (known[pair.a] || known[pair.b]) continue;
   const mass = weight(pair, priors[0]);
   total += mass;
   runout[5] = pair.a;
   runout[6] = pair.b;
   const opponent = evaluate(runout);
   if (hero >= opponent) share += hero === opponent ? mass / 2 : mass;
  }
  return share / total;
 }
 const blocked = new Uint8Array(52);
 const holes = Array(opponents);
 for (let sample = 0; sample < samples; sample++) {
  blocked.set(known);
  // Vary who draws first so the same opponent never gets blocker priority.
  const start = Math.floor(random() * opponents);
  for (let i = 0; i < opponents; i++) {
   const pair = drawPair(blocked, priors[(i + start) % opponents], random);
   blocked[pair.a] = blocked[pair.b] = 1;
   holes[i] = pair;
  }
  for (let i = board.length; i < 5; i++) {
   const card = drawCard(blocked, random);
   blocked[card] = 1;
   runout[i] = card;
  }
  runout[5] = a;
  runout[6] = b;
  const hero = evaluate(runout);
  let tied = 1;
  for (let i = 0; i < opponents; i++) {
   runout[5] = holes[i].a;
   runout[6] = holes[i].b;
   const opponent = evaluate(runout);
   if (opponent > hero) { tied = 0; break; }
   if (opponent === hero) tied++;
  }
  if (tied) share += 1 / tied;
 }
 return share / samples;
}

// A board is a forced split only if the acting player uses the board AND
// nobody else can improve on it. A tied nut hand is still unbeatable.
function riverStatus(cards, board) {
 if (board.length !== 5) return { unbeatable: false, boardPlays: false };
 if (cards.length !== 2) throw Error('Invalid equity input');
 const ids = board.concat(cards).map(id);
 const blocked = new Uint8Array(52);
 for (const card of ids) {
  if (blocked[card]) throw Error('Invalid equity cards');
  blocked[card] = 1;
 }
 const own = evaluate(ids);
 for (const pair of all) {
  if (blocked[pair.a] || blocked[pair.b]) continue;
  ids[5] = pair.a;
  ids[6] = pair.b;
  if (evaluate(ids) > own) return { unbeatable: false, boardPlays: false };
 }
 return { unbeatable: true, boardPlays: evaluate(ids.slice(0, 5)) === own };
}

module.exports = { estimateEquity, score, riverStatus };
