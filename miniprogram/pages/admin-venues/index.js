const { call, message, price } = require('../../utils/venues');
const states = ['preview', 'published', 'hidden'];

Page({
 data: { venues: [], canManage: false, labels: ['展示中 · 暂不预约', '已上架', '已下架'], loading: true, busy: false, error: '', edit: null, notificationTemplateId: '', subscribing: false },
 onShow() { if (!this.data.edit) this.load(); },
 async load() {
  this.setData({ loading: true, error: '', canManage: false });
  try {
   const { venues, notificationTemplateId = '' } = await call('adminList');
   this.setData({ notificationTemplateId, canManage: true, venues: venues.map(item => ({ ...item, stateLabel: this.data.labels[states.indexOf(item.state)] })) });
  } catch (error) {
   this.setData({ error: message(error), venues: [], notificationTemplateId: '' });
  } finally {
   this.setData({ loading: false });
  }
 },
 async subscribeBookingNotifications() {
  const { notificationTemplateId, subscribing } = this.data;
  if (!notificationTemplateId || subscribing) return;
  this.setData({ subscribing: true });
  try {
   const result = await wx.requestSubscribeMessage({ tmplIds: [notificationTemplateId] });
   if (result[notificationTemplateId] !== 'accept') {
    wx.showToast({ title: '未授权预约通知', icon: 'none' });
    return;
   }
   await call('subscribeBookingNotifications', { templateId: notificationTemplateId });
   wx.showToast({ title: '订阅成功' });
  } catch (error) {
   wx.showToast({ title: '订阅失败，请重试', icon: 'none' });
  } finally {
   this.setData({ subscribing: false });
  }
 },
 newVenue() {
  if (!this.data.canManage || this.data.busy) return;
  const id = 'custom_' + Date.now().toString(36) + Math.random().toString(36).slice(2).padEnd(12, '0');
  this.setData({ edit: { id, creating: true, title: '', capacityText: '1', stateIndex: 0, requireContactPhone: false,
   priceText: '', slotText: '', description: '', rules: '', coverFileID: '', localCover: '' }, error: '' });
 },
 async deleteVenue() {
  const { edit, busy } = this.data;
  if (!edit || edit.creating || busy) return;
  this.setData({ busy: true, error: '' });
  try {
   const result = await wx.showModal({
    title: '删除场地', content: '删除「' + edit.title + '」后将停止接受新预约。已有预约可在预约管理中查看和处理。',
    confirmText: '删除', confirmColor: '#a02836'
   });
   if (!result.confirm) return;
   await call('delete', { venueId: edit.id });
   this.setData({ edit: null });
   wx.showToast({ title: '已删除' });
   await this.load();
  } catch (error) {
   this.setData({ error: message(error) });
  } finally {
   this.setData({ busy: false });
  }
 },
 editVenue(event) {
  if (this.data.busy || !this.data.canManage) return;
  const venue = this.data.venues[event.currentTarget.dataset.index];
  this.setData({ edit: { ...venue, priceText: venue.priceCents ? price(venue.priceCents) : '',
   slotText: venue.slots.map(slot => slot.start + '-' + slot.end).join('\n'),
   stateIndex: states.indexOf(venue.state), localCover: '' }, error: '' });
 },
 backToList() { if (!this.data.busy) this.setData({ edit: null, error: '' }); },
 changeRequireContactPhone(event) { this.setData({ 'edit.requireContactPhone': event.detail.value }); },
 changeState(event) { this.setData({ 'edit.stateIndex': Number(event.detail.value) }); },
 input(event) {
  this.setData({ ['edit.' + event.currentTarget.dataset.field]: event.detail.value });
 },
 async chooseCover() {
  if (this.data.busy) return;
  try {
   const { tempFiles } = await wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'] });
   const file = tempFiles?.[0];
   if (!file) return;
   if (file.size > 4 * 1024 * 1024) {
    this.setData({ error: '请选择小于 4 MB 的场地照片。' });
    return;
   }
   this.setData({ 'edit.localCover': file.tempFilePath, error: '' });
  } catch (error) {
   if (!/cancel/i.test(error.errMsg || '')) this.setData({ error: '无法选择照片，请检查微信权限。' });
  }
 },
 async save() {
  if (this.data.busy || !this.data.edit) return;
  const edit = this.data.edit;
  const title = edit.title.trim();
  const capacity = Number(edit.capacityText);
  if (edit.creating && (!title || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100)) {
   this.setData({ error: '请填写场地名称，并输入 1–100 的整数作为同时可预约数量。' });
   return;
  }
  const amount = edit.priceText.trim();
  if (amount && !/^\d+(?:\.\d{1,2})?$/.test(amount)) {
   this.setData({ error: '请输入有效价格，最多保留两位小数。' });
   return;
  }
  const slots = edit.slotText.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
   const [start, end, extra] = line.split(/\s*[-–—~至]\s*/);
   return extra === undefined ? { start, end } : {};
  });
  this.setData({ busy: true, error: '' });
  try {
   let coverFileID = edit.coverFileID;
   if (edit.localCover) {
    const match = edit.localCover.match(/\.(png|webp)(?:\?|$)/i);
    const extension = match ? match[1].toLowerCase() : 'jpg';
    const cloudPath = 'venue-covers/' + edit.id + '_' + Date.now() + '_' + Math.random().toString(36).slice(2) + '.' + extension;
    const upload = await wx.cloud.uploadFile({ cloudPath, filePath: edit.localCover }).catch(() => { throw Error('COVER_UPLOAD_FAILED'); });
    if (!upload.fileID) throw Error('COVER_UPLOAD_FAILED');
    coverFileID = upload.fileID;
    this.setData({ 'edit.coverFileID': coverFileID, 'edit.coverUrl': edit.localCover, 'edit.localCover': '' });
   }
   await call(edit.creating ? 'create' : 'save', { venueId: edit.id,
    ...(edit.creating ? { title, capacity } : {}), state: states[edit.stateIndex], priceCents: Math.round(Number(amount) * 100),
    slots, description: edit.description, rules: edit.rules, coverFileID, requireContactPhone: edit.requireContactPhone === true });
   this.setData({ edit: null });
   wx.showToast({ title: '已保存' });
   await this.load();
  } catch (error) {
   this.setData({ error: error.message === 'COVER_UPLOAD_FAILED' ? '封面上传失败，请检查云存储权限和网络后重试。' : message(error) });
  } finally {
   this.setData({ busy: false });
  }
 }
});
