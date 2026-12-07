const { call, dateAt, message, price } = require('../../utils/venues');

Page({
 data: { date: '', today: '', lastDay: '', venue: null, slots: [], loading: true, busy: false, error: '' },
 onLoad(options) {
  this.venueId = options.id;
  this.setData({ date: dateAt(), today: dateAt(), lastDay: dateAt(29) });
 },
 onShow() { this.load(); },
 async load() {
  const date = this.data.date;
  const request = (this.loadId || 0) + 1;
  this.loadId = request;
  this.setData({ loading: true, error: '', slots: [] });
  try {
   const { venue, slots, today, lastDay } = await call('detail', { venueId: this.venueId, date });
   if (request === this.loadId) this.setData({ venue, slots, today, lastDay, amount: price(venue.priceCents) });
  } catch (error) {
   if (request === this.loadId) this.setData({ venue: null, error: message(error) });
  } finally {
   if (request === this.loadId) this.setData({ loading: false });
  }
 },
 changeDate(event) {
  this.setData({ date: event.detail.value });
  this.load();
 },
 async book(event) {
  if (this.data.busy || this.data.loading) return;
  const { venue, date, slots, amount } = this.data;
  const slot = slots[event.currentTarget.dataset.index];
  if (!slot?.available) return;
  this.setData({ busy: true });
  try {
   const { confirm } = await wx.showModal({ title: '确认预约', content: date + ' ' + slot.start + '–' + slot.end + '，到店支付 ¥' + amount + '。' });
   if (!confirm) return;
   const key = [date, slot.start, slot.end, venue.priceCents].join(':');
   if (!this.requests) this.requests = new Map();
   if (!this.requests.has(key)) this.requests.set(key, Date.now().toString(36) + Math.random().toString(36).slice(2, 14));
   await call('book', { venueId: venue.id, date, start: slot.start, end: slot.end, priceCents: venue.priceCents, requestId: this.requests.get(key) });
   this.requests.delete(key);
   wx.redirectTo({ url: '/pages/venue-orders/index' });
  } catch (error) {
   const detail = String(error.errMsg || error.message);
   if (detail.includes('REGISTER_REQUIRED')) {
    const { confirm } = await wx.showModal({ title: '加入红圈', content: message(error), confirmText: '去注册' });
    if (confirm) wx.navigateTo({ url: '/pages/register/index' });
   } else {
    await wx.showModal({ title: '预约未完成', content: message(error), showCancel: false });
    await this.load();
   }
  } finally {
   this.setData({ busy: false });
  }
 }
});
