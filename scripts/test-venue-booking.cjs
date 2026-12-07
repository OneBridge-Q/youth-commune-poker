const assert = require('node:assert/strict');
const { createService } = require('../cloudfunctions/venueBooking/service');

const today = '2026-12-08';
const time = Date.parse(today + 'T10:00:00+08:00');
const records = new Map();
const members = {
 root: { _id: 'root', role: 'superadmin', nickname: '管理员' },
 alice: { _id: 'alice', nickname: '阿莉' },
 bob: { _id: 'bob', nickname: '小博' }
};
function database(data) {
 return {
  collection() {
   return {
    doc(id) {
     return {
      get: async () => ({ data: data.get(id) }),
      set: async ({ data: value }) => data.set(id, structuredClone(value)),
      update: async ({ data: value }) => data.set(id, { ...data.get(id), ...value })
     };
    },
    where(filter) {
     const rows = [...data.values()].filter(row => Object.keys(filter).every(key => row[key] === filter[key]));
     const query = {
      orderBy() { return query; },
      skip(count) { rows.splice(0, count); return query; },
      limit(count) { rows.splice(count); return query; },
      async get() { return { data: rows }; }
     };
     return query;
    }
   };
  }
 };
}
const db = database(records);
let queue = Promise.resolve();
db.runTransaction = work => {
 const result = queue.then(async () => {
  const draft = structuredClone(records);
  const outcome = await work(database(draft));
  records.clear();
  for (const [id, value] of draft) records.set(id, value);
  return outcome;
 });
 queue = result.catch(() => {});
 return result;
};
const messages = [];
let notificationFailure = false;
const notificationEnv = {
 VENUE_BOOKING_TEMPLATE_ID: 'example_template', VENUE_BOOKING_VENUE_FIELD: 'thing1',
 VENUE_BOOKING_TIME_FIELD: 'time2', VENUE_BOOKING_CUSTOMER_FIELD: 'thing3'
};
function user(openid) {
 return createService({
  openapi: { subscribeMessage: { async send(message) {
   if (notificationFailure) throw Object.assign(Error('mock'), { errCode: 43101 });
   messages.push(message);
  } } },
  database: () => db, getWXContext: () => ({ OPENID: openid, APPID: 'app' }),
  getTempFileURL: async ({ fileList }) => ({
   fileList: fileList.map(({ fileID }) => ({ fileID, status: 0, tempFileURL: 'https://example.test/cover.jpg' }))
  })
 }, async (_, id) => members[id], 'app', () => time, notificationEnv);
}
const admin = user('root');
const alice = user('alice');
const bob = user('bob');
const guest = user('guest');
const venueId = 'tea';
const priceCents = 6800;
const slot = { start: '19:00', end: '21:00' };
const settings = { action: 'save', venueId, state: 'published', priceCents, slots: [slot],
 description: '四人牌桌', rules: '请按时到达。', coverFileID: 'cloud://example/venue-covers/guandan.jpg' };
const request = { action: 'book', venueId, date: today, ...slot, priceCents, requestId: 'alicebook00001' };

