const assert = require('node:assert/strict');
const { bestHand } = require('../miniprogram/pages/poker-practice/table');
const { estimateEquity, score, riverStatus } = require('../miniprogram/pages/poker-practice/equity');

function rng(seed) {
 return () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
 };
}
const random = rng(431987);
const deck = [...'23456789TJQKA'].flatMap(rank => [...'shdc'].map(suit => rank + suit));
function reference(cards) {
 const values = bestHand(cards);
 while (values.length < 6) values.push(0);
 return values.reduce((n, v) => n * 16 + v, 0);
}
function compare(cards) {
 assert.equal(score(cards), reference(cards), cards.join(' '));
}
for (const text of [
 'As 2s 3s 4s 5s 6d 7h', 'Ac 2s 3s 4s 5s', '8c 8d 8h 8s 2c 2d As',
 '3s 3d 3c Ts Td Th 4s', '4s 4h 4c Qs Qd Jh Jd', '2c 2h Kc Kh Qs Qd Ad',
 '3d 4d 9d 7d 6d 8d 5d', 'As Qs Ts 8s 4s 6s 5s', '3c 3s 5h 5d 8c 8h 2s'
]) compare(text.split(' '));
for (let i = 0; i < 15000; i++) {
 const n = 5 + (i % 3);
 for (let j = 0; j < n; j++) {
  const k = j + Math.floor(random() * (52 - j));
  [deck[k], deck[j]] = [deck[j], deck[k]];
 }
 compare(deck.slice(0, n));
}

// Every possible holding, including board ties, without any random sampling.
const noRng = () => { throw Error('HU river should be exact'); };
const hand = ['Ah', '7h'];
const board = ['As', 'Qs', '7d', '5d', '8c'];
const rest = deck.filter(c => !hand.includes(c) && !board.includes(c));
const own = reference(hand.concat(board));
let equity = 0, count = 0;
for (let i = 1; i < rest.length; i++) {
 for (let j = 0; j < i; j++) {
  const other = reference(board.concat(rest[i], rest[j]));
  equity += other === own ? .5 : Number(own > other);
  count++;
 }
}
assert.equal(count, 990);
assert.ok(Math.abs(estimateEquity(hand, board, 1, [0], noRng) - equity / count) < 1e-12);
assert.equal(estimateEquity(['As','Ks'], ['Qs','Js','Ts','4h','2c'], 1, [1], noRng), 1);
const tied = ['As', 'Ks', 'Qs', 'Js', 'Ts'];
for (const n of [1, 2, 5, 8]) {
 const share = estimateEquity(['2s', '2c'], tied, n, Array(n).fill(.7), random);
 assert.ok(Math.abs(share - 1 / (n + 1)) < 1e-12);
}
const forced = { unbeatable: true, boardPlays: true };
const nuts = { unbeatable: true, boardPlays: false };
const other = { unbeatable: false, boardPlays: false };
assert.deepEqual(riverStatus(['2s', '2c'], tied), forced);
assert.deepEqual(riverStatus(['2s', '2c'], ['Ad', 'Ah', 'As', 'Ac', 'Kd']), forced);
assert.deepEqual(riverStatus(['Ks', '2c'], ['Ad', 'Ah', 'As', 'Ac', 'Qd']), nuts);
assert.deepEqual(riverStatus(['2s', '2c'], ['Ad', 'Ah', 'As', 'Ac', 'Qd']), other);
assert.deepEqual(riverStatus(['As', 'Ks'], ['Qs', 'Js', 'Ts', '4h', '2c']), nuts);
assert.deepEqual(riverStatus(['As', 'Ks'], ['Qs', 'Js', 'Ts', '4h']), other);
assert.deepEqual(riverStatus(hand, board), other);
assert.throws(() => riverStatus(['Ax', '3h'], tied));
assert.throws(() => riverStatus(['As', '3h'], tied));
const highPair = ['Qs', 'Qh'];
const vsRandom = estimateEquity(highPair, [], 1, [0], rng(34), 12000);
const vsTight = estimateEquity(highPair, [], 1, [1], rng(34), 12000);
assert.ok(vsRandom > .75 && vsRandom < .85 && vsTight < vsRandom - .15);
const aces = estimateEquity(['As', 'Ad'], [], 1, [0], rng(789), 15000);
assert.ok(aces > .83 && aces < .88);
for (const n of [1, 5, 8]) {
 for (const length of [0, 3, 4, 5]) {
  const simulate = () => estimateEquity(hand, board.slice(0, length), n, Array(n).fill(.9), rng(12));
  assert.equal(simulate(), simulate());
  const constant = estimateEquity(hand, board.slice(0, length), n, Array(n).fill(1), () => 0, 4);
  assert.ok(constant >= 0 && constant <= 1);
 }
}
assert.throws(() => estimateEquity(['As', 'As'], [], 1));
assert.throws(() => estimateEquity(['As', 'Qx'], [], 1));
assert.throws(() => estimateEquity(hand, board, 9));
console.log('Equity tests passed: 15,000 random scorer comparisons, edge cases, 990-combo exact river, range and multiway checks.');
