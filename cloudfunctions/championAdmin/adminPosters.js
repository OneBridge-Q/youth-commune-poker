const {officialAward,validScores,profile,consentCurrent}=require('./adminPosterPolicy');
const SLOTS=[
 {key:'firstPlacement',place:1,coChampion:false,coRunnerUp:false},
 {key:'coChampionPlacement',place:1,coChampion:true,coRunnerUp:false},
 {key:'secondPlacement',place:2,coChampion:false,coRunnerUp:false},
 {key:'coRunnerUpPlacement',place:2,coChampion:false,coRunnerUp:true}
];
const validId=id=>typeof id==='string'&&!!id.trim()&&id.length<=120;
async function get(db,collection,id){
 return (await db.collection(collection).doc(id).get()).data;
}

// Read-only: activity slots are the authoritative placement links; no award or score writes.
async function readBatch(db,actor,activityId){
 if(!actor||!['admin','superadmin'].includes(actor.role)||
    (actor.status&&actor.status!=='active')||actor.isTest===true||actor.accountClosureRequestedAt)throw Error('FORBIDDEN');
 if(!validId(activityId))throw Error('INVALID_INPUT');
 const activity=await get(db,'activities',activityId).catch(()=>{throw Error('ACTIVITY_READ_FAILED');});
 if(!activity||activity._id!==activityId||!activity.storeId)throw Error('ACTIVITY_NOT_FOUND');
 if(actor.role!=='superadmin'&&actor.storeId!==activity.storeId)throw Error('WRONG_STORE');
 const begins=new Date(activity.startsAt||activity.startDate+'T'+activity.startTime+':00+08:00').getTime();
 if(activity.status!=='published'||activity.isTest===true||!Number.isFinite(begins)||begins>Date.now())throw Error('ACTIVITY_NOT_ELIGIBLE');
 const records=[],skipped=[];
 const links=SLOTS.map(s=>({...s,link:activity[s.key]})).filter(s=>s.link);
 for(const slot of links){
  const {key,place,coChampion,coRunnerUp,link}=slot;
  const skip=reason=>skipped.push({slot:key,reason});
  if(!validId(link.awardId)||!validId(link.memberId)||
     links.some(other=>other.key!==key&&(other.link.awardId===link.awardId||other.link.memberId===link.memberId))){
   skip('INVALID_PLACEMENT');continue;
  }
  // A dangling document or a failed read is local to this slot. Never return
  // unchecked data; continue checking the other independent placements.
  let award;
  try{award=await get(db,'champion_awards',link.awardId);}
  catch(e){skip('AWARD_READ_FAILED');continue;}
  if(!officialAward(award)||award._id!==link.awardId||award.memberId!==link.memberId||
     award.activityId!==activityId||award.storeId!==activity.storeId||award.place!==place||
     (award.coChampion===true)!==coChampion||(award.coRunnerUp===true)!==coRunnerUp){
   skip('INVALID_AWARD');continue;
  }
  // Historical reconstruction is intentionally not accepted for administrator exports.
  // Never substitute a current balance, zero, or an estimated score for a missing snapshot.
  if(!validScores(award.posterScores)){skip('MISSING_SNAPSHOT');continue;}
  let member;
  try{member=await get(db,'members',link.memberId);}
  catch(e){skip('MEMBER_READ_FAILED');continue;}
  const details=profile(member);
  if(!member||member._id!==link.memberId||member.storeId!==activity.storeId||!details){
   skip('PROFILE_UNAVAILABLE');continue;
  }
  if(!consentCurrent(award,member)){skip('CONSENT_REQUIRED');continue;}
  records.push({id:award._id,place,coChampion,coRunnerUp,nickname:details.nickname,avatarFileID:details.avatarFileID,
   posterScores:{skill:award.posterScores.skill,charisma:award.posterScores.charisma},
   certificateId:award.certificateId,awardedAt:new Date(award.awardedAt).toISOString()});
 }
 return {activityId,activityTitle:activity.title||'',records,skipped};
}
async function adminPosterBatch(db,actor,activityId){
 if(!actor||!validId(actor._id)||!validId(activityId))throw Error('INVALID_INPUT');
 // Recheck the caller's role and all linked documents within one read-only transaction.
 return db.runTransaction(async tx=>{
  const liveActor=await get(tx,'members',actor._id).catch(()=>{throw Error('ACTOR_READ_FAILED');});
  return readBatch(tx,liveActor,activityId);
 });
}
module.exports={adminPosterBatch};