(async () => {
 const listing = await guest({ action: 'list' });
 assert.deepEqual(listing.venues.map(venue => venue.id), ['guandan', 'boardgames', 'tea']);
 await assert.rejects(guest({ action: 'detail', venueId: 'holdem', date: '2026-12-10' }), /INVALID_DATE_OR_VENUE/);
 assert.deepEqual(listing.venues.map(venue => venue.capacity), [3, 1, 1]);
 assert(listing.venues.every(venue => venue.state === 'preview'));
 const subscribe = { action: 'subscribeBookingNotifications', templateId: 'example_template' };
 await assert.rejects(alice(subscribe), /FORBIDDEN/);
 assert.equal((await admin({ action: 'adminList' })).notificationTemplateId, subscribe.templateId);
 await admin(subscribe);
 await assert.rejects(alice(settings), /FORBIDDEN/);
 await assert.rejects(admin({ ...settings, priceCents: 0 }), /PRICE_AND_SLOTS_REQUIRED/);
 await assert.rejects(admin({ ...settings, slots: [slot, { start: '20:00', end: '22:00' }] }), /INVALID_SLOTS/);
 await admin(settings);
 const detail = await guest({ action: 'detail', venueId, date: today });
 assert.equal(detail.venue.coverUrl, 'https://example.test/cover.jpg');
 assert.equal(detail.venue.rules, settings.rules);
 assert.equal(detail.slots[0].available, true);
 await assert.rejects(guest(request), /REGISTER_REQUIRED/);
 await assert.rejects(alice({ ...request, priceCents: 10 }), /PRICE_CHANGED/);
 await assert.rejects(alice({ ...request, date: '2026-02-30' }), /INVALID_DATE_OR_VENUE/);

 const concurrent = await Promise.allSettled([alice(request), bob({ ...request, requestId: 'bobbook0000001' })]);
 assert.equal(concurrent[0].status, 'fulfilled');
 assert.match(concurrent[1].reason.message, /SLOT_UNAVAILABLE/);
 const booking = concurrent[0].value.booking;
 assert.deepEqual((await alice(request)).booking, booking);
 assert.equal(messages.length, 1);
 assert.deepEqual(messages[0], {
  touser: 'root', templateId: subscribe.templateId,
  page: 'pages/venue-orders/index?manage=1&date=' + today,
  data: { thing1: { value: '聊天茶室' }, time2: { value: today + ' 19:00' }, thing3: { value: '阿莉' } }
 });
 await assert.rejects(bob({ action: 'cancel', bookingId: booking.bookingId }), /FORBIDDEN/);
 await admin({ ...settings, slots: [{ start: '20:00', end: '22:00' }] });
 assert.equal((await guest({ action: 'detail', venueId, date: today })).slots[0].available, false);
 assert.equal((await admin({ action: 'adminOrders', date: today })).orders[0].nickname, '阿莉');
 await alice({ action: 'cancel', bookingId: booking.bookingId });
 assert.equal((await guest({ action: 'detail', venueId, date: today })).slots[0].available, true);
 await admin(settings);
 const booked = (await bob({ ...request, requestId: 'bobbook0000002' })).booking;
 await admin({ action: 'markPaid', bookingId: booked.bookingId });
 await assert.rejects(bob({ action: 'cancel', bookingId: booked.bookingId }), /ORDER_CLOSED/);
 assert.equal((await bob({ action: 'mine' })).orders[0].status, 'paid');
 await admin({ ...settings, state: 'hidden' });
 assert.equal((await guest({ action: 'list' })).venues.length, 2);
 await assert.rejects(guest({ action: 'detail', venueId, date: today }), /VENUE_HIDDEN/);
 const guandan = { ...settings, venueId: 'guandan' };
 await admin(guandan);
 const tableBooking = { ...request, venueId: 'guandan' };
 const attempts = await Promise.allSettled(Array.from({ length: 4 }, (_, i) =>
  alice({ ...tableBooking, requestId: 'guandanbook000' + i })
 ));
 assert.deepEqual(attempts.map(result => result.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected']);
 assert.match(attempts[3].reason.message, /SLOT_UNAVAILABLE/);
 const guandanDetail = () => guest({ action: 'detail', venueId: 'guandan', date: today });
 assert.equal((await guandanDetail()).slots[0].remaining, 0);
 await alice({ action: 'cancel', bookingId: attempts[0].value.booking.bookingId });
 assert.equal((await guandanDetail()).slots[0].remaining, 1);

 const nextDay = '2026-12-09';
 const early = { start: '19:00', end: '20:00' };
 const late = { start: '20:00', end: '21:00' };
 await admin({ ...guandan, slots: [early, late] });
 for (const [i, times] of [early, early, late, late].entries()) {
  await alice({ ...tableBooking, ...times, date: nextDay, requestId: 'guandanedge000' + i });
 }
 await admin(guandan);
 assert.equal((await guest({ action: 'detail', venueId: 'guandan', date: nextDay })).slots[0].remaining, 1);
 await bob({ ...tableBooking, date: nextDay, requestId: 'guandanlong001' });
 await assert.rejects(bob({ ...tableBooking, date: nextDay, requestId: 'guandanlong002' }), /SLOT_UNAVAILABLE/);

 await admin({ ...settings, venueId: 'boardgames' });
 const boardgame = { ...request, venueId: 'boardgames', requestId: 'boardgamebook001' };
 notificationFailure = true;
 assert.equal((await alice(boardgame)).booking.status, 'booked');
 notificationFailure = false;
 await assert.rejects(bob(boardgame), /SLOT_UNAVAILABLE/);
 const customId = 'custom_activityroom00001';
 const create = { ...settings, action: 'create', venueId: customId, title: '多功能活动室', capacity: 2 };
 const remove = { action: 'delete', venueId: customId };
 await assert.rejects(alice(create), /FORBIDDEN/);
 await assert.rejects(alice(remove), /FORBIDDEN/);
 await assert.rejects(admin({ ...create, title: '  ' }), /INVALID_VENUE_TITLE/);
 await assert.rejects(admin({ ...create, capacity: 0 }), /INVALID_VENUE_CAPACITY/);
 await admin(create);
 await admin(create);
 assert.equal((await guest({ action: 'list' })).venues.filter(item => item.id === customId).length, 1);
 await admin({ ...settings, venueId: customId });
 const customDetail = await guest({ action: 'detail', venueId: customId, date: today });
 assert.equal(customDetail.venue.title, create.title);
 assert.equal(customDetail.slots[0].remaining, 2);
 const customRequest = { ...request, venueId: customId, requestId: 'custombook00001' };
 const { booking: customBooking } = await alice(customRequest);
 await admin(remove);
 await admin(remove);
 for (const [caller, action] of [[guest, 'list'], [admin, 'adminList']]) {
  assert(!(await caller({ action })).venues.some(item => item.id === customId));
 }
 await assert.rejects(admin(create), /VENUE_HIDDEN/);
 await assert.rejects(admin({ ...settings, venueId: customId }), /VENUE_HIDDEN/);
 await assert.rejects(guest({ action: 'detail', venueId: customId, date: today }), /VENUE_HIDDEN/);
 await assert.rejects(bob(customRequest), /VENUE_UNAVAILABLE/);
 assert.equal((await alice(customRequest)).booking.bookingId, customBooking.bookingId);
 assert((await alice({ action: 'mine' })).orders.some(order =>
  order.bookingId === customBooking.bookingId && order.venueTitle === create.title));
 await admin({ action: 'adminCancel', bookingId: customBooking.bookingId });
 await admin({ action: 'delete', venueId: 'tea' });
 assert(!(await guest({ action: 'list' })).venues.some(item => item.id === 'tea'));
 console.log('Venue booking, conflicts, authorization, settings, and payment records passed');
})().catch(error => {
 console.error(error);
 process.exitCode = 1;
});
