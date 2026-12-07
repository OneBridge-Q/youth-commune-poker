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
function user(openid) {
 return createService({
  database: () => db, getWXContext: () => ({ OPENID: openid, APPID: 'app' }),
  getTempFileURL: async ({ fileList }) => ({
   fileList: fileList.map(({ fileID }) => ({ fileID, status: 0, tempFileURL: 'https://example.test/cover.jpg' }))
  })
 }, async (_, id) => members[id], 'app', () => time);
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
 await alice(boardgame);
 await assert.rejects(bob(boardgame), /SLOT_UNAVAILABLE/);
 console.log('Venue booking, conflicts, authorization, settings, and payment records passed');
})().catch(error => {
 console.error(error);
 process.exitCode = 1;
});
