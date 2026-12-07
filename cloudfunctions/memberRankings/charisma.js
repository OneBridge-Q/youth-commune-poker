'use strict';
const { dayAt, visibleFilter } = require('./policy');

const BATCH_SIZE = 20;
const PAGE_SIZE = 100;

async function scan(db, collection, filter, fields, consume) {
  let cursor;
  while (true) {
    const selection = cursor ? db.command.and([filter, { _id: db.command.gt(cursor) }]) : filter;
    const { data } = await db.collection(collection).where(selection)
      .field({ _id: true, ...fields }).orderBy('_id', 'asc').limit(PAGE_SIZE).get();
    for (const row of data) consume(row);
    if (data.length < PAGE_SIZE) return;
    cursor = data[data.length - 1]._id;
  }
}

async function charismaRows(db, period, selection) {
  const cmd = db.command;
  const memberDays = new Map();
  function record(memberId, day) {
    if (!memberId || !/^\d{4}-\d{2}-\d{2}$/.test(day || '') || day < period.startDate || day > period.endDate) return;
    if (!memberDays.has(memberId)) memberDays.set(memberId, new Set());
    memberDays.get(memberId).add(day);
  }

  const activityDays = new Map();
  await Promise.all([
    scan(db, 'store_checkins', {
      kind: 'visit', day: cmd.gte(period.startDate).and(cmd.lt(period.nextResetDate))
    }, { memberId: true, day: true }, row => record(row.memberId, row.day)).catch(error => {
      const detail = [error?.errCode, error?.errMsg, error?.message].join(' ');
      if (!/-502005|collection (?:does not exist|not exists?)/i.test(detail)) throw error;
    }),
    scan(db, 'activities', cmd.and([
      { status: 'published', isTest: cmd.neq(true) },
      cmd.or([
        { startsAt: cmd.gte(new Date(period.start)).and(cmd.lt(new Date(period.end))) },
        { startDate: cmd.gte(period.startDate).and(cmd.lt(period.nextResetDate)) }
      ])
    ]), { startsAt: true, startDate: true }, activity => {
      const startsAt = activity.startsAt ? new Date(activity.startsAt).getTime() : NaN;
      activityDays.set(activity._id, Number.isFinite(startsAt) ? dayAt(startsAt) : activity.startDate);
    })
  ]);

  const activityIds = Array.from(activityDays.keys());
  for (let i = 0; i < activityIds.length; i += BATCH_SIZE) {
    await scan(db, 'activity_signups', {
      activityId: cmd.in(activityIds.slice(i, i + BATCH_SIZE)),
      status: cmd.in(['applied', 'attendance_only']),
      'attendance.status': 'checked_in',
      isTest: cmd.neq(true),
      'attendance.isTest': cmd.neq(true)
    }, { memberId: true, activityId: true }, row => record(row.memberId, activityDays.get(row.activityId)));
  }

  const members = Array.from(memberDays.keys());
  const rows = [];
  for (let i = 0; i < members.length; i += BATCH_SIZE) {
    const filter = { _id: cmd.in(members.slice(i, i + BATCH_SIZE)) };
    if (selection.scope === 'store') filter.storeId = selection.storeId;
    await scan(db, 'members', cmd.and([filter, visibleFilter(cmd)]), { nickname: true, avatarFileID: true }, member => {
      rows.push({ _id: member._id, nickname: member.nickname, avatarFileID: member.avatarFileID, score: memberDays.get(member._id).size });
    });
  }
  return rows.sort((a, b) => b.score - a.score || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
}

module.exports = { charismaRows };
