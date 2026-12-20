// Run from the repository root:
//   node scripts/benchmark-poker-policy.cjs 2000 [path/to/baseline-table.js] [seed]
// Each policy sees the same deals, positions and fresh 100 BB stacks.
// Seat 0 is a fixed test strategy, not a human player or skill benchmark.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const path = require('node:path');
const current = require('../miniprogram/pages/poker-practice/table');
assert.equal(typeof current.aiDecision, 'function', 'Current engine must expose aiDecision()');
const [count = '2000', baselinePath, seedArg = '20261220'] = process.argv.slice(2);
const hands = Number(count), seed = Number(seedArg);
assert(Number.isSafeInteger(hands) && hands > 0 && hands % 10 === 0, 'Use a positive multiple of 10 hands');
assert(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'Use a uint32 seed');
const engines = { current };
if (baselinePath) engines.baseline = require(path.resolve(baselinePath));

// Independent 32-bit PRNG streams for shuffling and decision sampling.
// Reset per hand so different action lengths never change a later deal.
function rng(initial) {
 let state = initial >>> 0;
 return () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let x = Math.imul(state ^ (state >>> 15), 1 | state);
  x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
 };
}

const round = x => Number(x.toFixed(4));
const pct = (n, total) => round(100 * n / total);
const tally = () => ({ fold: 0, call: 0, raise: 0 });
function emptyStats() {
 return {
  firstSB: tally(), firstBB: tally(), ms: [], aiRaises: 0,
  resultsBB: [], wins: 0, splits: 0, showdowns: 0
 };
}

function runHand(engine, table, strategy, actionSeed, stats) {
 const random = rng(actionSeed);
 let first = true, steps = 0;
 while (!table.result) {
  assert(++steps < 500, 'Action did not settle');
  if (table.streetComplete) {
   engine.advanceStreet(table);
   continue;
  }
  const options = engine.choices(table);
  let action = 'call', target;
  if (table.turn === 0) {
   // Also min-raise after an AI limp. No re-raises or postflop bets.
   if (strategy === 'minOpen' && !table.street && !table.raises && options.canRaise) {
    action = 'raise';
    target = options.minTo;
   }
  } else {
   const start = performance.now();
   if (engine.aiDecision) ({ action, target } = engine.aiDecision(table, random));
   else action = engine.aiAction(table, random);
   stats.ms.push(performance.now() - start);
   if (first) {
    assert.equal(table.street, 0);
    stats[table.dealer === 1 ? 'firstSB' : 'firstBB'][action]++;
    first = false;
   }
   if (action === 'raise') stats.aiRaises++;
  }
  const before = table.log.length;
  engine.play(table, action, target);
  assert.equal(table.log.length, before + 1, 'Invalid action');
 }
 const [hero, bot] = table.seats;
 assert.equal(hero.stack + bot.stack, 2 * engine.START_STACK);
 stats.resultsBB.push((hero.stack - engine.START_STACK) / engine.BIG_BLIND);
 stats.wins += Number(hero.stack > engine.START_STACK);
 stats.splits += Number(hero.stack === engine.START_STACK);
 stats.showdowns += Number(table.result.showdown);
}

function mean(values) {
 return values.reduce((sum, value) => sum + value, 0) / values.length;
}
function interval(values) {
 const avg = mean(values);
 const error = Math.sqrt(values.reduce((sum, x) => sum + (x - avg) ** 2, 0) /
  ((values.length - 1) * values.length));
 return { mean: round(100 * avg), approx95: [round(100 * (avg - 1.96 * error)), round(100 * (avg + 1.96 * error))] };
}

function summary(stats, strategy) {
 const { firstSB, firstBB, ms, resultsBB, wins, splits, showdowns } = stats;
 ms.sort((a, b) => a - b);
 const first = (counts, passive) => {
  const n = Object.values(counts).reduce((sum, x) => sum + x, 0);
  return { hands: n, fold: pct(counts.fold, n), [passive]: pct(counts.call, n), raise: pct(counts.raise, n) };
 };
 return {
  seat0WinPct: pct(wins, hands), splitPct: pct(splits, hands),
  showdownPct: pct(showdowns, hands), seat0BBPer100: interval(resultsBB),
  aiFirstActionPct: { smallBlind: first(firstSB, 'limp'), bigBlind: first(firstBB, strategy === 'minOpen' ? 'call' : 'check') },
  aiRaisePct: pct(stats.aiRaises, ms.length),
  aiDecisionMs: { count: ms.length, mean: round(mean(ms)), p95: round(ms[Math.ceil(ms.length * .95) - 1]) }
 };
}

function benchmark(strategy) {
 const results = Object.fromEntries(Object.keys(engines).map(key => [key, emptyStats()]));
 const stream = rng(seed);
 for (let i = 0; i < hands; i++) {
  const dealSeed = stream() * 4294967296, actionSeed = stream() * 4294967296;
  let deal;
  for (const [key, engine] of Object.entries(engines)) {
   const table = engine.newHand(2, i % 2, rng(dealSeed), i % 5);
   const signature = JSON.stringify([table.seats.map(s => s.cards), table.deck,
    table.dealer, table.seats[1].profile.name, engine.BIG_BLIND, engine.START_STACK]);
   if (deal) assert.equal(signature, deal, 'Mismatched deals, profiles or stakes');
   else deal = signature;
   runHand(engine, table, strategy, actionSeed, results[key]);
  }
 }
 const report = { strategy, hands, seed };
 for (const [key, stats] of Object.entries(results)) report[key] = summary(stats, strategy);
 if (results.baseline) {
  const changes = results.current.resultsBB.map((x, i) => x - results.baseline.resultsBB[i]);
  report.seat0BBPer100Change = interval(changes);
 }
 console.log(JSON.stringify(report));
}

benchmark('checkCall');
benchmark('minOpen');
