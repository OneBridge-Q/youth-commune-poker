const labels = { chips: '筹码', ticket: '门票', rebuy: '复活次数' };
const units = { chips: '枚', ticket: '张', rebuy: '次' };
const types = Object.keys(labels);
const call = async (action, data = {}, name = 'memberRewards') => {
 const { result } = await wx.cloud.callFunction({ name, data: { action, ...data } });
 return result;
};
const messages = {
 ALREADY_REDEEMED: '这笔奖励已核销。',
 CODE_EXPIRED: '二维码已过期，请会员重新出示。',
 INVALID_CODE: '二维码无效，请扫描会员当前出示的奖励码。',
 REWARD_UNAVAILABLE: '奖励已核销或不可用，请刷新列表。',
 FORBIDDEN: '当前账号没有操作权限。'
};
const explain = error => {
 const detail = [error.errMsg, error.message].join(' ');
 const key = Object.keys(messages).find(code => detail.includes(code));
 return key ? messages[key] : '操作未完成，请重试。';
};
const decorate = row => ({ ...row, label: labels[row.type], unit: units[row.type] });
const confirm = (title, content) => new Promise(resolve => {
 wx.showModal({ title, content, success: result => resolve(result.confirm), fail: () => resolve(false) });
});

Page({
 data: {
  manage: false, busy: false, error: '', notice: '', rows: [], totals: [],
  nextCursor: '', templateId: '', keyword: '', members: [], selected: null, quantity: '',
  typeIndex: 0, typeLabels: types.map(type => labels[type]), preview: null, image: '', codeReward: null
 },
 onLoad(options) {
  if (options.manage !== '1') return;
  this.setData({ manage: true });
  wx.setNavigationBarTitle({ title: '奖励管理' });
 },
 onShow() {
  if (!this.data.manage) this.refresh();
 },
 onHide() { this.closeCode(); },
 onUnload() { this.closeCode(); },
 async run(task) {
  if (this.data.busy) return;
  this.setData({ busy: true, error: '', notice: '' });
  try { await task(); }
  catch (error) { this.setData({ error: explain(error) }); }
  finally { this.setData({ busy: false }); }
 },
 refresh() { return this.load(''); },
 more() { if (this.data.nextCursor) return this.load(this.data.nextCursor); },
 load(cursor) {
  return this.run(async () => {
   const result = await call('list', { cursor });
   const changes = {
    rows: (cursor ? this.data.rows : []).concat(result.rows.map(decorate)),
    nextCursor: result.nextCursor
   };
   if (!cursor) {
    changes.templateId = result.templateId || '';
    changes.totals = types.map(type => decorate({
     type, quantity: result.totals.find(item => item._id === type)?.quantity || 0
    }));
   }
   this.setData(changes);
  });
 },
 subscribe() {
  const { templateId } = this.data;
  if (!templateId) return;
  return this.run(async () => {
   const selection = await wx.requestSubscribeMessage({ tmplIds: [templateId] });
   if (selection[templateId] !== 'accept') {
    this.setData({ notice: '你可以随时在这里开启奖励通知。' });
    return;
   }
   await call('subscribe', { templateId });
   this.setData({ notice: '已订阅下一次奖励通知。' });
  });
 },
 showCode(event) {
  const reward = this.data.rows.find(row => row.id === event.currentTarget.dataset.id);
  if (!reward) return;
  this.closeCode();
  const generation = this._generation;
  return this.run(async () => {
   const result = await call('code', { id: reward.id });
   if (this._generation !== generation) return;
   const path = wx.env.USER_DATA_PATH + '/reward-' + reward.id + '-' + result.expiresAt + '.png';
   wx.getFileSystemManager().writeFileSync(path, result.image, 'base64');
   this._imagePath = path;
   this.setData({ image: path, codeReward: reward });
   this._timer = setTimeout(() => {
    this.closeCode();
    this.setData({ notice: '二维码已过期，可重新出示。' });
    this.refresh();
   }, Math.max(0, result.expiresAt - Date.now()));
  });
 },
 closeCode() {
  this._generation = (this._generation || 0) + 1;
  clearTimeout(this._timer);
  if (this._imagePath) {
   wx.getFileSystemManager().unlink({ filePath: this._imagePath });
   this._imagePath = '';
  }
  if (this.data.codeReward) this.setData({ image: '', codeReward: null });
 },
 onKeyword(event) { this.setData({ keyword: event.detail.value, members: [], selected: null }); },
 onQuantity(event) { this.setData({ quantity: event.detail.value }); },
 onType(event) { this.setData({ typeIndex: Number(event.detail.value) }); },
 search() {
  const keyword = this.data.keyword.trim();
  if (!keyword) return this.setData({ error: '请输入完整昵称或会员编号。' });
  return this.run(async () => {
   const result = await call('findCandidates', { keyword }, 'adminProfile');
   if (this.data.keyword.trim() === keyword) {
    this.setData({ members: result.members, selected: null, notice: result.members.length ? '' : '未找到会员。' });
   }
  });
 },
 selectMember(event) {
  if (this.data.busy) return;
  this.setData({ selected: this.data.members.find(member => member.id === event.currentTarget.dataset.id) });
 },
 issue() {
  const { selected, quantity, typeIndex } = this.data;
  const number = Number(quantity);
  if (!selected || !/^\d+$/.test(quantity) || !Number.isSafeInteger(number) || number < 1 || number > 1000000) {
   return this.setData({ error: '请选择会员并输入 1 到 1000000 的整数。' });
  }
  const type = types[typeIndex];
  return this.run(async () => {
   if (!(await confirm('确认发放', selected.nickname + ' · ' + labels[type] + ' ' + number + units[type]))) return;
   const key = JSON.stringify([selected.id, type, number]);
   if (!this._issue || this._issue.key !== key) {
    this._issue = { key, id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) };
   }
   await call('issue', { memberId: selected.id, type, quantity: number, requestId: this._issue.id });
   this._issue = null;
   this.setData({ quantity: '', notice: '奖励已发放。' });
  });
 },
 scan() {
  return this.run(async () => {
   this._code = '';
   this.setData({ preview: null });
   const code = await new Promise((resolve, reject) => wx.scanCode({
    onlyFromCamera: true, scanType: ['qrCode'], success: result => resolve(result.result),
    fail: error => /cancel/i.test(error.errMsg) ? resolve('') : reject(error)
   }));
   if (!code) return;
   const result = await call('preview', { code });
   this._code = code;
   this.setData({ preview: decorate(result.reward) });
  });
 },
 redeem() {
  if (!this._code || !this.data.preview) return;
  return this.run(async () => {
   await call('redeem', { code: this._code });
   this._code = '';
   this.setData({ preview: null, notice: '核销成功。' });
  });
 }
});
