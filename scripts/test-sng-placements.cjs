const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { awardScores } = require('../cloudfunctions/momentDetail/awardScores');
const { awardPlacement, voidPlacement, trophy, placementLabel, restoreActivityEliminations } = require('../cloudfunctions/championAdmin/placements');

const activity = { title: '红圈SNG', status: 'published', storeId: 'store', startsAt: new Date(0) };
const signupId = member => 'as_' + createHash('sha256').update('event:' + member).digest('hex').slice(0, 36);
const signup = member => ({
 activityId: 'event', memberId: member, status: 'applied',
 attendance: { status: 'checked_in', checkedInAt: new Date(0) }
});
const remove = Symbol('remove');
let records = {
 activities: { event: activity, test: { ...activity, isTest: true } },
 members: {
  admin: { role: 'admin', storeId: 'store' }, other: { role: 'admin', storeId: 'other' },
  a: { storeId: 'store' }, b: { storeId: 'store', skillPoints: 5 }, c: { storeId: 'store' }
 },
 activity_signups: { [signupId('a')]: signup('a'), [signupId('b')]: signup('b') },
 champion_awards: {},
 store_checkins: { duplicate: { memberId: 'a', kind: 'visit', day: '1970-01-01', checkedInAt: new Date(0) } }
};
let failAwardWrite = false;
const db = {
 command: { remove: () => remove, in: values => ({ values }) },
 collection: name => ({
  where(filter) {
   const query = {
    field: () => query,
    orderBy: () => query,
    limit: () => query,
    get: async () => ({
     data: Object.entries(records[name]).map(([_id, row]) => ({ _id, ...row })).filter(row =>
      Object.entries(filter).every(([key, expected]) => {
       const actual = key.split('.').reduce((value, part) => value?.[part], row);
       return expected?.values ? expected.values.includes(actual) : actual === expected;
      })
     )
    })
   };
   return query;
  }
 }),
 async runTransaction(work) {
  const copy = structuredClone(records);
  const result = await work({
   collection: name => ({
    doc: id => ({
     get: async () => ({ data: copy[name][id] }),
     set: async ({ data }) => {
      if (failAwardWrite) throw Error('SIMULATED_WRITE_FAILURE');
      copy[name][id] = data;
     },
     update: async ({ data }) => {
      for (const [key, value] of Object.entries(data)) {
       if (value === remove) delete copy[name][id][key];
       else copy[name][id][key] = value;
      }
     }
    })
   })
  });
  records = copy;
  return result;
 }
};
const award = (member, place, actor = 'admin', event = 'event') => awardPlacement(db, actor, event, member, place);

