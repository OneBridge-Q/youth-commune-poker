const { newHand, choices, play, advanceStreet, aiDecision, VERSION, streets, TABLE_SIZES, BIG_BLIND, START_STACK } = require('./table');
const { captureHand, reviewCards, reviewLines, drawReview } = require('./review');

const symbols = { s: '♠', h: '♥', d: '♦', c: '♣' };
const layouts = {
 2: [[50, 84], [50, 15]],
 6: [[50, 84], [15, 68], [15, 29], [50, 12], [85, 29], [85, 68]],
 9: [[50, 84], [18, 75], [12, 55], [12, 32], [29, 13], [71, 13], [88, 32], [88, 55], [82, 75]]
};
const deckPosition = [50, 32];
const UNIT_KEY = 'pokerPractice:unit';
const SESSION_KEY = 'pokerPractice:member-session:v1:';
const SIGNED_OUT = 'redcircle:signed-out';
const POINTS_PER_BB = 20;
const REVIEW_LIMIT = 30;
const DEFAULT_TABLE_INDEX = TABLE_SIZES.indexOf(6);
const MIN_THINK_MS = 1000;
const MAX_THINK_MS = 3000;

function aiThinkDelayMs() {
 return MIN_THINK_MS + Math.floor(Math.random() * (MAX_THINK_MS - MIN_THINK_MS + 1));
}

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
 data: { modelVersion: VERSION, labels: ['双人桌', '6 人桌', '9 人桌'], tableIndex: DEFAULT_TABLE_INDEX, handNumber: 0, wins: 0, losses: 0, ties: 0, flights: [], historyOpen: false, unit: 'bb', access: 'loading' },
 async checkAccess() {
  const request = (this.accessRequest || 0) + 1;
  this.accessRequest = request;
  clearTimeout(this.timer);
  this.timer = null;
  this.table = null;
  this.accountId = '';
  this.setData({ access: 'loading', flights: [], historyOpen: false, reviewsOpen: false, exportingReview: false, reviewRows: [] });
  if (readLocal(SIGNED_OUT)) {
   this.setData({ access: 'signedOut' });
   return;
  }
  try {
   const { result } = await wx.cloud.callFunction({ name: 'memberHome', data: { action: 'pokerPracticeAccess' } });
   if (this.accessRequest !== request) return;
   if (readLocal(SIGNED_OUT)) {
    this.setData({ access: 'signedOut' });
    return;
   }
   if (result?.registered === false) {
    this.setData({ access: 'register' });
    return;
   }
   if (result?.allowed === false) {
    this.setData({ access: 'blocked' });
    return;
   }
   if (!result?.registered || result.allowed !== true || typeof result.accountId !== 'string' || !result.accountId) {
    throw Error('INVALID_ACCESS_RESPONSE');
   }
   this.accountId = result.accountId;
   const stored = readLocal(SESSION_KEY + this.accountId);
   this.stats = stored?.stats || {};
   this.tables = stored?.tables || {};
   this.reviews = Array.isArray(stored?.reviews) ? stored.reviews : [];
   this.reviewSequence = stored?.reviewSequence || 0;
   const found = TABLE_SIZES.indexOf(stored?.size);
   this.setData({ access: 'ready', unit: readLocal(UNIT_KEY + ':' + this.accountId) === 'points' ? 'points' : 'bb' });
   this.openTable(found < 0 ? DEFAULT_TABLE_INDEX : found);
  } catch (error) {
   if (this.accessRequest === request) this.setData({ access: 'error' });
  }
 },
 goRegister() { wx.navigateTo({ url: '/pages/register/index?from=poker-practice' }); },
 goSignIn() { wx.switchTab({ url: '/pages/profile/index' }); },
 saveTable() {
  if (!this.accountId || !this.table) return;
  const size = TABLE_SIZES[this.data.tableIndex];
  const { handNumber, wins, losses, ties } = this.data;
  this.tables[size] = { table: this.table, handNumber, wins, losses, ties };
  saveLocal(SESSION_KEY + this.accountId, { size, tables: this.tables, stats: this.stats, reviews: this.reviews, reviewSequence: this.reviewSequence });
 },
 openTable(tableIndex) {
  const size = TABLE_SIZES[tableIndex];
  const saved = this.tables[size];
  const totalHands = TABLE_SIZES.reduce((total, seats) => total + (this.stats[seats]?.hands || 0), 0);
  this.table = saved?.table || null;
  this.scoredTable = this.table?.result ? this.table : null;
  this.holeDelays = Array(size).fill(0);
  this.boardDelays = [];
  this.setData({
   tableIndex, handNumber: saved?.handNumber || 0, wins: saved?.wins || 0,
   losses: saved?.losses || 0, ties: saved?.ties || 0,
   stats: statsView(this.stats[size]), totalHands, flights: []
  });
  if (this.table) {
   if (this.table.result && !this.table.archivedReviewId) this.archiveReview();
   this.saveTable();
   this.render();
  } else this.nextHand();
  this.refreshReviewRows();
 },
 onShow() { this.checkAccess(); },
 onHide() {
  this.accessRequest = (this.accessRequest || 0) + 1;
  clearTimeout(this.timer);
  this.timer = null;
  this.dealing = false;
  this.sweeping = false;
  this.setData({ flights: [] });
 },
 onUnload() {
  this.accessRequest = (this.accessRequest || 0) + 1;
  clearTimeout(this.timer);
 },

 wait(handler, delay) {
  clearTimeout(this.timer);
  this.timer = setTimeout(() => {
   this.timer = null;
   handler();
  }, delay);
 },

 changeTable(event) {
  if (!this.accountId) return;
  const tableIndex = Number(event.detail.value);
  if (!TABLE_SIZES[tableIndex] || tableIndex === this.data.tableIndex) return;
  clearTimeout(this.timer);
  this.timer = null;
  this.dealing = false;
  this.sweeping = false;
  this.saveTable();
  this.openTable(tableIndex);
 },

 async resetStacks() {
  if (!this.accountId || !this.table || this.confirmingReset) return;
  const account = this.accountId;
  const table = this.table;
  this.confirmingReset = true;
  try {
   const { confirm } = await wx.showModal({
    title: '重新开局', content: '当前桌所有座位恢复起始筹码。历史手牌和累计统计会保留。', confirmText: '重新开局'
   });
   if (confirm && this.accountId === account && this.table === table) this.restartTable();
  } finally {
   this.confirmingReset = false;
  }
 },

 restartTable() {
  if (!this.accountId) return;
  clearTimeout(this.timer);
  this.timer = null;
  this.dealing = false;
  this.sweeping = false;
  this.table = null;
  this.setData({ handNumber: 0, wins: 0, losses: 0, ties: 0, currentReviewId: 0 });
  this.nextHand();
 },

 nextHand() {
  if (!this.accountId || (this.table && (this.data.matchFinished || !this.table.result))) return;
  const handNumber = this.data.handNumber + 1;
  const size = TABLE_SIZES[this.data.tableIndex];
  const previous = this.table;
  const stacks = previous?.seats.map(seat => seat.stack);
  let dealer = previous ? (previous.dealer + 1) % size : 0;
  while (stacks && !stacks[dealer]) dealer = (dealer + 1) % size;
  // Preserve opponent identities until the player starts a fresh match.
  const offset = previous?.profileOffset ?? (previous ? (size === 2 ? (handNumber - 2) % 5 : 0) : Math.floor(Math.random()*5));
  this.table = newHand(size, dealer, Math.random, offset, stacks);
  const flights = [];
  this.holeDelays = new Array(size);
  for (let card = 0; card < 2; card++) {
   for (let offset = 1; offset <= size; offset++) {
    const id = (this.table.dealer + offset) % size;
    if (this.table.seats[id].out) continue;
    const delay = 54 * flights.length;
    const [x, y] = layouts[size][id];
    flights.push({ ...flight('hole-' + card + '-' + id, deckPosition, [x, y - (id === 0 ? 9 : 0)], delay), kind: 'card' });
    if (card === 1) this.holeDelays[id] = delay + 250;
   }
  }
  this.boardDelays = [];
  this.setData({ handNumber, flights });
  this.saveTable();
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
  if (this.dealing || this.sweeping || !this.table || this.table.turn !== 0 || !choices(this.table)) return;
  const action = event.currentTarget.dataset.action;
  this.move(action, action === 'raise' ? this.data.raiseTarget : undefined);
 },

 setRaiseTarget(event) {
  const target = Number(event.detail?.value ?? event.currentTarget.dataset.target);
  const options = this.table && this.table.turn === 0 && choices(this.table);
  if (!options?.canRaise || !Number.isSafeInteger(target) || target < options.minTo || target > options.maxTo) return;
  this.setData({ raiseTarget: target, raiseTo: amount(target, this.data.unit), selectedAllIn: target === options.maxTo });
 },

 move(action, target) {
  const table = this.table;
  const seat = table.seats[table.turn];
  const oldBet = seat.bet;
  play(table, action, target);
  const size = table.seats.length;
  const flights = seat.bet > oldBet
   ? [{ ...flight('bet-' + table.log.length, layouts[size][seat.id], betPosition(seat.id, size)), kind: 'chip' }]
   : [];
  this.setData({ flights });
  this.recordResult();
  this.saveTable();
  this.render();
 },

 recordResult() {
  const result = this.table.result;
  if (!result || this.scoredTable === this.table) return;
  this.scoredTable = this.table;
  const key = result.heroWon ? 'wins' : result.heroSplit ? 'ties' : 'losses';
  const size = this.table.seats.length;
  const totals = this.stats[size] || {};
  for (const [field, value] of Object.entries(this.table.heroStats)) {
   totals[field] = (totals[field] || 0) + value;
  }
  this.stats[size] = totals;
  this.archiveReview();
  this.setData({ [key]: this.data[key] + 1, stats: statsView(totals), totalHands: this.data.totalHands + 1 });
 },

 archiveReview() {
  if (!this.table.result || this.table.archivedReviewId) return;
  const review = captureHand(this.table, this.data.handNumber);
  review.id = ++this.reviewSequence;
  this.table.archivedReviewId = review.id;
  this.reviews = [review, ...this.reviews].slice(0, REVIEW_LIMIT);
  this.refreshReviewRows();
 },

 refreshReviewRows() {
  const reviewRows = this.reviews.map(review => {
   const { hole, board } = reviewCards(review);
   return {
    id: review.id, size: review.size, handNumber: review.handNumber,
    when: new Date(review.completedAt).toLocaleString('zh-CN', { hour12: false }),
    result: review.heroWon ? '胜' : review.heroSplit ? '平分' : '负',
    hole: hole.map(card => cardView(card)), board: board.map(card => cardView(card)),
    emptyBoard: Array.from({ length: 5 - board.length }, (_, index) => index)
   };
  });
  const id = this.table?.archivedReviewId;
  this.setData({ reviewRows, currentReviewId: this.reviews.some(review => review.id === id) ? id : 0 });
 },

 toggleReviews() { this.setData({ reviewsOpen: !this.data.reviewsOpen }); },

 async exportReview(event) {
  if (!this.accountId || this.data.exportingReview) return;
  const id = Number(event.currentTarget.dataset.id);
  const hand = this.reviews.find(review => review.id === id);
  if (!hand) return wx.showToast({ title: '这手复盘已不在记录中', icon: 'none' });
  const request = this.accessRequest;
  this.setData({ exportingReview: true });
  try {
   const canvas = await new Promise((resolve, reject) => {
    wx.createSelectorQuery().select('#review-canvas').node(result => {
     if (result?.node) resolve(result.node);
     else reject(Error('CANVAS_UNAVAILABLE'));
    }).exec();
   });
   if (this.accessRequest !== request) return;
   const { width, height } = drawReview(canvas, reviewLines(hand, this.data.unit));
   const file = await new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
     canvas, width, height, destWidth: width, destHeight: height, fileType: 'png',
     success: result => resolve(result.tempFilePath), fail: reject
    });
   });
   if (this.accessRequest === request) wx.previewImage({ current: file, urls: [file] });
  } catch (error) {
   if (this.accessRequest === request) wx.showToast({ title: '长图生成失败，请重试', icon: 'none' });
  } finally {
   if (this.accessRequest === request) this.setData({ exportingReview: false });
  }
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
  this.saveTable();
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
  if (!this.accountId || !this.table) return;
  saveLocal(UNIT_KEY + ':' + this.accountId, unit);
  this.setData({ unit });
  this.render(true);
 },


 render(keepTimer = false) {
  const table = this.table;
  const { result } = table;
  const options = choices(table);
  const playerTurn = !this.dealing && !!options && table.turn === 0;
  const selection = keepTimer ? this.data.raiseTarget : options?.recommended;
  const raiseTarget = options?.canRaise && selection >= options.minTo && selection <= options.maxTo
   ? selection : options?.recommended;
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
    out: seat.out, dealer: seat.id === table.dealer, active: !this.dealing && seat.id === table.turn, folded: seat.folded,
    lastAction: seat.out ? '筹码耗尽' : actionLabel(seat.lastAction, seat.lastAmount), label: result?.labels[seat.id] || '',
    effective: seat.id && !hero.folded && !seat.folded && !result ? format(Math.min(hero.stack, seat.stack)) : null,
    revealed: result?.showdown && seat.id && !seat.folded ? seat.cards.map(card => cardView(card)) : []
   };
  });
  const matchFinished = !!result && (!hero.stack || table.seats.filter(seat => seat.stack > 0).length < 2);
  const status = matchFinished
   ? (hero.stack ? '你赢下整桌' : '你的筹码已用完')
   : result
    ? (result.winners.length > 1 ? result.winners.map(id => table.seats[id].name).join('、') + ' 获得筹码' : table.seats[result.winners[0]].name + '赢得这一手')
   : this.dealing ? '正在发牌' : table.streetComplete ? (table.street === 3 ? '即将摊牌' : '收拢下注') : active.id === 0 ? '轮到你' : seats[active.id].name + ' 正在思考…';
  this.setData({
   player: hero.cards.map(card => ({ ...cardView(card, this.holeDelays[0]), id: this.data.handNumber + '-' + card })), seats,
   board: table.board.map((card, index) => cardView(card, this.boardDelays[index])),
   emptyBoard: Array.from({ length: 5 - table.board.length }, (_, i) => i),
   stage: streets[table.street], pot: format(table.pot), startingStack: format(START_STACK), matchFinished, blinds: format(1) + ' / ' + format(BIG_BLIND), noLimit: !!table.noLimit, finished: !!result, playerTurn, status,
   log: table.log.slice(-12).map((entry, index) => ({ id: Math.max(0, table.log.length - 12) + index, text: actionLabel(entry.text, entry.amount) })),
   toCall: options?.toCall ? format(options.toCall) : '', callAllIn: !!options?.callAllIn, canRaise: !!options?.canRaise,
   openingBet: table.price === 0, raiseTarget: raiseTarget ?? 0,
   raiseTo: options ? format(raiseTarget) : '', selectedAllIn: !!options && raiseTarget === options.maxTo,
   minRaiseTo: options?.minTo || 0, maxRaiseTo: options?.maxTo || 0, recommendedRaise: options?.recommended || 0,
   minRaiseLabel: options ? format(options.minTo) : '', maxRaiseLabel: options ? format(options.maxTo) : '',
   recommendedLabel: options ? format(options.recommended) : ''
  });
  if (keepTimer || this.dealing || this.sweeping || result) return;
  if (table.streetComplete) {
   this.wait(() => this.closeStreet(), 610);
  } else if (table.turn > 0) {
   this.wait(() => {
    if (this.table !== table || table.result || table.turn !== active.id) return;
    const decision = aiDecision(table);
    this.move(decision.action, decision.target);
   }, aiThinkDelayMs());
  }
 }
});
