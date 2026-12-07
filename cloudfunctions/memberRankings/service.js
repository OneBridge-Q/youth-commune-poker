'use strict';
const policy = require('./policy');
const { charismaRows } = require('./charisma');
const { findMember, APP_ID } = require('./memberLookup');
const PAGE_SIZE = 40;

// Store membership comes from the authenticated member, never a client storeId.
// System-wide ranking is a separate, explicit authenticated read API.
function resolveScope(event, member) {
  const scope = event.scope === undefined ? 'store' : event.scope;
  if (scope !== 'store' && scope !== 'system') throw new Error('INVALID_SCOPE');
  if (scope === 'system') return { scope, storeId: null, scopeLabel: '全系统' };
  const storeId = member.storeId;
  if (typeof storeId !== 'string' || !storeId.trim() || storeId.length > 128) {
    throw new Error('MEMBER_STORE_REQUIRED');
  }
  return { scope, storeId, scopeLabel: '红圈Club' };
}

function createService(cloud, now) {
  const db = cloud.database(), cmd = db.command;
  const clock = now || Date.now;
  function battlePipeline(selection) {
    let pipeline = db.collection('members').aggregate();
    if (selection.scope === 'store') pipeline = pipeline.match({ storeId: selection.storeId });
    return pipeline.match(policy.visibleFilter(cmd))
      .match({ skillPoints: cmd.gt(0) })
      .project({ _id: 1, nickname: 1, avatarFileID: 1, score: '$skillPoints' });
  }
  return async function(event) {
    event = event || {};
    const board = event.board || 'battle';
    if (board !== 'battle' && board !== 'charisma') throw new Error('INVALID_BOARD');
    const ctx = cloud.getWXContext();
    if (!ctx.OPENID) throw new Error('UNAUTHENTICATED');
    if (ctx.APPID && ctx.APPID !== APP_ID) throw new Error('APP_ID_MISMATCH');
    const member = await findMember(db, ctx.OPENID);
    if (!member) throw new Error('REGISTER_REQUIRED');
    if (member.status && member.status !== 'active') throw new Error('MEMBER_DISABLED');
    const selection = resolveScope(event, member);
    const serverNow = clock(), period = policy.quarterAt(serverNow);
    const offset = event.offset === undefined ? 0 : event.offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - PAGE_SIZE) {
      throw new Error('INVALID_RANKING_OFFSET');
    }
    if (board === 'charisma' && offset > 0 && event.periodKey !== period.key) {
      throw new Error('RANKING_PERIOD_CHANGED');
    }
    let rows, nextOffset, firstRank = offset + 1;
    if (board === 'charisma') {
      const ranked = await charismaRows(db, period, selection);
      rows = ranked.slice(offset, offset + PAGE_SIZE);
      nextOffset = offset + PAGE_SIZE < ranked.length ? offset + PAGE_SIZE : null;
      if (rows.length) firstRank = ranked.findIndex(row => row.score === rows[0].score) + 1;
    } else {
      const sorted = battlePipeline(selection).sort({ score: -1, _id: 1 });
      // Read one record on each side to detect ties and the end of the list.
      if (offset > 0) sorted.skip(offset - 1);
      const page = (await sorted.limit(PAGE_SIZE + (offset > 0 ? 2 : 1)).end()).list || [];
      const previous = offset > 0 ? page.shift() : null;
      rows = page.slice(0, PAGE_SIZE);
      nextOffset = page.length > PAGE_SIZE ? offset + PAGE_SIZE : null;
      if (rows.length && previous?.score === rows[0].score) {
        const higher = await battlePipeline(selection).match({ score: cmd.gt(rows[0].score) }).count('total').end();
        firstRank = (higher.list[0]?.total || 0) + 1;
      }
    }
    const fileIDs = [...new Set(rows.map(row => row.avatarFileID).filter(id =>
      typeof id === 'string' && /^cloud:\/\/[a-z0-9._-]+\/member-avatars\/[a-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(id)))];
    const avatars = new Map();
    if (fileIDs.length) {
      try {
        const { fileList } = await cloud.getTempFileURL({ fileList: fileIDs.map(fileID => ({ fileID, maxAge: 600 })) });
        for (const file of fileList || []) {
          if (file.status === 0 && /^https:\/\//.test(file.tempFileURL || '')) avatars.set(file.fileID, file.tempFileURL);
        }
      } catch (error) {
        console.warn('[memberRankings:avatars]', error.errCode || 'UNAVAILABLE');
      }
    }
    return {
      board, scope: selection.scope, storeId: selection.storeId, scopeLabel: selection.scopeLabel,
      period: board === 'charisma' ? period : null,
      updatedAt: new Date(serverNow).toISOString(), limit: PAGE_SIZE, nextOffset,
      rows: policy.publicRows(rows, member._id, offset, firstRank).map(function(row, index) {
        return { key: row.key, rank: row.rank, score: row.score, nickname: row.nickname,
          avatarSrc: avatars.get(rows[index].avatarFileID) || '' };
      }),
      scoringBasis: board === 'battle' ? 'lifetime-skill-points' : 'quarter-attendance-days'
    };
    // Read-only: no score/balance writes, friendship dependency or self placement card.
    // No missing-store fallback to the system-wide ranking.
  };
}
module.exports = { createService, resolveScope };