async function test() {
 await assert.rejects(award('a', 1, 'other'), /WRONG_STORE/);
 await assert.rejects(award('a', 1, 'admin', 'test'), /ACTIVITY_NOT_ELIGIBLE/);
 await assert.rejects(award('c', 1), /CHECK_IN_REQUIRED/);
 failAwardWrite = true;
 await assert.rejects(award('a', 1), /SIMULATED_WRITE_FAILURE/);
 assert.equal(records.activities.event.firstPlacement, undefined);
 assert.equal(records.members.a.skillPoints, undefined);
 failAwardWrite = false;

 const first = await award('a', 1);
 assert.equal(records.members.a.skillPoints, 3);
 assert.deepEqual(records.champion_awards[first.id].posterScores, { skill: 3, charisma: 1 });
 assert.equal(trophy(records.champion_awards[first.id]), '单场SNG冠军奖杯');
 assert.deepEqual(await award('a', 1), { id: first.id, unchanged: true });
 assert.equal(records.members.a.skillPoints, 3);
 await assert.rejects(award('a', 2), /PLACEMENT_TAKEN/);
 await assert.rejects(award('b', 1), /PLACEMENT_TAKEN/);
 const second = await award('b', 2);
 assert.equal(records.members.b.skillPoints, 6);
 assert.deepEqual(records.champion_awards[second.id].posterScores, { skill: 6, charisma: 1 });
 assert.equal(trophy(records.champion_awards[second.id]), '单场SNG亚军奖杯');

 await assert.rejects(voidPlacement(db, 'other', first.id), /WRONG_STORE/);
 await voidPlacement(db, 'admin', second.id);
 await voidPlacement(db, 'admin', second.id);
 assert.equal(records.members.b.skillPoints, 5);
 assert.equal(records.champion_awards[second.id].status, 'voided');
 const replacement = await award('b', 2);
 assert.notEqual(replacement.id, second.id);
 assert.equal(records.members.b.skillPoints, 6);
 await assert.rejects(awardPlacement(db, 'admin', 'event', 'b', 1, true), /PLACEMENT_TAKEN/);
 await voidPlacement(db, 'admin', replacement.id);
 const coChampion = await awardPlacement(db, 'admin', 'event', 'b', 1, true);
 assert.equal(records.members.b.skillPoints, 8);
 assert.deepEqual(records.champion_awards[second.id].posterScores, { skill: 6, charisma: 1 });
 assert.equal(records.activities.event.firstPlacement.awardId, first.id);
 assert.equal(records.activities.event.coChampionPlacement.awardId, coChampion.id);
 assert.equal(trophy(records.champion_awards[coChampion.id]), '单场SNG冠军奖杯');
 assert.deepEqual(await awardPlacement(db, 'admin', 'event', 'b', 1, true),
  { id: coChampion.id, unchanged: true });
 // Four separate award slots: champion, champion partner, runner-up, runner-up partner.
 records.members.d = { storeId: 'store', skillPoints: 12 };
 await assert.rejects(awardPlacement(db, 'admin', 'event', 'd', 2, false, true), /CHECK_IN_REQUIRED/);
 records.activity_signups[signupId('c')] = signup('c');
 records.activity_signups[signupId('d')] = signup('d');
 const runner = await award('c', 2);
 await assert.rejects(awardPlacement(db, 'other', 'event', 'd', 2, false, true), /WRONG_STORE/);
 await assert.rejects(awardPlacement(db, 'admin', 'event', 'd', 1, false, true), /INVALID_INPUT/);
 await assert.rejects(awardPlacement(db, 'admin', 'event', 'd', 2, true, true), /INVALID_INPUT/);
 await assert.rejects(awardPlacement(db, 'admin', 'event', 'c', 2, false, true), /PLACEMENT_TAKEN/);
 const runnerPartner = await awardPlacement(db, 'admin', 'event', 'd', 2, false, true);
 assert.equal(runnerPartner.points, 1);
 assert.equal(records.members.d.skillPoints, 13);
 const partnerAward = records.champion_awards[runnerPartner.id];
 assert.equal(partnerAward.place, 2);
 assert.equal(partnerAward.coRunnerUp, true);
 assert.equal(partnerAward.coChampion, false);
 assert.equal(trophy(partnerAward), '单场SNG亚军奖杯');
 assert.equal(placementLabel(partnerAward), '亚军搭档');
 assert.deepEqual(partnerAward.posterScores, { skill: 13, charisma: 1 });
 assert.equal(records.activities.event.coRunnerUpPlacement.awardId, runnerPartner.id);
 assert.equal(records.activities.event.secondPlacement.awardId, runner.id);
 assert.deepEqual(await awardPlacement(db, 'admin', 'event', 'd', 2, false, true),
  { id: runnerPartner.id, unchanged: true });
 assert.equal(records.members.d.skillPoints, 13);
 await assert.rejects(awardPlacement(db, 'admin', 'event', 'a', 2, false, true), /PLACEMENT_TAKEN/);
 await assert.rejects(voidPlacement(db, 'other', runnerPartner.id), /WRONG_STORE/);
 await voidPlacement(db, 'admin', runnerPartner.id);
 await voidPlacement(db, 'admin', runnerPartner.id);
 assert.equal(records.members.d.skillPoints, 12);
 assert.equal(records.activities.event.coRunnerUpPlacement, undefined);
 assert.equal(records.activities.event.secondPlacement.awardId, runner.id);
 assert.equal(records.members.c.skillPoints, 1);
 assert.equal(records.champion_awards[runnerPartner.id].status, 'voided');
 assert.deepEqual(records.champion_awards[runnerPartner.id].posterScores, { skill: 13, charisma: 1 });
 console.log('PASS runner-up partner: separate slot, +1 snapshot, idempotency, duplicate/store/sign-in checks, independent revocation');
 records.members.b.skillPoints -= 1;
 records.activities.event.skillEliminations = [
  { memberId: 'b', points: -1 }, { memberId: 'deleted', points: -1 },
  { memberId: 'a', points: -1, restoredAt: new Date(0) }
 ];
 assert.deepEqual(await restoreActivityEliminations(db, 'admin', 'event'), { restored: 1, missing: 1 });
 assert.equal(records.members.b.skillPoints, 8);
 assert.equal(records.members.a.skillPoints, 3);
 assert.equal(records.activities.event.skillEliminations[0].restoredBy, 'admin');
 assert.deepEqual(await restoreActivityEliminations(db, 'admin', 'event'), { restored: 0, missing: 1 });
 assert.equal(records.members.b.skillPoints, 8);
 assert.equal(records.champion_awards[coChampion.id].status, 'verified');
 await voidPlacement(db, 'admin', coChampion.id);
 assert.equal(records.activities.event.coChampionPlacement, undefined);
 assert.equal(records.members.b.skillPoints, 5);
 assert.equal(trophy({ competitionType: 'weekly', place: 1 }), '周赛冠军奖杯');
 assert.equal(trophy({ competitionType: 'monthly', place: 2 }), '月赛亚军奖杯');
 assert.equal(trophy({}), '冠军荣誉');

 const oldAward = { ...records.champion_awards[first.id] };
 delete oldAward.posterScores;
 const later = new Date(oldAward.awardedAt.getTime() + 1000);
 records.champion_awards.later = { ...oldAward, points: 1, awardedAt: later };
 records.store_checkins.later = { memberId: 'a', kind: 'visit', day: later.toISOString().slice(0,10), checkedInAt: later };
 assert.deepEqual(await awardScores(db, oldAward), { skill: 3, charisma: 1 });
 assert.deepEqual(await awardScores(db, records.champion_awards[first.id]), { skill: 3, charisma: 1 });
 console.log('SNG placement and trophy tests passed');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
