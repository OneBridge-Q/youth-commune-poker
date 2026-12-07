const {countVisitDays,readPages}=require('./awardVisitDays');

async function historicalSkill(db,award,cutoff){
 const [awards,activities]=await Promise.all([
  readPages(db,'champion_awards',{
   memberId:award.memberId,source:'sng_placement',status:db.command.in(['verified','voided'])
  },{_id:true,awardedAt:true,voidedAt:true,points:true,status:true}),
  readPages(db,'activities',{'skillEliminations.memberId':award.memberId},{_id:true,skillEliminations:true})
 ]);
 const changes=[];
 function add(date,points){
  if(date&&new Date(date)<=cutoff)changes.push({at:new Date(date).getTime(),points});
 }
 for(const row of awards){
  if(![1,3].includes(row.points)||!row.awardedAt||(row.status==='voided'&&!row.voidedAt))return null;
  add(row.awardedAt,row.points);
  add(row.voidedAt,-row.points);
 }
 for(const activity of activities){
  for(const item of activity.skillEliminations||[]){
   if(item.memberId!==award.memberId||item.points!==-1)continue;
   if(!item.createdAt)return null;
   add(item.createdAt,-1);
   add(item.restoredAt,1);
  }
 }
 return changes.sort((a,b)=>a.at-b.at||b.points-a.points)
  .reduce((score,change)=>Math.max(0,score+change.points),0);
}

async function awardScores(db,award){
 if(award.posterScores)return award.posterScores;
 const cutoff=new Date(award.awardedAt);
 if(award.source!=='sng_placement'||!award.awardedAt||!Number.isFinite(cutoff.getTime()))return null;
 const [skill,charisma]=await Promise.all([
  historicalSkill(db,award,cutoff).catch(()=>null),
  countVisitDays(db,award.memberId,cutoff).catch(()=>null)
 ]);
 return {skill,charisma};
}

module.exports={awardScores};
