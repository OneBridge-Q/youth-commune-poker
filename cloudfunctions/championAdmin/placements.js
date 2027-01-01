const crypto = require('crypto');
const { countVisitDays } = require('./awardVisitDays');

const POINTS = { 1: 3, 2: 1 };
const DEEP_POINTS = { 1: 4, 2: 2, 3: 1 };
const SLOTS = { 1: 'firstPlacement', 2: 'secondPlacement', 3: 'thirdPlacement' };
const CO_CHAMPION_SLOT = 'coChampionPlacement';
const CO_RUNNER_UP_SLOT = 'coRunnerUpPlacement';
const PLACEMENT_SLOTS = [SLOTS[1], CO_CHAMPION_SLOT, SLOTS[2], CO_RUNNER_UP_SLOT, SLOTS[3]];

function placementSlot(place, coChampion = false, coRunnerUp = false) {
 if (![1, 2, 3].includes(place) ||
     typeof coChampion !== 'boolean' || typeof coRunnerUp !== 'boolean' ||
     (coChampion && place !== 1) || (coRunnerUp && place !== 2)) return null;
 return coChampion ? CO_CHAMPION_SLOT : coRunnerUp ? CO_RUNNER_UP_SLOT : SLOTS[place];
}

function placementLabel(record) {
 if (record.place === 3) return '季军';
 if (record.place === 2) return record.coRunnerUp === true ? '亚军搭档' : '亚军';
 return record.coChampion === true ? '冠军搭档' : '冠军';
}

function trophy(record) {
 const type = record.deepStack ? '深筹赛' : { sng: '单场SNG', weekly: '周赛', monthly: '月赛' }[record.competitionType];
 const title = record.place === 3 ? '季军' : record.place === 2 ? '亚军' : '冠军';
 return type ? type + title + '奖杯' : title + '荣誉';
}

function assertAdmin(actor, storeId) {
 if (!actor || (actor.status && actor.status !== 'active')) throw Error('FORBIDDEN');
 if (actor.role === 'superadmin') return;
 if (actor.role !== 'admin' || !storeId || actor.storeId !== storeId) throw Error('WRONG_STORE');
}

async function get(tx, collection, id) {
 return (await tx.collection(collection).doc(id).get()).data;
}

async function eligibleActivity(tx, actorId, activityId) {
 const activity = await get(tx, 'activities', activityId);
 if (!activity) throw Error('ACTIVITY_NOT_FOUND');
 assertAdmin(await get(tx, 'members', actorId), activity.storeId);
 const begins = new Date(activity.startsAt || activity.startDate + 'T' + activity.startTime + ':00+08:00').getTime();
 if (activity.status !== 'published' || activity.isTest === true || !Number.isFinite(begins) || begins > Date.now()) {
  throw Error('ACTIVITY_NOT_ELIGIBLE');
 }
 return activity;
}

async function checkedInMember(tx, activity, activityId, memberId) {
 const signupHash = crypto.createHash('sha256').update(activityId + ':' + memberId).digest('hex');
 const signup = await get(tx, 'activity_signups', 'as_' + signupHash.slice(0, 36));
 if (!signup || signup.activityId !== activityId || signup.memberId !== memberId ||
     !['applied', 'attendance_only'].includes(signup.status) || signup.isTest === true ||
     !signup.attendance || signup.attendance.status !== 'checked_in' || signup.attendance.isTest === true) {
  throw Error('CHECK_IN_REQUIRED');
 }
 const member = await get(tx, 'members', memberId);
 if (!member || member.storeId !== activity.storeId || (member.status && member.status !== 'active') || member.isTest === true) {
  throw Error('MEMBER_NOT_ELIGIBLE');
 }
 return member;
}

