const ranks = '23456789TJQKA';
const suits = 'shdc';
const categories = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
const streets = ['翻前', '翻牌', '转牌', '河牌'];
const BIG_BLIND = 2;
const START_STACK = 100 * BIG_BLIND;
const TABLE_SIZES = [2, 6, 9];
const profiles = [
 { name: '谨慎型', open: .68, call: .12, value: .76, bluff: .02, aggression: .34 },
 { name: '爱跟注', open: .37, call: -.18, value: .78, bluff: .015, aggression: .30 },
 { name: '均衡型', open: .54, call: .025, value: .62, bluff: .12, aggression: .66 },
 { name: '狂攻型', open: .29, call: -.08, value: .43, bluff: .42, aggression: .91 },
 { name: '松凶型', open: .44, call: .005, value: .52, bluff: .24, aggression: .80 }
];
const allCards = [...ranks].flatMap(rank => [...suits].map(suit => rank + suit));

function compare(a, b) {
 for (let i = 0; i < a.length; i++) {
  if (a[i] !== b[i]) return a[i] - b[i];
 }
 return 0;
}

function fiveCardRank(cards) {
 const values = cards.map(card => ranks.indexOf(card[0]) + 2).sort((a, b) => b - a);
 const counts = new Map();
 for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
 const groups = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
 const flush = cards.every(card => card[1] === cards[0][1]);
 const wheel = values.join(',') === '14,5,4,3,2';
 const straight = wheel ? 5 : counts.size === 5 && values[0] - values[4] === 4 ? values[0] : 0;
 if (flush && straight) return [8, straight];
 if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]];
 if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0]];
 if (flush) return [5, ...values];
 if (straight) return [4, straight];
 if (groups[0][1] === 3) return [3, ...groups.map(group => group[0])];
 if (groups[0][1] === 2) return [groups[1][1] === 2 ? 2 : 1, ...groups.map(group => group[0])];
 return [0, ...values];
}

function bestHand(cards) {
 let best = [-1];
 for (let first = 0; first < cards.length - 4; first++) {
  for (let second = first + 1; second < cards.length - 3; second++) {
   for (let third = second + 1; third < cards.length - 2; third++) {
    for (let fourth = third + 1; fourth < cards.length - 1; fourth++) {
     for (let fifth = fourth + 1; fifth < cards.length; fifth++) {
      const rank = fiveCardRank([cards[first], cards[second], cards[third], cards[fourth], cards[fifth]]);
      if (compare(rank, best) > 0) best = rank;
     }
    }
   }
  }
 }
 return best;
}

function newHand(seatCount, dealer, random = Math.random, profileOffset = 0, stacks = Array(seatCount).fill(START_STACK)) {
 if (!TABLE_SIZES.includes(seatCount) || !Number.isInteger(dealer) || dealer < 0 || dealer >= seatCount) throw Error('Invalid table');
 const deck = allCards.slice();
 for (let i = deck.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1));
  [deck[i], deck[j]] = [deck[j], deck[i]];
 }
 const funded = stacks.map((stack, id) => stack > 0 ? id : -1).filter(id => id >= 0);
 if (funded.length < 2 || !funded.includes(dealer) || !funded.includes(0)) throw Error('Table finished');
 const after = id => funded.find(next => next > id) ?? funded[0];
 const smallBlind = funded.length === 2 ? dealer : after(dealer);
 const bigBlind = after(smallBlind);
 const seats = stacks.map((stack, id) => {
  const bet = Math.min(stack, id === bigBlind ? BIG_BLIND : id === smallBlind ? 1 : 0);
  const profile = id ? profiles[(id - 1 + profileOffset) % profiles.length] : null;
  return { id, name: profile ? 'AI ' + id : '你', profile, cards: stack ? deck.splice(0, 2) : [],
   stack: stack - bet, bet, committed: bet, out: !stack, folded: !stack, pending: stack > bet, actedAt: null,
   lastAction: id === smallBlind ? '小盲' : id === bigBlind ? '大盲' : '', lastAmount: bet };
 });
 const table = {
  dealer, deck, seats, board: [], street: 0, turn: -1,
  opening: { smallBlind, bigBlind, posts: seats.map(seat => seat.bet) },
  noLimit: true, minRaise: BIG_BLIND, raises: 0, price: BIG_BLIND, pot: seats[smallBlind].bet + seats[bigBlind].bet, streetComplete: false, result: null, log: [],
  preflopEntered: false, heroPreflopActed: false,
  heroStats: { hands: 1, openOpportunities: 0, opens: 0, vpip: 0, pfr: 0, flops: 0, showdowns: 0, showdownWins: 0, showdownSplits: 0 }
 };
 setTurn(table, bigBlind);
 return table;
}

