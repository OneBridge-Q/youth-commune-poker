const { createHash } = require('crypto');
const { createNotifications } = require('./notifications');

const COLLECTION = 'venue_bookings';
const DAY_MS = 86400000;
const ZONE = 8 * 3600000;
const SPACES = [
 { id: 'guandan', capacity: 3, title: '掼蛋场地', description: '四人牌桌，适合朋友组局。' },
 { id: 'holdem', title: '德州场地', description: '适合朋友练习策略与交流，仅供无赌注娱乐。' },
 { id: 'boardgames', capacity: 1, title: '桌游场地', description: '长桌空间，适合多人桌游。' },
 { id: 'tea', capacity: 1, title: '聊天茶室', description: '适合品茶、聊天和小组交流。' }
];

const ACTIVE_SPACES = SPACES.filter(space => space.id !== 'holdem');
const CUSTOM_VENUE_ID = /^custom_[a-z0-9]{16,48}$/;

function resolveVenue(id, config) {
 if (config?.deletedAt) return null;
 const builtin = ACTIVE_SPACES.find(space => space.id === id);
 if (builtin) return venue(builtin, config);
 if (!CUSTOM_VENUE_ID.test(id) || config?.kind !== 'venue') return null;
 const { title, capacity } = config;
 return venue({ id, title, capacity }, config);
}

async function listVenues(db) {
 const configs = new Map();
 const pageSize = 50;
 for (let offset = 0;; offset += pageSize) {
  const { data } = await db.collection(COLLECTION).where({ kind: 'venue' })
   .orderBy('_id', 'asc').skip(offset).limit(pageSize).get();
  for (const config of data) configs.set(config.venueId, config);
  if (data.length < pageSize) break;
 }
 return [...new Set([...ACTIVE_SPACES.map(space => space.id), ...configs.keys()])]
  .map(id => resolveVenue(id, configs.get(id))).filter(Boolean);
}

function dateAt(time) {
 return new Date(time + ZONE).toISOString().slice(0, 10);
}
function startAt(date, time) {
 return Date.parse(date + 'T00:00:00+08:00') + minutes(time) * 60000;
}
function minutes(time) {
 if (time === '24:00') return 1440;
 const [hours, mins] = time.split(':').map(Number);
 return hours * 60 + mins;
}
function validDate(date) {
 return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}
