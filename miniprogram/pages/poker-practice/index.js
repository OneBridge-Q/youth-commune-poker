const { newHand, choices, play, advanceStreet, aiAction, streets, TABLE_SIZES, BIG_BLIND, START_STACK } = require('./table');

const symbols = { s: '♠', h: '♥', d: '♦', c: '♣' };
const layouts = {
 2: [[50, 84], [50, 15]],
 6: [[50, 84], [15, 68], [15, 29], [50, 12], [85, 29], [85, 68]],
 9: [[50, 84], [18, 75], [12, 55], [12, 32], [29, 13], [71, 13], [88, 32], [88, 55], [82, 75]]
};
const deckPosition = [50, 32];
const UNIT_KEY = 'pokerPractice:unit';
const STATS_KEY = 'pokerPractice:stats:v1';
const POINTS_PER_BB = 20;

function readLocal(key) {
 try { return wx.getStorageSync(key); } catch (error) { return null; }
}

function saveLocal(key, value) {
 try { wx.setStorageSync(key, value); } catch (error) { /* Keep this session usable if storage is full. */ }
}

function amount(value, unit) {
 const bb = value / BIG_BLIND;
 return unit === 'points' ? bb * POINTS_PER_BB + '分' : bb + 'BB';
}

function statsView(stats = {}) {
 const {
  hands = 0, openOpportunities = 0, opens = 0, vpip = 0, pfr = 0, flops = 0,
  showdowns = 0, showdownWins = 0, showdownSplits = 0
 } = stats;
 const row = (label, total, count, base) => ({
  label, rate: count ? (100 * total / count).toFixed(1) + '%' : '—',
  detail: total + ' / ' + count + ' ' + base
 });
 return {
  hands, showdownSplits,
  rows: [
   row('开池率 · RFI', opens, openOpportunities, '次机会'),
   row('翻前加注率 · PFR', pfr, hands, '手'),
   row('自愿入池率 · VPIP', vpip, hands, '手'),
   row('摊牌胜率 · W$SD', showdownWins, showdowns, '次摊牌'),
   row('摊牌率 · WTSD', showdowns, flops, '次看翻牌')
  ]
 };
}


function cardView(card, delay = 0) {
 return { id: card, rank: card[0] === 'T' ? '10' : card[0], suit: symbols[card[1]], red: 'hd'.includes(card[1]), delay };
}

function betPosition(seat, size) {
 if (seat === 0) return [64, 74];
 const [x, y] = layouts[size][seat];
 const towardCenter = y + (49 - y) * .32;
 const betY = towardCenter > 43 && towardCenter < 57 ? (y > 49 ? 61 : 39) : towardCenter;
 return [x + (50 - x) * .38, betY];
}

function flight(id, from, to, delay = 0) {
 return { id, style: 'left:' + from[0] + '%;top:' + from[1] + '%;--end-x:' +
  to[0] + '%;--end-y:' + to[1] + '%;animation-delay:' + delay + 'ms' };
}