async function awardPlacement(db, actorId, activityId, memberId, place, coChampion = false, coRunnerUp = false, deepStack = false) {
 const slot = placementSlot(place, coChampion, coRunnerUp);
 const points = (deepStack ? DEEP_POINTS : POINTS)[place];
 if (!slot || !points || (deepStack && (coChampion || coRunnerUp))) throw Error('INVALID_INPUT');
 const awardId = 'sng_' + crypto.randomBytes(16).toString('hex');
 return db.runTransaction(async tx => {
  const activity = await eligibleActivity(tx, actorId, activityId);
  const existing = activity[slot];
  if (existing && existing.memberId === memberId) {
   const award = await get(tx, 'champion_awards', existing.awardId);
   if (award && award.points !== points) throw Error('PLACEMENT_TAKEN');
   return { id: existing.awardId, unchanged: true };
  }
  if (existing || PLACEMENT_SLOTS.some(key => (activity[key] || {}).memberId === memberId)) {
   throw Error('PLACEMENT_TAKEN');
  }

  const member = await checkedInMember(tx, activity, activityId, memberId);
  const now = new Date();
  const score = Number.isFinite(member.skillPoints) ? member.skillPoints : 0;
  const posterScores = { skill: score + points, charisma: await countVisitDays(db, memberId, now) };
  await tx.collection('activities').doc(activityId).update({ data: { [slot]: { awardId, memberId } } });
  await tx.collection('champion_awards').doc(awardId).set({ data: {
   activityId, memberId, memberName: member.nickname || 'Club成员', storeId: activity.storeId,
   eventName: activity.title, competitionType: 'sng', place, coChampion, coRunnerUp, ...(deepStack ? { deepStack: true } : {}), points, posterScores, isTest: false,
   status: 'verified', source: 'sng_placement', createdBy: actorId, reviewedBy: actorId,
   certificateId: 'RC-' + awardId.slice(4, 20).toUpperCase(),
   awardedAt: now, createdAt: now, reviewedAt: now, updatedAt: now
  } });
  await tx.collection('members').doc(memberId).update({ data: { skillPoints: score + points } });
  return { id: awardId, points };
 });
}

async function voidPlacement(db, actorId, awardId) {
 return db.runTransaction(async tx => {
  const award = await get(tx, 'champion_awards', awardId);
  if (!award || award.source !== 'sng_placement') throw Error('NOT_FOUND');
  assertAdmin(await get(tx, 'members', actorId), award.storeId);
  if (award.status === 'voided') return { id: awardId, status: 'voided' };

  const activity = await get(tx, 'activities', award.activityId);
  const slot = placementSlot(award.place, award.coChampion === true, award.coRunnerUp === true);
  if (!activity || activity.storeId !== award.storeId || !slot || !activity[slot] ||
      activity[slot].awardId !== awardId || activity[slot].memberId !== award.memberId || award.status !== 'verified') {
   throw Error('INVALID_TRANSITION');
  }
  const member = await get(tx, 'members', award.memberId);
  if (!member) throw Error('MEMBER_NOT_FOUND');
  const score = Number.isFinite(member.skillPoints) ? member.skillPoints : 0;
  const now = new Date();
  await tx.collection('activities').doc(award.activityId).update({ data: { [slot]: db.command.remove() } });
  await tx.collection('members').doc(award.memberId).update({ data: { skillPoints: Math.max(0, score - award.points) } });
  await tx.collection('champion_awards').doc(awardId).update({ data: {
   status: 'voided', voidedBy: actorId, voidedAt: now, updatedAt: now
  } });
  return { id: awardId, status: 'voided' };
 });
}

async function restoreActivityEliminations(db, actorId, activityId) {
 return db.runTransaction(async tx => {
  const activity = await get(tx, 'activities', activityId);
  const records = activity?.skillEliminations || [];
  const restoredAt = new Date();
  const totals = new Map();
  const missing = [];
  const updatedRecords = [];
  for (const record of records) {
   if (record.points !== -1 || record.restoredAt) {
    updatedRecords.push(record);
    continue;
   }
   const member = await get(tx, 'members', record.memberId);
   if (!member) {
    missing.push(record.memberId);
    updatedRecords.push(record);
    continue;
   }
   const score = Number.isFinite(member.skillPoints) ? member.skillPoints : 0;
   totals.set(record.memberId, (totals.get(record.memberId) ?? score) + 1);
   updatedRecords.push({ ...record, restoredAt, restoredBy: actorId });
  }
  for (const [memberId, skillPoints] of totals) {
   await tx.collection('members').doc(memberId).update({ data: { skillPoints } });
  }
  const restored = updatedRecords.filter(record => record.restoredAt === restoredAt).length;
  if (restored) {
   await tx.collection('activities').doc(activityId).update({ data: { skillEliminations: updatedRecords } });
  }
  return { restored, missing: missing.length };
 });
}

async function restoreEliminations(db, actorId, cursor) {
 const filter = { skillEliminations: db.command.exists(true) };
 if (cursor) filter._id = db.command.gt(cursor);
 const batchSize = 5;
 const { data } = await db.collection('activities').where(filter).orderBy('_id', 'asc')
  .field({ _id: true }).limit(batchSize).get();
 let restored = 0;
 let missing = 0;
 for (const activity of data) {
  const result = await restoreActivityEliminations(db, actorId, activity._id);
  restored += result.restored;
  missing += result.missing;
 }
 return { restored, missing, nextCursor: data.length === batchSize ? data[data.length - 1]._id : null };
}

module.exports = { awardPlacement, voidPlacement, trophy, placementLabel, restoreEliminations, restoreActivityEliminations, PLACEMENT_SLOTS };
