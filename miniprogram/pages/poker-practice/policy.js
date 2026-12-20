// Offline, on-device inference. The only private input is the acting hand.
const weights = require('./policy-weights');
const { startingEquity } = require('./starting-equity');
const { estimateEquity, riverStatus } = require('./equity');
const VERSION = '策略网络 v1';
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// Style adjusts the mix at the output. No style chooses cards or sets a win rate.
// [tendency to fold, raise frequency, preference for larger sizes]
const styles = {
 '谨慎型': [1.55, .7, .86], '爱跟注': [.6, .48, .75], '均衡型': [1, 1, 1],
 '狂攻型': [.82, 1.65, 1.35], '松凶型': [.67, 1.28, 1.1]
};

function infer(input) {
 let layer = input;
 for (let k = 0; k < weights.length; k += 2) {
  const next = weights[k+1].slice();
  for (let i = 0; i < layer.length; i++) {
   const row = weights[k][i], value = layer[i];
   if (value) for (let j = 0; j < row.length; j++) next[j] += row[j] * value;
  }
  layer = k === 4 ? next : next.map(x => Math.max(0, x));
 }
 const peak = Math.max(...layer);
 return layer.map(x => Math.exp((x - peak) / 1.18));
}

// Percentile of a holding, weighted by its actual combo count. Convert its
// rank to the same strongest-rival abstraction as the training payoff matrix.
const preflop = [];
function openingStrength(cards, n) {
 if (!preflop[n]) {
  const ranks = '23456789TJQKA';
  const sorted = [];
  for (const a of ranks) for (const b of ranks) {
   const suited = ranks.indexOf(a) > ranks.indexOf(b);
   sorted.push({ equity: startingEquity([a+'s', b+(suited?'s':'h')], n),
    count: a===b ? 6 : suited ? 4 : 12 });
  }
  sorted.sort((a,b) => a.equity-b.equity);
  let below = 0;
  const table = new Map();
  for (const item of sorted) {
   const x = (below + item.count/2) / 1326;
   let total = 0;
   for (let i = 0; i < 41; i++) {
    const rival = Math.pow((i+.5)/41, 1/n);
    total += 1 / (1 + Math.exp((rival-x)/.225));
   }
   table.set(item.equity,total/41);
   below += item.count;
  }
  preflop[n] = table;
 }
 return preflop[n].get(startingEquity(cards,n));
}

// Only public actions. Old saves may have human-readable labels only.
function history(log, rivals, street) {
 let round = 0, raises = 0, pressure = 0;
 const hints = Object.create(null);
 for (const event of log) {
  if (event.street) { round = event.street; continue; }
  const id = event.actor ?? rivals.find(r => event.text.startsWith(r.name+' '))?.id;
  const raised = event.action ? event.action === 'raise' : /加注到|下注/.test(event.text);
  if (!round && raised) raises++;
  if (!rivals.some(r => r.id === id)) continue;
  if (!round) {
   const size = event.paid / Math.max(1,event.pot-event.paid);
   if (raised) hints[id] = clamp(.25 + .23*(raises-1) + .14*Math.log1p(size), .25, .95);
   else if (event.paid) hints[id] = Math.max(hints[id] || 0, raises ? .32 : .11);
  } else if (raised) {
   const fraction = event.paid / Math.max(1,event.pot-event.paid);
   pressure += (.16 + .38*Math.log1p(fraction)) * (round === street ? 1 : .65);
  }
 }
 return { raises, ranges: rivals.map(r => hints[r.id] || 0), pressure: Math.min(1.8,pressure) };
}

function texture(board) {
 if (!board.length) return .5;
 const suits = {}, ranks = new Set();
 for (const c of board) {
  suits[c[1]] = (suits[c[1]] || 0)+1;
  const r = '23456789TJQKA'.indexOf(c[0])+2;
  ranks.add(r);
  if (r === 14) ranks.add(1);
 }
 let run = 0;
 for (let i = 1; i <= 10; i++) {
  let count = 0;
  for (let j = i; j < i+5; j++) if (ranks.has(j)) count++;
  run = Math.max(run,count);
 }
 return Math.min(1, .22*(Math.max(...Object.values(suits))-1)+.21*(run-1));
}

