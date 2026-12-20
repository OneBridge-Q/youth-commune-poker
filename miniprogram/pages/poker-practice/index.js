const { newHand, choices, play, aiAction, streets } = require('./table');

const symbols = { s: '♠', h: '♥', d: '♦', c: '♣' };
function cardView(card) {
 return { id: card, rank: card[0] === 'T' ? '10' : card[0], suit: symbols[card[1]], red: 'hd'.includes(card[1]) };
}

Page({
 data: { handNumber: 0, wins: 0, losses: 0, ties: 0 },
 onLoad() { this.nextHand(); },
 onShow() { if (this.table) this.render(); },
 onHide() { clearTimeout(this.aiTimer); },
 onUnload() { clearTimeout(this.aiTimer); },

 nextHand() {
  if (this.table && !this.table.result) return;
  const handNumber = this.data.handNumber + 1;
  this.table = newHand((handNumber - 1) % 2);
  this.setData({ handNumber });
  this.render();
 },

 act(event) {
  if (!this.table || this.table.result || this.table.turn !== 0) return;
  this.advance(event.currentTarget.dataset.action);
 },

 advance(action) {
  const table = this.table;
  play(table, action);
  if (table.result) {
   const key = table.result.winner === 0 ? 'wins' : table.result.winner === 1 ? 'losses' : 'ties';
   this.setData({ [key]: this.data[key] + 1 });
  }
  this.render();
 },

 render() {
  clearTimeout(this.aiTimer);
  const table = this.table;
  const { result } = table;
  const options = choices(table);
  const thinking = !result && table.turn === 1;
  const status = result
   ? (result.winner === null ? '平局 · 平分底池' : result.winner === 0 ? '你赢得这一手' : 'AI 赢得这一手')
   : thinking ? 'AI 正在行动' : '轮到你';
  this.setData({
   player: table.cards[0].map(cardView),
   opponent: result?.showdown ? table.cards[1].map(cardView) : [],
   board: table.board.map(cardView),
   emptyBoard: Array.from({ length: 5 - table.board.length }, (_, i) => i),
   stage: streets[table.street], btn: table.dealer === 0 ? '你' : 'AI',
   pot: table.pot, finished: !!result, thinking, status,
   handLabels: result?.labels.join(' · ') || '',
   log: table.log.slice(-5).map((text, index) => ({ id: table.log.length - 5 + index, text })), toCall: options?.toCall || 0,
   canRaise: !!options?.canRaise, raiseTo: options ? Math.max(...table.bets) + options.raiseBy : 0
  });
  if (thinking) this.aiTimer = setTimeout(() => this.advance(aiAction(table)), 450);
 }
});
