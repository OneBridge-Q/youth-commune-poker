'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const engine = require('../miniprogram/pages/poker-practice/table');
const { captureHand } = require('../miniprogram/pages/poker-practice/review');
const { newHand, choices, play, advanceStreet, aiDecision, aiAction, START_STACK } = engine;

function rng(seed) {
 return () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
 };
}
const clone = value => JSON.parse(JSON.stringify(value));
const sum = values => values.reduce((a, b) => a + b, 0);
const decisions = [0, 0, 0, 0];
const actions = { fold: 0, call: 0, raise: 0 };
function checkDecision(t, random) {
 const o = choices(t);
 const move = aiDecision(t, random);
 assert(['fold', 'call', 'raise'].includes(move.action), 'unknown action');
 if (move.action === 'fold') assert(o.toCall > 0, 'folded instead of checking');
 if (move.action === 'raise') {
  assert(o.canRaise);
  assert(Number.isSafeInteger(move.target) && move.target >= o.minTo && move.target <= o.maxTo,
   'out-of-bounds raise ' + JSON.stringify({ move, o }));
 }
 return move;
}

// Changing unobserved cards cannot affect a decision from the same random state.
function checkPrivacy(t, seed) {
 const before = JSON.stringify(t);
 const original = checkDecision(t, rng(seed));
 assert.equal(JSON.stringify(t), before, 'inference mutated the table');
 assert.equal(aiAction(t, rng(seed)), original.action);
 const other = clone(t);
 const opponents = other.seats.filter(s => s.id !== t.turn && s.cards.length);
 other.deck.reverse();
 for (const s of opponents) {
  const old = s.cards;
  s.cards = other.deck.splice(0, 2);
  other.deck.push(...old);
 }
 assert.deepEqual(checkDecision(other, rng(seed)), original);
 function forbid(object, key) {
  Object.defineProperty(object, key, { get() { throw new Error('read hidden ' + key); } });
 }
 forbid(other, 'deck');
 for (const s of opponents) forbid(s, 'cards');
 assert.deepEqual(checkDecision(other, rng(seed)), original);
}

for (const size of [2, 6, 9]) {
 const t = newHand(size, 0, rng(101 + size));
 for (let street = 0; street < 4; street++) {
  if (!t.turn) play(t, 'call');
  assert(t.turn > 0);
  checkPrivacy(t, size * 4 + street);
  while (!t.streetComplete) play(t, 'call');
  advanceStreet(t);
 }
 assert(t.result.showdown);
}
console.log('PASS hidden cards and deck are not read, deterministic inference on all streets');

// Recreate the pre-model local storage format, including text-only action labels.
const old = newHand(2, 0, rng(400));
play(old, 'raise', 6);
play(old, 'call');
advanceStreet(old);
const legacy = clone(old);
legacy.log = [{ text: '你 加注到', amount: 6, paid: 5, pot: 8 },
 { text: 'AI 1 跟注', amount: 4, paid: 4, pot: 12 }, { text: '翻牌', street: 1, pot: 12 }];
legacy.seats[1].profile = { name: '谨慎型', open: .68, call: .12, value: .76, bluff: .02, aggression: .34 };
checkPrivacy(legacy, 11);

function finish(t, random) {
 const total = sum(t.seats.map(s => s.stack + s.committed));
 const actionCounts = Array(4).fill(0);
 let street = 0;
 for (const entry of t.log) {
  if (entry.paid !== undefined) actionCounts[street]++;
  else street = entry.street;
 }
 let steps = 0;
 while (!t.result) {
  assert(++steps < 1000, 'hand stalled');
  if (t.streetComplete) { advanceStreet(t); continue; }
  const seat = t.seats[t.turn];
  assert(!seat.out && !seat.folded && seat.stack > 0);
  const options = choices(t);
  let move;
  if (t.turn === 0) {
   move = options.canRaise && random() < .2 ? { action: 'raise', target: options.recommended } : { action: 'call' };
  } else {
   move = checkDecision(t, random);
   decisions[t.street]++;
   actions[move.action]++;
  }
  const logLength = t.log.length;
  actionCounts[t.street]++;
  play(t, move.action, move.target);
  assert.equal(t.log.length, logLength + 1, 'engine rejected a decision');
  if (move.action === 'raise') assert.equal(seat.bet, move.target);
  assert.equal(sum(t.seats.map(s => s.committed)), t.pot);
  assert.equal(sum(t.seats.map(s => s.stack)) + (t.result ? 0 : t.pot), total);
 }
 assert.equal(sum(t.result.payouts), t.pot);
 const review = captureHand(t, 1);
 assert.deepEqual(review.rounds.map(r => r.actions.length), actionCounts.slice(0, t.street + 1),
  'policy metadata must not interfere with review rounds');
 assert(t.seats.every(s => Number.isSafeInteger(s.stack) && s.stack >= 0));
 assert.equal(sum(t.seats.map(s => s.stack)), total);
 assert.equal(new Set([...t.board, ...t.deck, ...t.seats.flatMap(s => s.cards)]).size, 52);
 return t.seats.map(s => s.stack);
}
finish(legacy, rng(28));
const short = newHand(2, 0, rng(31), 0, [15, 5]);
play(short, 'raise', 15);
assert(choices(short).callAllIn && !choices(short).canRaise);
finish(short, rng(32));
const busted = newHand(6, 3, rng(17), 0, [200, 0, 0, 9, 0, 1]);
assert.deepEqual(busted.seats.map(s => s.cards.length), [2, 0, 0, 2, 0, 2]);
finish(busted, rng(18));
console.log('PASS resumed pre-model hand, all-in call, eliminated seats and short stacks');