Page({
 data: { labels: ['双人桌', '6 人桌', '9 人桌'], tableIndex: 0, handNumber: 0, wins: 0, losses: 0, ties: 0, flights: [], historyOpen: false, unit: 'bb' },
 onLoad() {
  const stored = readLocal(STATS_KEY);
  this.stats = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  this.setData({ unit: readLocal(UNIT_KEY) === 'points' ? 'points' : 'bb' });
  this.nextHand();
 },
 onShow() {
  if (this.table && !this.timer) this.render();
 },
 onHide() {
  clearTimeout(this.timer);
  this.timer = null;
  this.dealing = false;
  this.sweeping = false;
  this.setData({ flights: [] });
 },
 onUnload() { clearTimeout(this.timer); },

 wait(handler, delay) {
  clearTimeout(this.timer);
  this.timer = setTimeout(() => {
   this.timer = null;
   handler();
  }, delay);
 },

 async changeTable(event) {
  const tableIndex = Number(event.detail.value);
  if (!TABLE_SIZES[tableIndex] || tableIndex === this.data.tableIndex || this.changingTable) return;
  this.changingTable = true;
  clearTimeout(this.timer);
  this.timer = null;
  let switched = false;
  try {
   if (this.table && !this.table.result) {
    const { confirm } = await wx.showModal({ title: '切换桌型', content: '当前手牌会结束，换桌后从第一手开始。', confirmText: '换桌' });
    if (!confirm) return;
   }
   this.table = null;
   this.setData({ tableIndex, handNumber: 0, wins: 0, losses: 0, ties: 0 });
   switched = true;
  } catch (error) {
   wx.showToast({ title: '换桌失败', icon: 'none' });
  } finally {
   this.changingTable = false;
   this.dealing = false;
   this.sweeping = false;
   this.setData({ flights: [] });
   if (switched) this.nextHand();
   else if (this.table) this.render();
  }
 },

 nextHand() {
  if (this.changingTable || (this.table && !this.table.result)) return;
  const handNumber = this.data.handNumber + 1;
  const size = TABLE_SIZES[this.data.tableIndex];
  this.table = newHand(size, (handNumber - 1) % size, Math.random, size === 2 ? (handNumber - 1) % 5 : 0);
  const flights = [];
  this.holeDelays = new Array(size);
  for (let card = 0; card < 2; card++) {
   for (let offset = 1; offset <= size; offset++) {
    const id = (this.table.dealer + offset) % size;
    const delay = 54 * (card * size + offset - 1);
    const [x, y] = layouts[size][id];
    flights.push({ ...flight('hole-' + card + '-' + id, deckPosition, [x, y - (id === 0 ? 9 : 0)], delay), kind: 'card' });
    if (card === 1) this.holeDelays[id] = delay + 250;
   }
  }
  this.boardDelays = [];
  this.setData({ handNumber, flights, stats: statsView(this.stats[size]) });
  this.dealFor(flights.length * 54 + 280);
 },

 dealFor(duration) {
  this.dealing = true;
  this.render();
  this.wait(() => {
   this.dealing = false;
   this.setData({ flights: [] });
   this.render();
  }, duration);
 },

 act(event) {
  if (this.changingTable || this.dealing || this.sweeping || !this.table || this.table.turn !== 0 || !choices(this.table)) return;
  this.move(event.currentTarget.dataset.action);
 },

 move(action) {
  const table = this.table;
  const seat = table.seats[table.turn];
  const oldBet = seat.bet;
  play(table, action);
  const size = table.seats.length;
  const flights = seat.bet > oldBet
   ? [{ ...flight('bet-' + table.log.length, layouts[size][seat.id], betPosition(seat.id, size)), kind: 'chip' }]
   : [];
  this.setData({ flights });
  this.recordResult();
  this.render();
 },

 recordResult() {
  const result = this.table.result;
  if (!result || this.scoredTable === this.table) return;
  this.scoredTable = this.table;
  const key = !result.winners.includes(0) ? 'losses' : result.winners.length > 1 ? 'ties' : 'wins';
  const size = this.table.seats.length;
  const totals = this.stats[size] || {};
  for (const [field, value] of Object.entries(this.table.heroStats)) {
   totals[field] = (totals[field] || 0) + value;
  }
  this.stats[size] = totals;
  saveLocal(STATS_KEY, this.stats);
  this.setData({ [key]: this.data[key] + 1, stats: statsView(totals) });
 },

 closeStreet() {
  const table = this.table;
  const size = table.seats.length;
  const flights = table.seats.filter(seat => seat.bet > 0).map(seat => ({
   ...flight('sweep-' + seat.id, betPosition(seat.id, size), [50, 41]), kind: 'chip'
  }));
  this.sweeping = true;
  this.setData({ flights });
  this.render();
  this.wait(() => {
   this.sweeping = false;
   this.dealBoard();
  }, flights.length ? 370 : 20);
 },

 dealBoard() {
  const table = this.table;
  const previous = table.board.length;
  advanceStreet(table);
  this.recordResult();
  const flights = table.board.slice(previous).map((card, index) => {
   const position = index + previous;
   const delay = index * 135;
   this.boardDelays[position] = delay + 190;
   return { ...flight(card, deckPosition, [27 + position * 11.5, 50], delay), kind: 'card' };
  });
  this.setData({ flights });
  if (flights.length) this.dealFor(flights.length * 135 + 270);
  else this.render();
 },

 toggleHistory() { this.setData({ historyOpen: !this.data.historyOpen }); },
 toggleUnit() {
  const unit = this.data.unit === 'bb' ? 'points' : 'bb';
  saveLocal(UNIT_KEY, unit);
  this.setData({ unit });
  this.render(true);
 },


 render(keepTimer = false) {
  const table = this.table;
  const { result } = table;
  const options = choices(table);
  const active = table.seats[table.turn];
  const hero = table.seats[0];
  const size = table.seats.length;
  const format = value => amount(value, this.data.unit);
  const actionLabel = (action, value) => value ? action + ' ' + format(value) : action;
  const seats = table.seats.map(seat => {
   const [x, y] = layouts[size][seat.id];
   const [betX, betY] = betPosition(seat.id, size);
   return {
    id: seat.id, key: this.data.handNumber + '-' + seat.id, name: seat.profile?.name || seat.name, stack: format(seat.stack), bet: this.sweeping || !seat.bet ? '' : format(seat.bet),
    style: 'left:' + x + '%;top:' + y + '%', betStyle: 'left:' + betX + '%;top:' + betY + '%',
    dealStyle: 'animation-delay:' + this.holeDelays[seat.id] + 'ms',
    dealer: seat.id === table.dealer, active: !this.dealing && seat.id === table.turn, folded: seat.folded,
    lastAction: actionLabel(seat.lastAction, seat.lastAmount), label: result?.labels[seat.id] || '',
    effective: seat.id && !hero.folded && !seat.folded && !result ? format(Math.min(hero.stack, seat.stack)) : null,
    revealed: result?.showdown && seat.id && !seat.folded ? seat.cards.map(card => cardView(card)) : []
   };
  });
  const status = result
   ? (result.winners.length > 1 ? result.winners.map(id => table.seats[id].name).join('、') + ' 平分底池' : table.seats[result.winners[0]].name + '赢得这一手')
   : this.dealing ? '正在发牌' : table.streetComplete ? (table.street === 3 ? '即将摊牌' : '收拢下注') : active.id === 0 ? '轮到你' : active.name + ' 正在行动';
  this.setData({
   player: hero.cards.map(card => ({ ...cardView(card, this.holeDelays[0]), id: this.data.handNumber + '-' + card })), seats,
   board: table.board.map((card, index) => cardView(card, this.boardDelays[index])),
   emptyBoard: Array.from({ length: 5 - table.board.length }, (_, i) => i),
   stage: streets[table.street], pot: format(table.pot), startingStack: format(START_STACK), blinds: format(1) + ' / ' + format(BIG_BLIND), finished: !!result, playerTurn: !this.dealing && !!options && table.turn === 0, status,
   log: table.log.slice(-12).map((entry, index) => ({ id: Math.max(0, table.log.length - 12) + index, text: actionLabel(entry.text, entry.amount) })),
   toCall: options?.toCall ? format(options.toCall) : '', canRaise: !!options?.canRaise,
   raiseTo: options ? format(table.price + options.raiseBy) : ''
  });
  if (keepTimer || this.changingTable || this.dealing || this.sweeping || result) return;
  if (table.streetComplete) {
   this.wait(() => this.closeStreet(), 610);
  } else if (table.turn > 0) {
   this.wait(() => this.move(aiAction(table)), 670);
  }
 }
});
