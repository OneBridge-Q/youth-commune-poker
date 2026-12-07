'use strict';

const PAGE_SIZE=100;

function dayAt(ms){
 return new Date(ms+28800000).toISOString().slice(0,10);
}

async function readPages(db,collection,filter,fields){
 const rows=[];
 let cursor='';
 while(true){
  const query=cursor?{...filter,_id:db.command.gt(cursor)}:filter;
  const {data}=await db.collection(collection).where(query).field(fields)
   .orderBy('_id','asc').limit(PAGE_SIZE).get();
  rows.push(...data);
  if(data.length<PAGE_SIZE)return rows;
  cursor=data[data.length-1]._id;
 }
}

async function countVisitDays(db,memberId,cutoff){
 const cutoffDay=dayAt(cutoff.getTime());
 const visits=await readPages(db,'store_checkins',{memberId,kind:'visit'},{_id:true,day:true,checkedInAt:true})
  .catch(error=>{
   const detail=[error?.errCode,error?.errMsg,error?.message].join(' ');
   if(/-502005|collection (?:does not exist|not exists?)/i.test(detail))return [];
   throw error;
  });
 const days=new Set(visits.filter(visit=>visit.checkedInAt ? new Date(visit.checkedInAt)<=cutoff : visit.day<cutoffDay).map(visit=>visit.day).filter(day=>/^\d{4}-\d{2}-\d{2}$/.test(day||'')));
 const signups=await readPages(db,'activity_signups',{
  memberId,status:db.command.in(['applied','attendance_only']),'attendance.status':'checked_in'
 },{_id:true,activityId:true,isTest:true,attendance:true});
 const ids=[...new Set(signups.filter(row=>row.isTest!==true&&row.attendance?.isTest!==true&&row.attendance?.checkedInAt&&new Date(row.attendance.checkedInAt)<=cutoff).map(row=>row.activityId).filter(Boolean))];
 for(let i=0;i<ids.length;i+=50){
  const {data}=await db.collection('activities').where({_id:db.command.in(ids.slice(i,i+50)),status:'published'})
   .field({_id:true,isTest:true,startDate:true,startsAt:true}).limit(50).get();
  for(const activity of data){
   if(activity.isTest===true)continue;
   const startsAt=activity.startsAt?new Date(activity.startsAt).getTime():NaN;
   if(Number.isFinite(startsAt))days.add(dayAt(startsAt));
   else if(/^\d{4}-\d{2}-\d{2}$/.test(activity.startDate||''))days.add(activity.startDate);
  }
 }
 return [...days].filter(day=>day<=cutoffDay).length;
}

module.exports={countVisitDays,readPages};