// Price only the chips this seat can recover. Other players who have not
// called a shove contest their current contribution, not the entire new pot.
// This estimates a call at current commitments, without predicting overcalls.
function callReturn(view, ranges, random) {
 const { cards, board, contributions, rivals } = view;
 const levels = [...new Set(contributions.filter(Boolean))].sort((a,b) => a-b);
 let previous = 0, expected = 0;
 for (const level of levels) {
  const chips = (level - previous) * contributions.filter(c => c >= level).length;
  const hints = ranges.filter((_, i) => rivals[i].committed >= level);
  previous = level;
  const equity = hints.length ? estimateEquity(cards,board,hints.length,hints,random,1024) : 1;
  expected += equity * chips;
 }
 return expected;
}

function decide(view, options, random) {
 const { cards, board, street, rivals, seat, log, price, pot } = view;
 const { toCall, canRaise, minTo, maxTo } = options;
 const n = rivals.length;
 const { raises, ranges, pressure } = history(log,rivals,street);
 const effective = Math.min(seat.stack+seat.bet, Math.max(...rivals.map(r => r.stack+r.bet)));
 const spr = Math.max(0, effective-price) / (pot+toCall);
 const cost = toCall / (pot+toCall);
 const position = rivals.filter(r => r.pending).length/n;
 const wet = texture(board);
 const { unbeatable, boardPlays } = riverStatus(cards,board);
 if (boardPlays || (!canRaise && (!toCall || unbeatable))) return { action:'call' };
 // All-in and almost all-in decisions have little or no fold equity.
 if (toCall && (!canRaise || spr < .04)) {
  const expected = callReturn(view, ranges, random);
  return { action: unbeatable || expected >= toCall-1e-8 ? 'call' : 'fold' };
 }
 const hasRange = ranges.some(x => x>0);
 const pre = street === 0;
 const raw = pre && !hasRange ? startingEquity(cards,n) :
  estimateEquity(cards,board,n,ranges,random,pre ? 640 : 384);
 let eq;
 if (pre) {
  const base = startingEquity(cards,n);
  const adjusted = openingStrength(cards,n);
  // A range-conditioned estimate is noisier in large fields. Shrink
  // the relative adjustment toward the simulation prior as the field grows.
  const change = hasRange ? clamp(raw/base,.35,1.08) - 1 : 0;
  eq = adjusted * (1 + change / Math.sqrt(n));
  // The initial percentile includes all starting hands. After a re-raise,
  // resolve it against the new range: many high-percentile hands that looked
  // strong enough to open can no longer raise profitably against that range.
  if (raises) {
   const intensity = Math.min(1, .22 * raises + .18 * Math.log1p(price/5));
   const prior = Math.max(...ranges);
   const vsRaiser = n === 1 ? raw : estimateEquity(cards,board,1,[prior],random,512);
   const danger = clamp((.58-vsRaiser)*2.6,0,1);
   eq *= 1 - .58 * danger * intensity;
  }
 } else {
  eq = raw / (raw + (1-raw)*Math.exp(pressure));
 }
 eq = clamp(eq,0,1);
 const mix = infer([eq, Math.sqrt(eq), eq-cost, 2*cost, Number(toCall>0),
  Math.log1p(clamp(spr,.083,40))/4, 1/n, position, wet,
  ...[0,1,2,3].map(i => Number(street===i))]);
 const [fold,raise,size] = styles[seat.profile?.name] || styles['均衡型'];
 mix[0] *= toCall && !unbeatable && raw<1-1e-8 ? fold : 0;
 // Do not try to bluff a player already all-in. Its share is not foldable.
 const protectedPot = rivals.some(r => !r.stack);
 const bluff = eq < cost || eq < .45/(n+1);
 // Small stacks and previous raises limit the chance of winning a bluff.
 const leverage = Math.min(1, spr / 1.4);
 const bluffScale = protectedPot ? 0 : leverage / (1 + (pre ? raises*raises : pressure));
 const raiseWeight = raise * (bluff ? bluffScale : 1);
 const sizes = pre ? [.5,.75,1.05] : [.33,.68,1.10];
 const moves = [{action:'fold'}, {action:'call'}];
 for (let i = 0; i < sizes.length; i++) {
  const suggested = price + Math.round((pot+toCall)*sizes[i]);
  const target = clamp(Math.min(effective,suggested),minTo,maxTo);
  moves.push({action:'raise',target});
  mix[i+2] *= canRaise ? raiseWeight * Math.pow(size,i-1) : 0;
 }
 let draw = random() * mix.reduce((a,b) => a+b,0);
 for (let i = 0; i < mix.length; i++) {
  draw -= mix[i];
  if (draw<0) return moves[i];
 }
 return {action:'call'};
}

module.exports = { decide, VERSION };
