// Keep this module identical in momentDetail and championAdmin (separate cloud deployments).
const crypto = require('crypto');
const VERSION = 'admin-award-poster-v1';

function officialAward(award){
 return !!award && award.status==='verified' && award.isTest!==true &&
  award.source==='sng_placement' && award.competitionType==='sng' &&
  [1,2].includes(award.place) && (award.place===1 || award.coChampion!==true) && (award.place===2 || award.coRunnerUp!==true) &&
  typeof award.certificateId==='string' && !!award.certificateId.trim() &&
  !!award.awardedAt && Number.isFinite(new Date(award.awardedAt).getTime());
}
function validScores(scores){
 return !!scores && [scores.skill,scores.charisma].every(n=>Number.isSafeInteger(n)&&n>=0);
}
function profile(member){
 if(!member || (member.status&&member.status!=='active') || member.isTest===true ||
    member.accountClosureRequestedAt) return null;
 const {nickname,avatarFileID}=member;
 if(typeof nickname!=='string'||Array.from(nickname.trim()).length<2||
    Array.from(nickname.trim()).length>16||/[\x00-\x1f\x7f]/.test(nickname))return null;
 const validAvatar=typeof avatarFileID==='string'&&avatarFileID.length<=300&&
  /^cloud:\/\/[a-zA-Z0-9._-]+\/member-avatars\/[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(avatarFileID);
 return {nickname,avatarFileID:validAvatar?avatarFileID:''};
}
function profileHash(details){
 return crypto.createHash('sha256').update(JSON.stringify([details.nickname,details.avatarFileID])).digest('hex');
}
function consentCurrent(award,member){
 const details=profile(member),consent=award?.adminPosterConsent;
 return !!details&&!!consent&&consent.version===VERSION&&consent.granted===true&&
  consent.profileHash===profileHash(details);
}
function consentStatus(award,member){
 const eligible=officialAward(award);
 return {eligible,hasGrant:eligible&&award.adminPosterConsent?.granted===true,
  granted:eligible&&validScores(award.posterScores)&&consentCurrent(award,member)&&member.storeId===award.storeId,
  canGrant:eligible&&validScores(award.posterScores)&&!!profile(member)&&member.storeId===award.storeId};
}
module.exports={VERSION,officialAward,validScores,profile,profileHash,consentCurrent,consentStatus};