// A legal river state with all 52 cards accounted for. For a locked chop,
// folding loses the share already in the pot, however large the opponent bets.
function facingRiverBet(cards, board, amount) {
 const t = newHand(2, 1, rng(378));
 const left = [...t.deck, ...t.seats.flatMap(s => s.cards)]
  .filter(card => !board.includes(card) && !cards.includes(card));
 t.seats[0].cards = left.splice(0, 2);
 t.seats[1].cards = cards;
 t.deck = board.concat(left);
 for (let street = 0; street < 3; street++) {
  while (!t.streetComplete) play(t, 'call');
  advanceStreet(t);
 }
 assert.equal(t.turn, 0);
 play(t, 'raise', amount ?? choices(t).maxTo);
 assert.equal(t.turn, 1);
 return t;
}
const royal = ['Qs','Js','Ts','As','Ks'];
const nuts = facingRiverBet(['As','Ks'], ['Qs','Js','Ts','2d','3d']);
const weak = facingRiverBet(['2s','3s'], ['5h','7h','9h','Jc','Kd']);
const chopAllIn = facingRiverBet(['2s','3s'], royal);
assert.equal(checkDecision(nuts, rng(8)).action, 'call');
assert.equal(checkDecision(weak, rng(9)).action, 'fold');
assert.equal(checkDecision(chopAllIn, rng(10)).action, 'call');
for (const board of [royal, ['As','Ah','Ac','Ad','Ks']]) {
 const chop = facingRiverBet(['2s','3s'], board, 8);
 for (let i = 0; i < 20; i++) {
  assert.notEqual(checkDecision(chop, () => (i + .5) / 20).action, 'fold', 'fold on locked chop');
 }
}
console.log('PASS heads-up river all-in, and locked chop facing an overbet');

// Seats still to act have not called the all-in. Counting all of them as
// committed opponents can make the model fold even the strongest starting hand.
for (let i = 0; i < 20; i++) {
 const t = newHand(9, 6, rng(2026 + i), i % 5);
 const deck = [...t.deck, ...t.seats.flatMap(s => s.cards)].filter(c => c !== 'As' && c !== 'Ah');
 for (const s of t.seats) s.cards = s.id === 1 ? ['As','Ah'] : deck.splice(0, 2);
 t.deck = deck;
 assert.equal(t.turn, 0);
 play(t, 'raise', choices(t).maxTo);
 assert.equal(t.turn, 1);
 assert(choices(t).callAllIn);
 assert.equal(checkDecision(t, rng(700 + i)).action, 'call', 'AA folded to first shove');
}
console.log('PASS AA facing a first-in shove with seven players yet to act');

for (const size of [2, 6, 9]) {
 const random = rng(9000 + size);
 let stacks;
 let dealer = 0;
 for (let i = 0; i < 100; i++) {
  const t = newHand(size, dealer, random, size === 2 ? i % 5 : 0, stacks);
  stacks = finish(t, random);
  assert.equal(sum(stacks), size * START_STACK);
  if (!stacks[0] || stacks.filter(Boolean).length < 2) {
   stacks = undefined;
   dealer = 0;
  } else {
   do { dealer = (dealer + 1) % size; } while (!stacks[dealer]);
  }
 }
}
assert(decisions.every(Boolean) && Object.values(actions).every(Boolean));
console.log('PASS 300 hands at 2/6/9 seats with moving button and chip conservation', decisions, actions);

// Compare like-for-like pot sizes, without counting mandatory short-stack raises.
const targets = [new Set(), new Set()];
const sample = rng(4321);
for (let i = 0; i < 200; i++) {
 const t = newHand(2, 1, sample, i % 5);
 for (let street = 0; street < 2; street++) {
  if (t.turn === 0) play(t, 'call');
  const move = checkDecision(t, sample);
  if (move.action === 'raise') targets[street].add(move.target);
  while (!t.streetComplete) play(t, 'call');
  advanceStreet(t);
 }
}
assert(targets.some(s => s.size > 1), 'one fixed sizing for both opening and flop bets');
console.log('PASS multiple sizes for identical betting options', targets.map(s => [...s]));