function choices(table) {
 if (table.result || table.streetComplete || table.turn < 0) return null;
 const seat = table.seats[table.turn];
 const opponents = table.seats.filter(other => other !== seat && !other.folded && other.stack > 0);
 const price = opponents.length ? table.price : Math.max(...table.seats.filter(other => !other.folded).map(other => other.bet));
 const toCall = Math.min(seat.stack, Math.max(0, price - seat.bet));
 const contestable = opponents.some(other => other.stack + other.bet > table.price);
 const callAllIn = toCall > 0 && toCall === seat.stack;
 if (!table.noLimit) {
  const increment = table.street < 2 ? 2 : 4;
  const raiseTo = table.price + increment;
  return { toCall, callAllIn, minTo: raiseTo, maxTo: raiseTo, recommended: raiseTo,
   canRaise: contestable && table.raises < 3 && seat.stack >= toCall + increment };
 }
 const maxTo = seat.bet + seat.stack;
 const minTo = Math.min(maxTo, table.price + table.minRaise);
 const reopened = seat.actedAt == null || table.price - seat.actedAt >= table.minRaise;
 const canRaise = contestable && maxTo > table.price && reopened;
 const suggested = table.street === 0
  ? (table.raises ? table.price * 3 : Math.round(2.5 * BIG_BLIND))
  : table.price + Math.round((table.pot + toCall) / 2);
 return { toCall, callAllIn, canRaise, minTo, maxTo, recommended: Math.min(maxTo, Math.max(minTo, suggested)) };
}

function setTurn(table, from) {
 const seats = table.seats;
 const able = seats.filter(seat => !seat.folded && seat.stack > 0);
 const maxLiveBet = Math.max(...seats.filter(seat => !seat.folded).map(seat => seat.bet));
 const eligible = seat => !seat.folded && seat.stack > 0 &&
  (able.length === 1 ? seat.bet < maxLiveBet : seat.pending);
 table.turn = -1;
 for (let offset = 1; offset <= seats.length; offset++) {
  const id = (from + offset) % seats.length;
  if (!eligible(seats[id])) continue;
  table.turn = id;
  break;
 }
 table.streetComplete = table.turn < 0;
}

