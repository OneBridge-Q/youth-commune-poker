const { call, message, price } = require('../../utils/venues');

Page({
 data: { venues: [], loading: true, error: '' },
 onShow() { this.load(); },
 async load() {
  this.setData({ loading: true, error: '' });
  try {
   const { venues } = await call('list');
   this.setData({ venues: venues.map(item => ({ ...item, amount: price(item.priceCents) })) });
  } catch (error) {
   console.error('[venueBooking:list]', error);
   this.setData({ error: message(error) });
  } finally {
   this.setData({ loading: false });
  }
 }
});
