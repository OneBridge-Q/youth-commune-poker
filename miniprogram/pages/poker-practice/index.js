const { newHand, choices, play, advanceStreet, aiAction, streets, TABLE_SIZES } = require('./table');

const symbols = { s: '♠', h: '♥', d: '♦', c: '♣' };
function cardView(card) {
 return { id: card, rank: card[0] === 'T' ? '10' : card[0], suit: symbols[card[1]], red: 'hd'.includes(card[1]) };
}

Page({
 data: { labels: ['双人桌', '6 人桌', '9 人桌'], tableIndex: 0, handNumber: 0, wins: 0, losses: 0, ties: 0 },
 onLoad() { this.nextHand(); },
 onShow() { if (this.table) this.render(); },
 onHide() { clearTimeout(this.tableTimer); this.tableTimer = null; },
 onUnload() { clearTimeout(this.tableTimer); },

 async changeTable(event) {
  const tableIndex = Number(event.detail.value);
  if (!TABLE_SIZES[tableIndex] || tableIndex === this.data.tableIndex || this.changingTable) return;
  this.changingTable = true;
  clearTimeout(this.tableTimer);
  this.tableTimer = null;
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
   if (switched) this.nextHand();
   else if (this.table) this.render();
  }
 },

 nextHand() {
  if (this.changingTable || (this.table && !this.table.result)) return;
  const handNumber = this.data.handNumber + 1;
  const size = TABLE_SIZES[this.data.tableIndex];
  this.table = newHand(size, (handNumber - 1) % size);
  this.setData({ handNumber });
  this.render();
 },

 act(event) {
  if (this.changingTable || !this.table || !choices(this.table) || this.table.turn !== 0) return;
  this.advance(() => play(this.table, event.currentTarget.dataset.action));
 },

 advance(move) {
  move();
  const result = this.table.result;
  if (result) {
   const key = !result.winners.includes(0) ? 'losses' : result.winners.length > 1 ? 'ties' : 'wins';
   this.setData({ [key]: this.data[key] + 1 });
  }
  this.render();
 },

 render() {
  clearTimeout(this.tableTimer);
  const table = this.table;
  const { result } = table;
  const options = choices(table);
  const active = table.seats[table.turn];
  const hero = table.seats[0];
  const seats = table.seats.map(seat => ({
   id: seat.id, name: seat.name, stack: seat.stack, bet: seat.bet,
   dealer: seat.id === table.dealer, active: seat.id === table.turn, folded: seat.folded,
   lastAction: seat.lastAction, label: result?.labels[seat.id] || '',
   effective: seat.id && !hero.folded && !seat.folded && !result ? Math.min(hero.stack, seat.stack) : null,
   revealed: result?.showdown && seat.id && !seat.folded ? seat.cards.map(cardView) : []
  }));
  const status = result
   ? (result.winners.length > 1 ? result.winners.map(id => seats[id].name).join('、') + ' 平分底池' : seats[result.winners[0]].name + '赢得这一手')
   : table.streetComplete ? (table.street === 3 ? '即将摊牌' : '本轮下注结束') : active.id === 0 ? '轮到你' : active.name + ' 正在行动';
  this.setData({
   player: hero.cards.map(cardView), seats,
   board: table.board.map(cardView),
   emptyBoard: Array.from({ length: 5 - table.board.length }, (_, i) => i),
   stage: streets[table.street], pot: table.pot, finished: !!result, playerTurn: !!options && table.turn === 0, status,
   log: table.log.slice(-5).map((text, index) => ({ id: table.log.length - 5 + index, text })),
   toCall: options?.toCall || 0, canRaise: !!options?.canRaise,
   raiseTo: options ? table.price + options.raiseBy : 0
  });
  if (this.changingTable || result) return;
  if (table.streetComplete) {
   this.tableTimer = setTimeout(() => this.advance(() => advanceStreet(table)), 850);
  } else if (table.turn > 0) {
   this.tableTimer = setTimeout(() => this.advance(() => play(table, aiAction(table))), 550);
  }
 }
});