// Confirm the WeChat page actually sends the selected target through to play().
const directory = path.resolve(__dirname, '../miniprogram/pages/poker-practice');
let page;
const timers = new Set();
const samples = [0, .5, 1 - Number.EPSILON];
let decision = { action: 'raise', target: 8 };
vm.runInNewContext(fs.readFileSync(path.join(directory, 'index.js'), 'utf8'), {
 Page(definition) { page = definition; },
 Math: Object.assign(Object.create(Math), { random: () => samples.shift() ?? .5 }),
 setTimeout(callback, delay) {
  const timer = { callback, delay };
  timers.add(timer);
  return timer;
 },
 clearTimeout(timer) { timers.delete(timer); },
 require(name) {
  if (name === './table') return { ...engine, aiDecision: () => decision };
  return require(path.join(directory, name));
 }
});
function runTimer(delay) {
 assert.equal(timers.size, 1);
 const timer = page.timer;
 assert.equal(timer.delay, delay);
 assert(timers.delete(timer));
 timer.callback();
}
page.table = newHand(2, 1, rng(222));
page.setData = data => Object.assign(page.data, data);
page.holeDelays = [0, 0];
page.boardDelays = [];
page.render();
assert.equal(page.table.log.length, 0);
runTimer(3000);
assert.equal(page.table.seats[1].bet, 8, 'page discarded model sizing');
assert(page.data.playerTurn && !timers.size);
console.log('PASS page forwards AI raise target');

// Each AI gets a fresh delay. Changing units must keep the pending action.
decision = { action: 'call' };
page.accountId = 'mock';
page.tables = { 6: { table: newHand(6, 0, rng(223)) }, 2: { table: newHand(2, 0, rng(224)) } };
page.stats = {};
page.reviews = [];
page.openTable(1);
const firstTimer = page.timer;
page.toggleUnit();
assert.equal(page.timer, firstTimer);
assert.match(page.data.status, /正在思考/);
runTimer(5000);
runTimer(7000);
assert.equal(page.table.turn, 5);
page.onHide();
assert.equal(timers.size, 0);
page.openTable(1);
page.changeTable({ detail: { value: 0 } });
assert(page.data.playerTurn && !timers.size);
page.changeTable({ detail: { value: 1 } });
runTimer(5000);
assert.equal(page.table.log.length, 3);
assert(page.data.playerTurn && !timers.size);
console.log('PASS fresh 3–7s AI delays, immediate player turn, pause and table switching');

// Model dimensions and every possible starting combo must survive packaging.
const params = require('../miniprogram/pages/poker-practice/policy-weights');
const { startingEquity } = require('../miniprogram/pages/poker-practice/starting-equity');
assert.equal(params.length, 6);
for (const [k, ins, outs] of [[0,13,40],[2,40,32],[4,32,5]]) {
 assert.equal(params[k].length, ins);
 for (const row of params[k].concat([params[k+1]])) {
  assert.equal(row.length,outs);
  assert(row.every(Number.isFinite));
 }
}
const cards = [...'23456789TJQKA'].flatMap(r => [...'shdc'].map(s => r+s));
const sums = Array(8).fill(0);
for (let i = 1; i < cards.length; i++) for (let j = 0; j < i; j++) {
 let prev = 1;
 for (let n = 1; n <= 8; n++) {
  const q = startingEquity([cards[i],cards[j]],n);
  assert(q > 0 && q < prev);
  assert.equal(q, startingEquity([cards[j],cards[i]],n));
  sums[n-1] += q;
  prev = q;
 }
}
sums.forEach((value,i) => assert(Math.abs(value / 1326 - 1/(i+2)) < .001));
console.log('PASS neural weights and all starting hand combinations');

// Do not switch the same seat to another opponent personality mid-match.
page.table = null;
page.accountId = 'mock';
page.tables = {};
page.stats = {};
page.reviews = [];
page.data.handNumber = 0;
page.data.matchFinished = false;
page.data.tableIndex = 0;
page.dealFor = () => {};
page.nextHand();
const opponent = page.table.seats[1].profile.name;
for (let hand = 0; hand < 8; hand++) {
 assert.equal(page.table.seats[1].profile.name, opponent);
 while (!page.table.result) {
  if (page.table.streetComplete) advanceStreet(page.table);
  else play(page.table,'call');
 }
 page.nextHand();
}
console.log('PASS opponent stays consistent across consecutive hands');
