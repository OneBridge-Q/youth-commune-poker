const ranks = '23456789TJQKA';
const suits = 'shdc';
const categories = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
const streets = ['翻前', '翻牌', '转牌', '河牌'];
const START_STACK = 100;
const TABLE_SIZES = [2, 6, 9];
const seatName = seat => seat === 0 ? '你' : 'AI ' + seat;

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

function newHand(seatCount, dealer, random = Math.random) {
 if (!TABLE_SIZES.includes(seatCount) || !Number.isInteger(dealer) || dealer < 0 || dealer >= seatCount) throw Error('Invalid table');
 const deck = [...ranks].flatMap(rank => [...suits].map(suit => rank + suit));
 for (let i = deck.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1));
  [deck[i], deck[j]] = [deck[j], deck[i]];
 }
 const smallBlind = seatCount === 2 ? dealer : (dealer + 1) % seatCount;
 const bigBlind = (smallBlind + 1) % seatCount;
 const seats = Array.from({ length: seatCount }, (_, id) => {
  const bet = id === bigBlind ? 2 : id === smallBlind ? 1 : 0;
  return { id, name: seatName(id), cards: deck.splice(0, 2), stack: START_STACK - bet, bet,
   folded: false, pending: true, lastAction: bet ? (bet === 1 ? '小盲 1' : '大盲 2') : '' };
 });
 return {
  dealer, deck, seats, board: [], street: 0, turn: (bigBlind + 1) % seatCount,
  raises: 0, price: 2, pot: 3, streetComplete: false, result: null, log: []
 };
}

function choices(table) {
 if (table.result || table.streetComplete) return null;
 const seat = table.seats[table.turn];
 const toCall = table.price - seat.bet;
 return { toCall, raiseBy: table.street < 2 ? 2 : 4, canRaise: table.raises < 3 };
}

function nextPending(seats, from) {
 for (let offset = 1; offset <= seats.length; offset++) {
  const index = (from + offset) % seats.length;
  if (!seats[index].folded && seats[index].pending) return index;
 }
 return -1;
}

function finish(table, winners, showdown, labels = {}) {
 const share = Math.floor(table.pot / winners.length);
 let extra = table.pot % winners.length;
 for (let offset = 1; offset <= table.seats.length; offset++) {
  const seat = table.seats[(table.dealer + offset) % table.seats.length];
  if (winners.includes(seat.id)) {
   seat.stack += share + (extra > 0 ? 1 : 0);
   extra--;
  }
 }
 table.result = { winners, showdown, labels };
 table.turn = -1;
}

function play(table, action) {
 const options = choices(table);
 if (!options) return;
 const { toCall, raiseBy, canRaise } = options;
 const seat = table.seats[table.turn];
 if (action === 'fold' && toCall > 0) {
  seat.folded = true;
  seat.lastAction = '弃牌';
 } else {
  const raising = action === 'raise' && canRaise;
  if (!raising && action !== 'call') return;
  const paid = toCall + (raising ? raiseBy : 0);
  seat.bet += paid;
  seat.stack -= paid;
  table.pot += paid;
  seat.lastAction = raising ? (table.price ? '加注到 ' : '下注 ') + seat.bet : toCall ? '跟注 ' + toCall : '过牌';
  if (raising) {
   table.price = seat.bet;
   table.raises++;
   for (const other of table.seats) other.pending = !other.folded;
  }
 }
 seat.pending = false;
 table.log.push(seat.name + ' ' + seat.lastAction);
 const live = table.seats.filter(item => !item.folded);
 if (live.length === 1) {
  finish(table, [live[0].id], false);
  return;
 }
 table.turn = nextPending(table.seats, seat.id);
 table.streetComplete = table.turn < 0;
}

function advanceStreet(table) {
 if (!table.streetComplete || table.result) return;
 if (table.street === 3) {
  const live = table.seats.filter(seat => !seat.folded);
  const labels = {};
  let best = [-1];
  let winners = [];
  for (const seat of live) {
   const score = bestHand(table.board.concat(seat.cards));
   labels[seat.id] = categories[score[0]];
   const outcome = compare(score, best);
   if (outcome > 0) {
    best = score;
    winners = [seat.id];
   } else if (outcome === 0) {
    winners.push(seat.id);
   }
  }
  finish(table, winners, true, labels);
  return;
 }
 table.street++;
 table.board.push(...table.deck.splice(0, table.street === 1 ? 3 : 1));
 table.log.push(streets[table.street]);
 table.price = 0;
 table.raises = 0;
 table.streetComplete = false;
 for (const seat of table.seats) {
  seat.bet = 0;
  seat.pending = !seat.folded;
  if (!seat.folded) seat.lastAction = '';
 }
 table.turn = nextPending(table.seats, table.dealer);
}

function aiAction(table, random = Math.random) {
 const { toCall, canRaise } = choices(table);
 const cards = table.seats[table.turn].cards;
 const [first, second] = cards;
 const high = Math.max(ranks.indexOf(first[0]), ranks.indexOf(second[0]));
 const low = Math.min(ranks.indexOf(first[0]), ranks.indexOf(second[0]));
 const opponents = table.seats.filter(seat => !seat.folded).length - 1;
 let strength;
 if (table.street === 0) {
  strength = high === low ? .65 + high * .025 : (high + low) / 36 + (first[1] === second[1] ? .12 : 0);
 } else {
  const [category] = bestHand(table.board.concat(cards));
  const [boardCategory] = table.board.length === 5 ? bestHand(table.board) : [-1];
  strength = category > boardCategory ? [.16, .46, .66, .76, .84, .90, .94, .98, 1][category] : .23;
 }
 strength -= Math.min(.18, (opponents - 1) * .035);
 const roll = random();
 if (canRaise && roll < Math.max(.045, (strength - .45) * .9)) return 'raise';
 if (toCall && roll > Math.min(.98, .34 + strength + (toCall / (table.pot + toCall) < .2 ? .12 : 0))) return 'fold';
 return 'call';
}

module.exports = { newHand, choices, play, advanceStreet, aiAction, bestHand, streets, TABLE_SIZES };