function overlap(a, b) {
 return a.start < b.end && b.start < a.end;
}
function remainingCapacity(slot, held, capacity) {
 const changes = [];
 for (const booking of held) {
  if (!overlap(slot, booking)) continue;
  changes.push(
   [minutes(slot.start > booking.start ? slot.start : booking.start), 1],
   [minutes(slot.end < booking.end ? slot.end : booking.end), -1]
  );
 }
 // At the same minute, an ending booking frees capacity before a new one begins.
 changes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
 let occupied = 0;
 let peak = 0;
 for (const [, change] of changes) {
  occupied += change;
  peak = Math.max(peak, occupied);
 }
 return Math.max(0, capacity - peak);
}
function text(value, max) {
 if (typeof value !== 'string' || value.trim().length > max) throw Error('INVALID_SETTINGS');
 return value.trim();
}
function normalizeContactPhone(value) {
 if (typeof value !== 'string' || value.length > 32) return '';
 const phone = value.trim().replace(/[ ()-]/g, '');
 return /^\+?[0-9]{7,15}$/.test(phone) ? phone : '';
}
function fields(event) {
 const { state, priceCents, slots, requireContactPhone } = event;
 if (requireContactPhone !== undefined && typeof requireContactPhone !== 'boolean') throw Error('INVALID_SETTINGS');
 const description = text(event.description, 600);
 const rules = text(event.rules, 1800);
 const coverFileID = text(event.coverFileID, 360);
 if (!['preview', 'published', 'hidden'].includes(state) || !Number.isInteger(priceCents) ||
  priceCents < 0 || priceCents > 10000000 || !Array.isArray(slots) || slots.length > 24 ||
  (coverFileID && !/^cloud:\/\/[\w.-]+\/venue-covers\/[\w.-]+\.(jpg|png|webp)$/i.test(coverFileID))) throw Error('INVALID_SETTINGS');
 const times = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
 const cleanSlots = slots.map(slot => {
  if (!slot || !times.test(slot.start) || !(times.test(slot.end) || slot.end === '24:00') ||
   slot.start >= slot.end) throw Error('INVALID_SLOTS');
  return { start: slot.start, end: slot.end };
 }).sort((a, b) => a.start.localeCompare(b.start));
 if (cleanSlots.some((slot, i) => i > 0 && overlap(slot, cleanSlots[i - 1]))) throw Error('INVALID_SLOTS');
 if (state === 'published' && (!priceCents || !cleanSlots.length)) throw Error('PRICE_AND_SLOTS_REQUIRED');
 return { state, priceCents, slots: cleanSlots, description, rules, coverFileID,
  ...(requireContactPhone === undefined ? {} : { requireContactPhone }) };
}
function venue(space, config) {
 const base = { state: 'preview', priceCents: 0, slots: [], rules: '', coverFileID: '', requireContactPhone: false };
 if (!config) return { ...space, ...base };
 const { state, priceCents, slots, rules, description, coverFileID, requireContactPhone } = config;
 return { ...space, state, priceCents, slots, rules, description, coverFileID, requireContactPhone: requireContactPhone === true };
}
function publicOrder(order, admin) {
 const { bookingId, venueId, venueTitle, date, start, end, priceCents, status, nickname } = order;
 return { bookingId, venueId, venueTitle, date, start, end, priceCents, status, ...(admin ? { nickname, contactPhone: order.contactPhone || '' } : {}) };
}
async function get(reader, id) {
 return (await reader.collection(COLLECTION).doc(id).get()).data || null;
}
async function put(reader, id, data) {
 await reader.collection(COLLECTION).doc(id).set({ data });
}
async function present(cloud, spaces) {
 const ids = [...new Set(spaces.map(space => space.coverFileID).filter(Boolean))];
 const urls = new Map();
 for (let i = 0; i < ids.length; i += 50) {
  try {
   const { fileList } = await cloud.getTempFileURL({ fileList: ids.slice(i, i + 50).map(fileID => ({ fileID, maxAge: 600 })) });
   for (const file of fileList || []) {
    if (file.status === 0 && /^https:\/\//.test(file.tempFileURL || '')) urls.set(file.fileID, file.tempFileURL);
   }
  } catch (error) {
   console.warn('[venueBooking:cover]', error.errCode || 'UNAVAILABLE');
  }
 }
 return spaces.map(space => ({ ...space, coverUrl: urls.get(space.coverFileID) || '' }));
}
function createService(cloud, findMember, appId, now = Date.now, env = process.env) {
 const db = cloud.database({ throwOnNotFound: false });
 const notifications = createNotifications(cloud, COLLECTION, findMember, env);
 return async function(event = {}) {
  const { OPENID, APPID } = cloud.getWXContext();
  if (!OPENID || (APPID && APPID !== appId)) throw Error('FORBIDDEN');
  const { action, date, venueId } = event;
  const today = dateAt(now());
  const lastDay = dateAt(now() + 29 * DAY_MS);
  const validVenueId = typeof venueId === 'string' &&
   (ACTIVE_SPACES.some(space => space.id === venueId) || CUSTOM_VENUE_ID.test(venueId));
  const configId = 'venue_' + (validVenueId ? venueId : '');
  if (action === 'list') {
   const spaces = await listVenues(db);
   return { venues: (await present(cloud, spaces.filter(item => item.state !== 'hidden')))
    .map(({ coverFileID, rules, slots, ...item }) => item) };
  }
  if (action === 'detail') {
   if (!validVenueId || !validDate(date) || date < today || date > lastDay) throw Error('INVALID_DATE_OR_VENUE');
   const config = resolveVenue(venueId, await get(db, configId));
   if (!config || config.state === 'hidden') throw Error('VENUE_HIDDEN');
   const calendar = await get(db, 'day_' + venueId + '_' + date);
   const [detail] = await present(cloud, [config]);
   const { coverFileID, ...publicDetail } = detail;
   return { venue: publicDetail, today, lastDay, slots: config.slots.map(slot => {
    const open = config.state === 'published' && startAt(date, slot.start) > now();
    const remaining = open ? remainingCapacity(slot, calendar?.slots || [], config.capacity) : 0;
    return { ...slot, remaining, available: remaining > 0 };
   }) };
  }
  const member = await findMember(db, OPENID);
  if (!member || (member.status && member.status !== 'active')) throw Error('REGISTER_REQUIRED');
  const admin = ['admin', 'superadmin'].includes(member.role) && !member.accountClosureRequestedAt;
  if (['adminList', 'create', 'save', 'delete', 'adminOrders', 'markPaid', 'adminCancel', 'subscribeBookingNotifications'].includes(action) && !admin) throw Error('FORBIDDEN');
  if (action === 'subscribeBookingNotifications') {
   if (member.isTest === true) throw Error('FORBIDDEN');
   if (!notifications.templateId || event.templateId !== notifications.templateId) throw Error('NOTIFICATION_NOT_CONFIGURED');
   const key = createHash('sha256').update(member._id).digest('hex');
   await put(db, 'subscription_' + key, {
    kind: 'booking_subscription', openid: OPENID, memberId: member._id, templateId: notifications.templateId
   });
   return { saved: true };
  }
  if (action === 'adminList') {
   return { notificationTemplateId: member.isTest === true ? '' : notifications.templateId,
    venues: await present(cloud, await listVenues(db)) };
  }
  if (['create', 'save', 'delete'].includes(action)) {
   if (!validVenueId || (action === 'create' && !CUSTOM_VENUE_ID.test(venueId))) throw Error('INVALID_DATE_OR_VENUE');
   return db.runTransaction(async tx => {
    const existing = await get(tx, configId);
    const current = resolveVenue(venueId, existing);
    const changed = { updatedAt: new Date(now()), updatedBy: member._id };
    if (action === 'delete') {
     if (existing?.deletedAt) return { saved: true };
     if (!current) throw Error('INVALID_DATE_OR_VENUE');
     await put(tx, configId, { kind: 'venue', venueId, deletedAt: changed.updatedAt, ...changed });
     return { saved: true };
    }
    if (action === 'create' && existing && current) return { saved: true };
    if (existing?.deletedAt || (action === 'save' && !current)) throw Error('VENUE_HIDDEN');
    const settings = fields(event);
    if (action === 'save' && settings.requireContactPhone === undefined) settings.requireContactPhone = current.requireContactPhone;
    if (action === 'create') {
     const title = typeof event.title === 'string' ? event.title.trim() : '';
     const { capacity } = event;
     if (!title || title.length > 40) throw Error('INVALID_VENUE_TITLE');
     if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100) throw Error('INVALID_VENUE_CAPACITY');
     await put(tx, configId, { kind: 'venue', venueId, title, capacity, ...settings, ...changed });
    } else {
     const identity = CUSTOM_VENUE_ID.test(venueId) ? { title: current.title, capacity: current.capacity } : {};
     await put(tx, configId, { kind: 'venue', venueId, ...identity, ...settings, ...changed });
    }
    return { saved: true };
   });
  }
  if (action === 'resolveContactPhone') {
   if (!validVenueId) throw Error('INVALID_DATE_OR_VENUE');
   const current = resolveVenue(venueId, await get(db, configId));
   if (!current || current.state !== 'published' || !current.requireContactPhone) throw Error('VENUE_UNAVAILABLE');
   if (typeof event.code !== 'string' || !event.code || event.code.length > 128) throw Error('INVALID_PHONE_CODE');
   let response;
   try { response = await cloud.openapi.phonenumber.getPhoneNumber({ code: event.code }); }
   catch (error) { throw Error('PHONE_AUTH_FAILED'); }
   const info = response?.phoneInfo || response?.phone_info;
   const phone = normalizeContactPhone(info?.phoneNumber || info?.phone_number || info?.purePhoneNumber || info?.pure_phone_number);
   if (!phone) throw Error('PHONE_AUTH_FAILED');
   return { phone };
  }
  if (action === 'book') {
   if (!validVenueId || !validDate(date) || date < today || date > lastDay) throw Error('INVALID_DATE_OR_VENUE');
   const { start, end, priceCents, requestId } = event;
   if (typeof requestId !== 'string' || !/^[a-z0-9]{12,64}$/.test(requestId)) throw Error('INVALID_REQUEST');
   const bookingId = 'order_' + createHash('sha256').update(member._id + ':' + requestId).digest('hex');
   const calendarId = 'day_' + venueId + '_' + date;
   const { booking, newOrder } = await db.runTransaction(async tx => {
    const existing = await get(tx, bookingId);
    if (existing) {
     if (existing.venueId !== venueId || existing.date !== date || existing.start !== start || existing.end !== end ||
      existing.priceCents !== priceCents) throw Error('INVALID_REQUEST');
     return { booking: publicOrder(existing, false) };
    }
    const current = resolveVenue(venueId, await get(tx, configId));
    if (!current || current.state !== 'published') throw Error('VENUE_UNAVAILABLE');
    if (current.priceCents !== priceCents) throw Error('PRICE_CHANGED');
    const contactPhone = current.requireContactPhone ? normalizeContactPhone(event.contactPhone) : '';
    if (current.requireContactPhone && !contactPhone) throw Error('CONTACT_PHONE_REQUIRED');
    const slot = current.slots.find(item => item.start === start && item.end === end);
    if (!slot || startAt(date, slot.start) <= now()) throw Error('SLOT_UNAVAILABLE');
    const calendar = await get(tx, calendarId);
    const held = calendar?.slots || [];
    if (!remainingCapacity(slot, held, current.capacity)) throw Error('SLOT_UNAVAILABLE');
    const order = { kind: 'order', bookingId, venueId, venueTitle: current.title, date, start, end, priceCents,
     ...(contactPhone ? { contactPhone } : {}), status: 'booked', memberId: member._id, nickname: member.nickname || 'Club成员', createdAt: new Date(now()) };
    await put(tx, calendarId, { kind: 'day', slots: held.concat({ ...slot, bookingId }) });
    await put(tx, bookingId, order);
    return { booking: publicOrder(order, false), newOrder: order };
   });
   if (newOrder && member.isTest !== true) {
    await notifications.send(db, newOrder).catch(error => {
     console.warn('[venueBooking:notify]', error.errCode || error.code || 'LOOKUP_FAILED');
    });
   }
   return { booking };
  }
  if (action === 'mine' || action === 'adminOrders') {
   if (action === 'adminOrders' && !validDate(date)) throw Error('INVALID_DATE_OR_VENUE');
   const offset = event.offset ?? 0;
   if (!Number.isSafeInteger(offset) || offset < 0) throw Error('INVALID_REQUEST');
   const filter = action === 'mine' ? { memberId: member._id } : { date };
   const { data } = await db.collection(COLLECTION).where({ kind: 'order', ...filter })
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc').skip(offset).limit(41).get();
   return { orders: data.slice(0, 40).map(order => publicOrder(order, action === 'adminOrders')),
    nextOffset: data.length > 40 ? offset + 40 : null };
  }
  if (['cancel', 'adminCancel', 'markPaid'].includes(action)) {
   if (typeof event.bookingId !== 'string' || !/^order_[a-f0-9]{64}$/.test(event.bookingId)) throw Error('INVALID_REQUEST');
   return db.runTransaction(async tx => {
    const order = await get(tx, event.bookingId);
    if (!order || (action === 'cancel' && order.memberId !== member._id)) throw Error('FORBIDDEN');
    if (action === 'markPaid') {
     if (order.status === 'paid') return { saved: true };
     if (order.status !== 'booked') throw Error('ORDER_CLOSED');
     await tx.collection(COLLECTION).doc(event.bookingId).update({ data: { status: 'paid', paidAt: new Date(now()), paidBy: member._id } });
     return { saved: true };
    }
    if (order.status === 'cancelled') return { saved: true };
    if (order.status !== 'booked' || (action === 'cancel' && startAt(order.date, order.start) <= now())) throw Error('ORDER_CLOSED');
    const calendarId = 'day_' + order.venueId + '_' + order.date;
    const calendar = await get(tx, calendarId);
    await put(tx, calendarId, { kind: 'day', slots: (calendar?.slots || []).filter(slot => slot.bookingId !== order.bookingId) });
    await tx.collection(COLLECTION).doc(event.bookingId).update({ data: { status: 'cancelled', contactPhone: '', cancelledAt: new Date(now()), cancelledBy: member._id } });
    return { saved: true };
   });
  }
  throw Error('UNSUPPORTED_ACTION');
 };
}

module.exports = { createService };
