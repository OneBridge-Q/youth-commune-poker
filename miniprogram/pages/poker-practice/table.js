const ranks = '23456789TJQKA';
const suits = 'shdc';
const categories = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
const streets = ['翻前', '翻牌', '转牌', '河牌'];
const names = ['你', 'AI'];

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

function newHand(dealer, random = Math.random) {
 const deck = [...ranks].flatMap(rank => [...suits].map(suit => rank + suit));
 for (let i = deck.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1));
  [deck[i], deck[j]] = [deck[j], deck[i]];
 }
 const cards = [deck.splice(0, 2), deck.splice(0, 2)];
 return {
  dealer, deck, cards, board: [], street: 0, turn: dealer, remaining: 2, raises: 0,
  bets: dealer === 0 ? [1, 2] : [2, 1], pot: 3, result: null, log: []
 };
}

function choices(table) {
 if (table.result) return null;
 const toCall = table.bets[1 - table.turn] - table.bets[table.turn];
 return { toCall, raiseBy: table.street < 2 ? 2 : 4, canRaise: table.raises < 3 };
}

function play(table, action) {
 const options = choices(table);
 if (!options) return;
 const { toCall, raiseBy, canRaise } = options;
 const player = table.turn;
 if (action === 'fold' && toCall > 0) {
  table.log.push(names[player] + '弃牌');
  table.result = { winner: 1 - player, showdown: false, labels: [] };
  return;
 }
 if (action !== 'call' && !(action === 'raise' && canRaise)) return;

 const raising = action === 'raise';
 const paid = toCall + (raising ? raiseBy : 0);
 table.bets[player] += paid;
 table.pot += paid;
 table.log.push(names[player] + (raising ? (toCall ? '加注到 ' : '下注 ') + table.bets[player] : toCall ? '跟注 ' + toCall : '过牌'));
 if (raising) {
  table.raises++;
  table.remaining = 1;
 } else {
  table.remaining--;
 }
 if (table.remaining > 0) {
  table.turn = 1 - player;
  return;
 }

 if (table.street === 3) {
  const scores = table.cards.map(cards => bestHand(table.board.concat(cards)));
  const result = compare(scores[0], scores[1]);
  table.result = { winner: result === 0 ? null : result > 0 ? 0 : 1, showdown: true, labels: scores.map(score => categories[score[0]]) };
  return;
 }
 table.street++;
 table.board.push(...table.deck.splice(0, table.street === 1 ? 3 : 1));
 table.log.push(streets[table.street]);
 table.bets = [0, 0];
 table.raises = 0;
 table.remaining = 2;
 table.turn = 1 - table.dealer;
}

function aiAction(table, random = Math.random) {
 const { toCall, canRaise } = choices(table);
 const [first, second] = table.cards[1];
 const high = Math.max(ranks.indexOf(first[0]), ranks.indexOf(second[0]));
 const low = Math.min(ranks.indexOf(first[0]), ranks.indexOf(second[0]));
 let strength;
 if (table.street === 0) {
  strength = high === low ? .65 + high * .025 : (high + low) / 36 + (first[1] === second[1] ? .12 : 0);
 } else {
  const [category] = bestHand(table.board.concat(table.cards[1]));
  const [boardCategory] = table.board.length === 5 ? bestHand(table.board) : [-1];
  strength = category > boardCategory ? [.16, .46, .66, .76, .84, .90, .94, .98, 1][category] : .23;
 }
 const roll = random();
 if (canRaise && roll < Math.max(.06, (strength - .45) * .9)) return 'raise';
 if (toCall && roll > Math.min(.98, .36 + strength + (toCall / (table.pot + toCall) < .2 ? .18 : 0))) return 'fold';
 return 'call';
}

module.exports = { newHand, choices, play, aiAction, bestHand, streets };