function finish(table, live, scores) {
 const showdown = !!scores;
 const labels = {};
 const winners = new Set();
 const payouts = table.seats.map(() => 0);
 let heroWon = false;
 let heroSplit = false;
 if (showdown) {
  for (const seat of live) labels[seat.id] = categories[scores[seat.id][0]];
 }
 const levels = [...new Set(table.seats.map(seat => seat.committed).filter(Boolean))].sort((a, b) => a - b);
 let previous = 0;
 for (const level of levels) {
  const contributors = table.seats.filter(seat => seat.committed >= level);
  const portion = level - previous;
  previous = level;
  const eligible = live.filter(seat => seat.committed >= level);
  if (contributors.length === 1 || !eligible.length) {
   for (const seat of contributors) payouts[seat.id] += portion;
   continue;
  }
  let best = [-1];
  let paid = eligible;
  if (showdown) {
   paid = [];
   for (const seat of eligible) {
    const comparison = compare(scores[seat.id], best);
    if (comparison > 0) {
     best = scores[seat.id];
     paid = [seat];
    } else if (comparison === 0) paid.push(seat);
   }
  }
  paid.sort((a, b) => ((a.id - table.dealer - 1 + table.seats.length) % table.seats.length) -
   ((b.id - table.dealer - 1 + table.seats.length) % table.seats.length));
  const pot = portion * contributors.length;
  paid.forEach((seat, index) => {
   payouts[seat.id] += Math.floor(pot / paid.length) + (index < pot % paid.length ? 1 : 0);
   winners.add(seat.id);
  });
  if (paid.some(seat => seat.id === 0)) {
   if (paid.length === 1) heroWon = true;
   else heroSplit = true;
  }
 }
 table.seats.forEach(seat => { seat.stack += payouts[seat.id]; });
 if (!winners.size) for (const seat of live) winners.add(seat.id);
 const stats = table.heroStats;
 if (showdown && !table.seats[0].folded) {
  stats.showdowns = 1;
  stats.showdownWins = Number(heroWon);
  stats.showdownSplits = Number(!heroWon && heroSplit);
 }
 table.result = { winners: [...winners], showdown, labels, payouts, heroWon, heroSplit };
 table.turn = -1;
}

function play(table, action, target) {
 const options = choices(table);
 if (!options) return;
 const { toCall, canRaise, minTo, maxTo, recommended } = options;
 const seat = table.seats[table.turn];
 const folding = action === 'fold' && toCall > 0;
 const raising = action === 'raise' && canRaise;
 if (!folding && !raising && action !== 'call') return;
 const raiseTo = target ?? recommended;
 if (raising && (!Number.isSafeInteger(raiseTo) || raiseTo < minTo || raiseTo > maxTo)) return;
 const paid = folding ? 0 : raising ? raiseTo - seat.bet : toCall;
 if (table.street === 0) {
  if (seat.id === 0) {
   const stats = table.heroStats;
   if (!table.heroPreflopActed && !table.preflopEntered) {
    stats.openOpportunities = 1;
    stats.opens = Number(raising);
   }
   table.heroPreflopActed = true;
   if (paid > 0) stats.vpip = 1;
   if (raising) stats.pfr = 1;
  }
  if (paid > 0) table.preflopEntered = true;
 }
 if (folding) {
  seat.folded = true;
  seat.lastAction = '弃牌';
  seat.lastAmount = 0;
 } else {
  seat.bet += paid;
  seat.committed += paid;
  seat.stack -= paid;
  table.pot += paid;
  seat.lastAction = raising ? (table.price ? '加注到' : '下注') : toCall ? '跟注' : '过牌';
  seat.lastAmount = raising ? seat.bet : toCall;
  if (!seat.stack) seat.lastAction = '全下';
  if (raising) {
   const increment = seat.bet - table.price;
   if (table.noLimit && increment >= table.minRaise) table.minRaise = increment;
   table.price = seat.bet;
   table.raises++;
   for (const other of table.seats) {
    other.pending = !other.folded && other.stack > 0 && other.bet < table.price;
   }
  }
 }
 seat.pending = false;
 seat.actedAt = table.price;
 const actionText = seat.lastAction === '全下' ? (raising ? '全下加注到' : '全下跟注') : seat.lastAction;
 table.log.push({ text: seat.name + ' ' + actionText, amount: seat.lastAmount, paid, pot: table.pot });
 const live = table.seats.filter(item => !item.folded);
 if (live.length === 1) {
  finish(table, live);
  return;
 }
 setTurn(table, seat.id);
}

