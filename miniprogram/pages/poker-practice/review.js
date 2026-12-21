const { streets, BIG_BLIND } = require('./table');

const suit = { s: '♠', h: '♥', d: '♦', c: '♣' };
const boardCuts = [0, 3, 4, 5];
function cardsText(cards) {
 return cards.map(card => (card[0] === 'T' ? '10' : card[0]) + suit[card[1]]).join('  ');
}

function captureHand(table, handNumber, completedAt = Date.now()) {
 const result = table.result;
 const players = table.seats.filter(seat => !seat.out).map(seat => {
  const payout = result.payouts[seat.id];
  return {
   id: seat.id, name: seat.profile ? seat.name + ' · ' + seat.profile.name : seat.name,
   dealer: seat.id === table.dealer, blind: seat.id === table.opening?.smallBlind ? '小盲' : seat.id === table.opening?.bigBlind ? '大盲' : '',
   posted: table.opening?.posts[seat.id] || 0, start: seat.stack + seat.committed - payout,
   end: seat.stack, payout, committed: seat.committed,
   cards: seat.id === 0 || (result.showdown && !seat.folded) ? seat.cards.slice() : [],
   label: result.labels[seat.id] || ''
  };
 });
 const rounds = [{ street: 0, cards: [], actions: [] }];
 for (const entry of table.log) {
  const stage = entry.street ?? streets.indexOf(entry.text);
  if (stage > 0) {
   rounds.push({ street: stage, cards: table.board.slice(boardCuts[stage - 1], boardCuts[stage]), actions: [], pot: entry.pot });
  } else rounds[rounds.length - 1].actions.push({ text: entry.text, amount: entry.amount, paid: entry.paid, pot: entry.pot });
 }
 return {
  handNumber, completedAt, size: table.seats.length, noLimit: !!table.noLimit,
  originalBlinds: !!table.opening, players, rounds, pot: table.pot,
  heroWon: result.heroWon, heroSplit: result.heroSplit, showdown: result.showdown,
  winners: result.winners.slice()
 };
}

function reviewCards(hand) {
 return {
  hole: hand.players.find(seat => seat.id === 0).cards.slice(0, 2),
  board: hand.rounds.flatMap(round => round.cards).slice(0, 5)
 };
}

function reviewLines(hand, unit) {
 const format = value => unit === 'points' ? (value / BIG_BLIND) * 20 + '分' : value / BIG_BLIND + 'BB';
 const lines = [];
 const add = (kind, text) => lines.push({ kind, text });
 const date = new Date(hand.completedAt);
 const dateLabel = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
 add('title', '扑克策略练习 · 手牌复盘');
 add('muted', dateLabel + ' ｜ ' + hand.size + ' 人桌 · 第 ' + hand.handNumber + ' 手 · ' + (hand.noLimit ? '无限注' : '限注'));
 lines.push({ kind: 'cover', cards: reviewCards(hand) });
 add('section', '发牌前 · 座位与起始筹码');
 add('muted', '盲注 ' + format(1) + ' / ' + format(BIG_BLIND));
 for (const seat of hand.players) {
  const position = [seat.dealer ? '庄位' : '', seat.blind].filter(Boolean).join(' / ');
  add(seat.id === 0 ? 'hero' : 'body', seat.name + (position ? '（' + position + '）' : '') + '  ' + format(seat.start) +
   (seat.posted ? ' · 下盲 ' + format(seat.posted) : ''));
 }
 if (!hand.originalBlinds) add('muted', '这手开打时未记录各座位的下盲明细。');
 add('section', '发手牌');
 add('hero', '你的手牌  ' + cardsText(hand.players.find(seat => seat.id === 0).cards));
 for (const round of hand.rounds) {
  add('section', streets[round.street]);
  if (round.cards.length) add('cards', '发出  ' + cardsText(round.cards));
  if (round.pot !== undefined) add('muted', '本轮开始底池 ' + format(round.pot));
  for (const action of round.actions) {
   const amount = action.amount ? ' ' + format(action.amount) : '';
   const paid = action.paid && action.paid !== action.amount ? ' · 投入 ' + format(action.paid) : '';
   const pot = action.pot !== undefined ? ' · 底池 ' + format(action.pot) : '';
   add(action.text.startsWith('你 ') ? 'hero' : 'body', action.text + amount + paid + pot);
  }
  if (!round.actions.length) add('muted', '无下注行动');
 }
 add('section', '结算 · ' + (hand.showdown ? '摊牌' : '弃牌结束'));
 if (hand.showdown) {
  for (const seat of hand.players.filter(player => player.label)) {
   add(seat.id === 0 ? 'hero' : 'body', seat.name + '  ' + cardsText(seat.cards) + '  ' + seat.label);
  }
 }
 add('body', '结算前底池 ' + format(hand.pot));
 const winners = hand.players.filter(seat => hand.winners.includes(seat.id)).map(seat => seat.name);
 if (winners.length) add('body', '底池归属  ' + winners.join(' / '));
 add('hero', '你的结果 · ' + (hand.heroWon ? '赢得底池' : hand.heroSplit ? '平分底池' : '未赢得底池'));
 for (const seat of hand.players) {
  const net = seat.payout - seat.committed;
  add(seat.id === 0 ? 'hero' : 'body', seat.name + '  回收 ' + format(seat.payout) +
   ' · 净额 ' + (net > 0 ? '+' : '') + format(net) + ' · 剩余 ' + format(seat.end));
 }
 add('muted', '红圈青年Club · 练习筹码');
 return lines;
}

