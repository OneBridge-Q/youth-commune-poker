const { call, dateAt, message, orderView } = require('../../utils/venues');

Page({
 data: { admin: false, date: '', orders: [], nextOffset: null, loading: false, busy: false, error: '', needsRegister: false },
 onLoad(options) {
  const admin = options.manage === '1';
  const date = admin && /^\d{4}-\d{2}-\d{2}$/.test(options.date || '') ? options.date : dateAt();
  this.setData({ admin, date });
 },
 onShow() { this.load(); },
 changeDate(event) {
  this.setData({ date: event.detail.value });
  this.load();
 },
 more() {
  if (!this.data.loading && this.data.nextOffset !== null) this.load(this.data.nextOffset);
 },
 async load(offset = 0) {
  const request = (this.loadId || 0) + 1;
  this.loadId = request;
  const { admin, date } = this.data;
  this.setData({ loading: true, error: '', needsRegister: false, ...(offset ? {} : { orders: [], nextOffset: null }) });
  try {
   const { orders, nextOffset } = await call(admin ? 'adminOrders' : 'mine', { date, offset });
   if (request === this.loadId) this.setData({ orders: this.data.orders.concat(orders.map(orderView)), nextOffset });
  } catch (error) {
   if (request === this.loadId) this.setData({ error: message(error),
    needsRegister: !admin && String(error.errMsg || error.message).includes('REGISTER_REQUIRED') });
  } finally {
   if (request === this.loadId) this.setData({ loading: false });
  }
 },
 retry() { this.load(); },
 async updateOrder(event) {
  if (this.data.busy) return;
  const { id, paid } = event.currentTarget.dataset;
  this.setData({ busy: true });
  try {
   const { confirm } = await wx.showModal({ title: paid ? '确认已收款？' : '取消预约？',
    content: paid ? '请在收到场地费用后再标记。' : '取消后该时段会重新开放。' });
   if (!confirm) return;
   await call(paid ? 'markPaid' : this.data.admin ? 'adminCancel' : 'cancel', { bookingId: id });
   await this.load();
  } catch (error) {
   wx.showModal({ title: '操作未完成', content: message(error), showCancel: false });
  } finally {
   this.setData({ busy: false });
  }
 }
});