function advanceStreet(table) {
 if (!table.streetComplete || table.result) return;
 if (table.street === 3) {
  const live = table.seats.filter(seat => !seat.folded);
  const scores = Object.fromEntries(live.map(seat => [seat.id, bestHand(table.board.concat(seat.cards))]));
  finish(table, live, scores);
  return;
 }
 table.street++;
 if (table.street === 1 && !table.seats[0].folded) table.heroStats.flops = 1;
 table.board.push(...table.deck.splice(0, table.street === 1 ? 3 : 1));
 table.log.push({ text: streets[table.street], street: table.street, pot: table.pot });
 table.price = 0;
 table.minRaise = BIG_BLIND;
 table.raises = 0;
 table.streetComplete = false;
 for (const seat of table.seats) {
  seat.bet = 0;
  seat.actedAt = null;
  seat.pending = !seat.folded && seat.stack > 0;
  if (!seat.folded && seat.stack) seat.lastAction = '';
  seat.lastAmount = 0;
 }
 setTurn(table, table.dealer);
}

function preflopStrength(cards) {
 const [first, second] = cards;
 const high = Math.max(ranks.indexOf(first[0]), ranks.indexOf(second[0]));
 const low = Math.min(ranks.indexOf(first[0]), ranks.indexOf(second[0]));
 if (high === low) return .59 + high * .032;
 const suited = first[1] === second[1] ? .085 : 0;
 const connected = high - low <= 2 ? .07 : 0;
 return .14 + high * .034 + low * .022 + suited + connected;
}

function estimatedEquity(cards, board, opponents, random) {
 const visible = new Set(cards.concat(board));
 const unseen = allCards.filter(card => !visible.has(card));
 const missing = 5 - board.length;
 const sampleSize = 32;
 let share = 0;
 for (let sample = 0; sample < sampleSize; sample++) {
  const pool = unseen.slice();
  const needed = missing + opponents * 2;
  for (let i = 0; i < needed; i++) {
   const j = i + Math.floor(random() * (pool.length - i));
   [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const runout = board.concat(pool.slice(0, missing));
  const ownRank = bestHand(cards.concat(runout));
  let ties = 1;
  for (let i = missing; i < needed; i += 2) {
   const comparison = compare(ownRank, bestHand(runout.concat(pool[i], pool[i + 1])));
   if (comparison < 0) {
    ties = 0;
    break;
   }
   if (comparison === 0) ties++;
  }
  if (ties) share += 1 / ties;
 }
 return share / sampleSize;
}

function aiAction(table, random = Math.random) {
 const { toCall, canRaise } = choices(table);
 const { cards, profile } = table.seats[table.turn];
 const opponents = table.seats.filter(seat => !seat.folded).length - 1;
 const roll = random();
 const price = toCall / (table.pot + toCall);
 const actingAfter = table.seats.filter(seat => seat.id !== table.turn && !seat.folded && seat.pending).length;
 const positionPenalty = Math.min(.12, actingAfter * .02);
 const pressure = table.raises * .04;

 if (table.street === 0) {
  const strength = preflopStrength(cards);
  const threshold = profile.open + positionPenalty;
  if (canRaise && strength > threshold + pressure && roll < profile.aggression) return 'raise';
  if (canRaise && strength > .28 && roll < profile.bluff / (1 + opponents * .35 + table.raises)) return 'raise';
  if (toCall && strength < threshold - .15 + profile.call + price * .28 + pressure) return 'fold';
  return 'call';
 }

 const equity = estimatedEquity(cards, table.board, opponents, random);
 const fairShare = 1 / (1 + opponents);
 const margin = equity - fairShare;
 const valueMargin = (profile.value - .5) * .55 + pressure + positionPenalty * .5;
 if (canRaise && margin > valueMargin && equity > price && roll < profile.aggression) return 'raise';
 const bluffRate = profile.bluff / (1 + (opponents - 1) * .65 + table.raises * 1.3);
 if (canRaise && margin <= valueMargin && roll < bluffRate && (!toCall || profile.aggression > .75)) return 'raise';
 if (toCall && equity < Math.max(.025, price + profile.call * .48 + pressure + positionPenalty * .22)) return 'fold';
 return 'call';
}

module.exports = { newHand, choices, play, advanceStreet, aiAction, bestHand, streets, TABLE_SIZES, BIG_BLIND, START_STACK };