const styles = {
 title: { size: 36, height: 56, color: '#ffe5c0', weight: 'bold' },
 section: { size: 27, height: 48, color: '#ffd290', weight: 'bold' },
 cards: { size: 32, height: 43, color: '#fff3df', weight: 'bold' },
 hero: { size: 24, height: 35, color: '#ffe0a5', weight: 'bold' },
 body: { size: 23, height: 34, color: '#f7e8dc', weight: 'normal' },
 muted: { size: 20, height: 31, color: '#d8bfb2', weight: 'normal' }
};

function drawCardGroup(ctx, caption, cards, slots, x, y) {
 ctx.fillStyle = '#e2c9bc';
 ctx.font = 'bold 21px sans-serif';
 ctx.fillText(caption, x, y + 12);
 for (let index = 0; index < slots; index++) {
  const card = cards[index];
  const left = x + index * 62;
  const top = y + 29;
  if (!card) {
   ctx.fillStyle = '#3c2c30';
   ctx.fillRect(left, top, 54, 68);
   ctx.strokeStyle = '#805c57';
   ctx.strokeRect(left, top, 54, 68);
   continue;
  }
  ctx.fillStyle = '#fff5e7';
  ctx.fillRect(left, top, 54, 68);
  ctx.fillStyle = 'hd'.includes(card[1]) ? '#a42e44' : '#2c2527';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(card[0] === 'T' ? '10' : card[0], left + 7, top + 18);
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText(suit[card[1]], left + 23, top + 49);
 }
}

function drawReview(canvas, lines) {
 const ctx = canvas.getContext('2d');
 const columnWidth = 720;
 const inset = 34;
 const maxHeight = 3400;
 const font = style => style.weight + ' ' + style.size + 'px sans-serif';
 const columns = [[]];
 let height = inset;
 for (const line of lines) {
  if (line.kind === 'cover') {
   columns[columns.length - 1].push({ cover: line.cards, y: height + 5 });
   height += 116;
   continue;
  }
  const style = styles[line.kind];
  ctx.font = font(style);
  const rows = [];
  let row = '';
  for (const character of line.text) {
   if (row && ctx.measureText(row + character).width > columnWidth - inset * 2) {
    rows.push(row);
    row = '';
   }
   row += character;
  }
  rows.push(row);
  const lineHeight = rows.length * style.height;
  if (height + lineHeight + inset > maxHeight) {
   columns.push([]);
   height = inset;
  }
  columns[columns.length - 1].push({ rows, style, y: height });
  height += lineHeight;
 }
 const width = columnWidth * columns.length;
 const logicalHeight = columns.length === 1 ? height + inset : maxHeight;
 const scale = Math.min(1, 4096 / width, 4096 / logicalHeight);
 canvas.width = Math.round(width * scale);
 canvas.height = Math.round(logicalHeight * scale);
 ctx.scale(scale, scale);
 ctx.fillStyle = '#261c20';
 ctx.fillRect(0, 0, width, logicalHeight);
 ctx.textBaseline = 'middle';
 columns.forEach((column, index) => {
  const x = index * columnWidth;
  ctx.fillStyle = '#302327';
  ctx.fillRect(x + 12, 12, columnWidth - 24, logicalHeight - 24);
  for (const { rows, style, y, cover } of column) {
   if (cover) {
    drawCardGroup(ctx, '你的手牌', cover.hole, 2, x + inset, y);
    drawCardGroup(ctx, '公共牌', cover.board, 5, x + inset + 168, y);
    continue;
   }
   ctx.font = font(style);
   ctx.fillStyle = style.color;
   rows.forEach((text, i) => ctx.fillText(text, x + inset, y + (i + .5) * style.height));
  }
 });
 return { width: canvas.width, height: canvas.height };
}

module.exports = { captureHand, reviewCards, reviewLines, drawReview };
