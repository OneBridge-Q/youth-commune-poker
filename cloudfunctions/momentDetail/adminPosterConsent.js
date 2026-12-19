const {VERSION,officialAward,validScores,profile,profileHash,consentStatus}=require('./adminPosterPolicy');

// Only invoked by momentDetail for the authenticated award owner.
// Explicit grant/revocation changes consent metadata, not the award result or any points.
async function setAdminPosterConsent(db,memberId,awardId,grant){
 if(typeof grant!=='boolean')throw Error('INVALID_INPUT');
 return db.runTransaction(async tx=>{
  const member=(await tx.collection('members').doc(memberId).get()).data;
  const ref=tx.collection('champion_awards').doc(awardId);
  const award=(await ref.get()).data;
  if(!member||member._id!==memberId||!award||award._id!==awardId||award.memberId!==memberId||
     !officialAward(award))throw Error('NOT_FOUND');
  const details=profile(member);
  if(grant&&(!details||!validScores(award.posterScores)||member.storeId!==award.storeId))throw Error('POSTER_CONSENT_UNAVAILABLE');
  const consent={version:VERSION,granted:grant,profileHash:grant?profileHash(details):'',changedAt:new Date()};
  await ref.update({data:{adminPosterConsent:consent}});
  return {adminPosterConsent:consentStatus({...award,adminPosterConsent:consent},member)};
 });
}
module.exports={setAdminPosterConsent};
