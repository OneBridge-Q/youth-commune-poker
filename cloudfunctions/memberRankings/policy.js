'use strict';
const OFFSET = 8 * 60 * 60 * 1000;
function dayAt(ms) { return new Date(ms + OFFSET).toISOString().slice(0, 10); }
function quarterAt(now) {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) throw new Error('INVALID_SERVER_TIME');
  const local = new Date(date.getTime() + OFFSET);
  const year = local.getUTCFullYear();
  const quarter = Math.floor(local.getUTCMonth() / 3) + 1;
  const month = (quarter - 1) * 3;
  const start = Date.UTC(year, month, 1) - OFFSET;
  const end = Date.UTC(year, month + 3, 1) - OFFSET;
  return { key: year + '-Q' + quarter, label: year + '年第' + quarter + '季度',
    start, end, startDate: dayAt(start), endDate: dayAt(end - 1),
    nextResetDate: dayAt(end), timezone: 'Asia/Shanghai' };
}
function isEligible(member) {
  return !!member && (member.status === undefined || member.status === 'active') &&
    member.isTest !== true && member.rankVisible !== false;
}
function visibleFilter(command, prefix) {
  const p = prefix || '';
  const active = {}; active[p + 'status'] = 'active';
  const legacy = {}; legacy[p + 'status'] = command.exists(false);
  const flags = {}; flags[p + 'isTest'] = command.neq(true); flags[p + 'rankVisible'] = command.neq(false);
  return command.and([command.or([active, legacy]), flags]);
}
function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
function publicRows(rows, memberId, offset = 0, firstRank = offset + 1) {
  let lastScore, rank = 0;
  return rows.map((row, index) => {
    const score = positive(row.score);
    if (!score) throw new Error('INVALID_RANKING_SCORE');
    if (score !== lastScore) rank = index === 0 ? firstRank : offset + index + 1;
    lastScore = score;
    return { key: 'row-' + (offset + index), rank, score,
      nickname: typeof row.nickname === 'string' && row.nickname.trim() ? Array.from(row.nickname).slice(0,32).join('') : 'Club成员',
      isMe: row._id === memberId };
  });
}
module.exports = { quarterAt, dayAt, isEligible, visibleFilter, positive, publicRows };
