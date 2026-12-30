'use strict';

const { createHash, randomBytes } = require('crypto');
const cloud = require('wx-server-sdk');
const QRCode = require('qrcode');
const { findMember, APP_ID } = require('./memberLookup');
const { createNotifications } = require('./notifications');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const notifications = createNotifications(cloud);
const db = cloud.database({ throwOnNotFound: false });
const rewards = db.collection('member_rewards');

const subscription = memberId => rewards.doc(
 'sub_' + createHash('sha256').update(memberId).digest('hex').slice(0, 32)
);

const types = ['chips', 'ticket', 'rebuy'];
const active = member => member && member.isTest !== true && member.storeId && (!member.status || member.status === 'active');
const admin = member => active(member) && ['admin', 'superadmin'].includes(member.role);
const scoped = (actor, storeId) => admin(actor) && (actor.role === 'superadmin' || actor.storeId === storeId);
const validId = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const summary = row => ({
 id: row._id, type: row.type, quantity: row.quantity, status: row.status,
 issuedAt: row.issuedAt, redeemedAt: row.redeemedAt
});

exports.main = async (event = {}) => {
 const ctx = cloud.getWXContext();
 if (ctx.APPID && ctx.APPID !== APP_ID) throw Error('APP_ID_MISMATCH');
 const actor = await findMember(db, ctx.OPENID);
 if (!active(actor)) throw Error('FORBIDDEN');
 const { action, id } = event;

 if (action === 'subscribe') {
  if (!notifications.templateId || event.templateId !== notifications.templateId) throw Error('NOTIFICATION_UNAVAILABLE');
  await subscription(actor._id).set({ data: { openid: ctx.OPENID } });
  return { saved: true };
 }

 if (action === 'list') {
  const filter = { memberId: actor._id };
  const cursor = event.cursor;
  if (cursor && !validId(cursor)) throw Error('INVALID_REWARD');
  const page = await rewards.where(cursor ? { ...filter, _id: db.command.gt(cursor) } : filter)
   .orderBy('_id', 'asc').limit(21).get();
  const rows = page.data.slice(0, 20);
  const totals = cursor ? null : (await rewards.aggregate().match({ ...filter, status: 'available' })
   .group({ _id: '$type', quantity: db.command.aggregate.sum('$quantity') }).end()).list;
  return {
   totals, rows: rows.map(summary), templateId: notifications.templateId,
   nextCursor: page.data.length > 20 ? rows[19]._id : ''
  };
 }

 if (action === 'code') {
  if (!validId(id)) throw Error('INVALID_REWARD');
  const nonce = randomBytes(16).toString('hex');
  const qr = await QRCode.toBuffer('redcircle:reward:' + id + ':' + nonce, { width: 360 });
  const expiresAt = Date.now() + 120000;
  const result = await rewards.where({ _id: id, memberId: actor._id, status: 'available' })
   .update({ data: { nonce, expiresAt } });
  if (!result.stats.updated) throw Error('REWARD_UNAVAILABLE');
  return { image: qr.toString('base64'), expiresAt };
 }

 if (!admin(actor)) throw Error('FORBIDDEN');
 if (action === 'issue') {
  const { memberId, type, quantity, requestId } = event;
  if (typeof memberId !== 'string' || !memberId || memberId.length > 128 ||
      !types.includes(type) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000 ||
      typeof requestId !== 'string' || !/^[a-z0-9-]{16,64}$/.test(requestId)) throw Error('INVALID_REWARD');
  const rewardId = createHash('sha256').update(JSON.stringify([actor._id, requestId])).digest('hex').slice(0, 32);
  const created = await db.runTransaction(async tx => {
   const members = tx.collection('members');
   const live = (await members.doc(actor._id).get()).data;
   const target = (await members.doc(memberId).get()).data;
   if (!active(target) || !scoped(live, target.storeId)) throw Error('FORBIDDEN');
   const ref = tx.collection('member_rewards').doc(rewardId);
   const existing = (await ref.get()).data;
   if (existing) {
    if (existing.memberId !== memberId || existing.type !== type || existing.quantity !== quantity) {
     throw Error('INVALID_REWARD');
    }
    return false;
   }
   await ref.set({ data: {
    memberId, memberName: target.nickname || 'Club成员', memberNo: target.memberNo || '',
    storeId: target.storeId, type, quantity, status: 'available', issuedBy: live._id,
    issuedAt: db.serverDate()
   } });
   return true;
  });
  let notified = false;
  if (created && notifications.templateId) {
   try {
    const { data: recipient } = await subscription(memberId).get();
    if (recipient && (await findMember(db, recipient.openid))?._id === memberId) {
     await notifications.send(recipient.openid, type, quantity);
     notified = true;
    }
   } catch (error) {
    console.warn('[memberRewards:notify]', error.errCode || error.code || 'SEND_FAILED');
   }
  }
  return { issued: true, notified };
 }

 if (action === 'preview' || action === 'redeem') {
  const match = typeof event.code === 'string' &&
   /^redcircle:reward:([a-f0-9]{32}):([a-f0-9]{32})$/.exec(event.code);
  if (!match) throw Error('INVALID_CODE');
  const [, rewardId, nonce] = match;
  function check(row, live) {
   if (!row || !scoped(live, row.storeId) || row.nonce !== nonce) throw Error('INVALID_CODE');
   if (row.status === 'redeemed') throw Error('ALREADY_REDEEMED');
   if (row.status !== 'available' || row.expiresAt <= Date.now()) throw Error('CODE_EXPIRED');
  }
  if (action === 'preview') {
   const row = (await rewards.doc(rewardId).get()).data;
   check(row, actor);
   return { reward: { ...summary(row), memberName: row.memberName, memberNo: row.memberNo } };
  }
  return db.runTransaction(async tx => {
   const ref = tx.collection('member_rewards').doc(rewardId);
   const live = (await tx.collection('members').doc(actor._id).get()).data;
   const row = (await ref.get()).data;
   check(row, live);
   await ref.update({ data: { status: 'redeemed', redeemedBy: live._id, redeemedAt: db.serverDate() } });
   return { redeemed: true };
  });
 }
 throw Error('UNSUPPORTED_ACTION');
};
