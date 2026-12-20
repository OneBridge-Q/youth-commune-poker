'use strict';
const crypto=require('crypto');
const {findMember,APP_ID}=require('./memberLookup');
const {handleStoreCheckIn}=require('./storeCheckIn');
const STORE_ACTIONS=['storeCheckInStatus','storeCheckInCode','storeCheckIn'];
const PAGE=40;
const MEMBER_RESULTS=15;
const MAX=1000;
function id(v){return typeof v==='string'&&v.length>0&&v.length<=128;}
function digest(v){return crypto.createHash('sha256').update(v).digest('hex');}
function enrollmentId(activityId,memberId){return 'as_'+digest(activityId+':'+memberId).slice(0,36);}
function version(s){const n=s.attendance&&s.attendance.version;return Number.isInteger(n)&&n>=0?n:0;}
function state(s){return s.attendance&&s.attendance.status==='checked_in'?'checked_in':'not_checked_in';}
function start(a){const ms=new Date(a.startsAt||a.startDate+'T'+a.startTime+':00+08:00').getTime();return Number.isFinite(ms)?ms:NaN;}
function stamp(d){if(!d)return '';const n=new Date(d).getTime();return Number.isFinite(n)?new Date(n+28800000).toISOString().slice(0,16).replace('T',' '):'';}
function scope(m,a){if(!id(a.storeId))throw Error('ACTIVITY_STORE_REQUIRED');if(m.role!=='superadmin'&&a.storeId!==m.storeId)throw Error('WRONG_STORE');}
function assertActor(m){if(!m||!['admin','superadmin'].includes(m.role)||(m.status&&m.status!=='active'))throw Error('FORBIDDEN');if(m.role!=='superadmin'&&!id(m.storeId))throw Error('FORBIDDEN');}
function walkInOpen(activity,ms){
 const begins=start(activity);
 return activity.status==='published'&&Number.isFinite(begins)&&ms>=begins-7200000&&ms<begins+43200000;
}
function canBackfill(actor,activity,ms){
 return actor.role==='superadmin'&&activity.status==='published'&&start(activity)<=ms;
}
function requireBackfill(actor,activity,ms){
 if(actor.role!=='superadmin')throw Error('FORBIDDEN');
 if(!canBackfill(actor,activity,ms))throw Error('BACKFILL_NOT_OPEN');
}
function createService(cloud,clock){
 const db=cloud.database({throwOnNotFound:false}),now=clock||Date.now;
 async function get(reader,col,key){const r=await reader.collection(col).doc(key).get();return r.data||null;}
 async function scan(activityId){
  let cursor='',all=[];
  while(true){
   const q={activityId:activityId,status:db.command.in(['applied','walk_in_pending','attendance_only'])};if(cursor)q._id=db.command.gt(cursor);
   const r=await db.collection('activity_signups').where(q).orderBy('_id','asc').limit(100).get();
   all=all.concat(r.data);if(all.length>MAX)throw Error('ROSTER_LIMIT_REACHED');
   if(r.data.length<100)return all;
   cursor=r.data[r.data.length-1]._id;
  }
 }
 async function findCandidates(activityId,keyword){
  if(typeof keyword!=='string'||!keyword.trim()||keyword.length>32)throw Error('INVALID_QUERY');
  const escaped=keyword.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const command=db.command;
  const query=command.and([
   {nickname:db.RegExp({regexp:escaped,options:'i'}),isTest:command.neq(true)},
   command.or([{status:'active'},{status:command.exists(false)}])
  ]);
  const result=await db.collection('members').where(query)
   .field({_id:true,nickname:true,memberNo:true,avatarFileID:true})
   .orderBy('nickname','asc').limit(MEMBER_RESULTS+1).get();
  const members=result.data.slice(0,MEMBER_RESULTS);
  const fileIDs=[...new Set(members.map(member=>member.avatarFileID).filter(id=>typeof id==='string'&&id.startsWith('cloud://')))];
  const images=fileIDs.length?await cloud.getTempFileURL({fileList:fileIDs}).catch(()=>null):null;
  const urls=new Map((images?.fileList||[]).filter(file=>file.status===0).map(file=>[file.fileID,file.tempFileURL]));
  const candidates=await Promise.all(members.map(async member=>{
   const signupId=enrollmentId(activityId,member._id);
   const row=await get(db,'activity_signups',signupId);
   return {id:member._id,nickname:member.nickname,memberNo:member.memberNo||member._id.slice(-6),
    avatarSrc:urls.get(member.avatarFileID)||'',registered:row?.status==='applied',
    checkedIn:!!row&&state(row)==='checked_in',attendanceVersion:row?version(row):0};
  }));
  return {members:candidates,partial:result.data.length>MEMBER_RESULTS};
 }
 return async function(event){
  event=event||{};
  const storeAction=STORE_ACTIONS.includes(event.action);
  if(!storeAction&&!['list','checkIn','revoke','history','searchMembers','backfill'].includes(event.action))throw Error('UNSUPPORTED_ACTION');
  if(!storeAction&&!id(event.activityId))throw Error('INVALID_ACTIVITY_ID');
  const ctx=cloud.getWXContext();
  if(!ctx.OPENID)throw Error('UNAUTHENTICATED');
  if(ctx.APPID&&ctx.APPID!==APP_ID)throw Error('APP_ID_MISMATCH');
  const actor=await findMember(db,ctx.OPENID);
  if(storeAction)return handleStoreCheckIn(db,actor,event,now);
  assertActor(actor);
  const activity=await get(db,'activities',event.activityId);
  if(!activity)throw Error('ACTIVITY_NOT_FOUND');scope(actor,activity);
  const backfill=event.action==='backfill';
  if(backfill||event.action==='searchMembers')requireBackfill(actor,activity,now());
  if(event.action==='searchMembers')return findCandidates(activity._id,event.keyword);
  if(event.action==='list'){
   const keyword=typeof event.keyword==='string'?event.keyword.trim().toLowerCase():'';
   const filter=event.filter||'all',offset=event.offset===undefined?0:event.offset;
   if(keyword.length>32||!['all','checked_in','not_checked_in'].includes(filter)||!Number.isInteger(offset)||offset<0||offset>MAX)throw Error('INVALID_QUERY');
   const all=(await scan(activity._id)).filter(s=>s.status!=='attendance_only'||state(s)==='checked_in');
   const registered=all.filter(s=>s.status==='applied');
   const pending=all.filter(s=>s.status==='walk_in_pending');
   const arrived=all.filter(s=>state(s)==='checked_in').length;
   const rows=all.filter(s=>(!keyword||String(s.nickname||'').toLowerCase().includes(keyword))&&(filter==='all'||state(s)===filter));
   const ms=now(),starts=start(activity);
   return {activity:{id:activity._id,title:activity.title,startDate:activity.startDate,startTime:activity.startTime,status:activity.status,isTest:activity.isTest===true},
    canCheckIn:activity.status==='published'&&Number.isFinite(starts)&&ms>=starts-7200000,
    canBackfill:canBackfill(actor,activity,ms),
    stats:{registered:registered.length,checkedIn:arrived,notCheckedIn:registered.filter(s=>state(s)!=='checked_in').length},pendingArrivals:pending.length,matched:rows.length,
    rows:rows.slice(offset,offset+PAGE).map(s=>({id:s._id,nickname:s.nickname||'Club成员',contactPhone:s.status==='applied'?s.contactPhone||'':'',walkInPending:s.status==='walk_in_pending',attendanceOnly:s.status==='attendance_only',attendanceStatus:state(s),attendanceVersion:version(s),checkedInAt:stamp(s.attendance&&s.attendance.checkedInAt),isTest:activity.isTest===true||s.isTest===true||!!(s.attendance&&s.attendance.isTest)})),
    nextOffset:offset+PAGE<rows.length?offset+PAGE:null};
  }
  if(backfill&&!id(event.memberId))throw Error('INVALID_MEMBER_ID');
  const signupId=backfill?enrollmentId(activity._id,event.memberId):event.signupId;
  if(!id(signupId))throw Error('INVALID_SIGNUP_ID');
  if(event.action==='history'){
   const s=await get(db,'activity_signups',signupId);
   if(!s||s.activityId!==activity._id)throw Error('SIGNUP_NOT_FOUND');
   const r=await db.collection('attendance_audit').where({signupId:s._id}).orderBy('version','desc').limit(20).get();
   return {records:r.data.map(x=>({action:x.action,version:x.version,reason:x.reason||'',at:stamp(x.at),operatorId:x.operatorId})),partial:r.data.length===20};
  }
  if(!Number.isInteger(event.expectedVersion)||event.expectedVersion<0||typeof event.requestId!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(event.requestId))throw Error('INVALID_OPERATION');
  const reason=typeof event.reason==='string'?event.reason.trim():'';
  if(event.action==='revoke'&&(reason.length<2||reason.length>200))throw Error('REVOKE_REASON_REQUIRED');
  const signature=digest(JSON.stringify([actor._id,event.activityId,signupId,event.action,event.expectedVersion,reason]));
  // State change and audit are committed together. Reading alone is insufficient for
  // snapshot-isolation conflicts: also write the activity guard on each transition.
  return db.runTransaction(async function(tx){
   const liveActor=await get(tx,'members',actor._id);assertActor(liveActor);
   const a=await get(tx,'activities',activity._id);if(!a)throw Error('ACTIVITY_NOT_FOUND');scope(liveActor,a);
   if(backfill)requireBackfill(liveActor,a,now());
   const existing=await get(tx,'activity_signups',signupId);
   if(!backfill&&(!existing||existing.activityId!==a._id))throw Error('SIGNUP_NOT_FOUND');
   if(backfill&&existing&&(existing.activityId!==a._id||existing.memberId!==event.memberId))throw Error('SIGNUP_CONFLICT');
   const s=existing||{_id:signupId,activityId:a._id,memberId:event.memberId,status:'attendance_only'};
   const old=s.attendance||{};
   if(old.requestId===event.requestId){
    if(old.signature!==signature)throw Error('IDEMPOTENCY_CONFLICT');
    return {id:s._id,status:state(s),version:version(s),idempotent:true};
   }
   if(version(s)!==event.expectedVersion)throw Error('ATTENDANCE_CHANGED');
   const checked=state(s)==='checked_in';
   const checkingIn=event.action==='checkIn'||backfill;
   let member;
   if(checkingIn){
    if(a.status!=='published')throw Error('ACTIVITY_NOT_AVAILABLE');
    if(!backfill&&s.status!=='applied'&&s.status!=='walk_in_pending')throw Error('SIGNUP_CANCELLED');
    if(!backfill&&s.status==='walk_in_pending'&&!walkInOpen(a,now()))throw Error('ARRIVAL_NOT_OPEN');
    member=await get(tx,'members',s.memberId);
    if(!member||(member.status&&member.status!=='active')||(backfill&&member.isTest===true))throw Error('MEMBER_NOT_ACTIVE');
    if(!Number.isFinite(start(a))||now()<start(a)-7200000)throw Error('CHECKIN_NOT_OPEN');
    if(checked)return {id:s._id,status:'checked_in',version:version(s),unchanged:true};
   }else if(!checked){return {id:s._id,status:'not_checked_in',version:version(s),unchanged:true};}
   if(event.action==='revoke'&&[a.firstPlacement,a.secondPlacement,a.coChampionPlacement,a.coRunnerUpPlacement].some(p=>p&&p.memberId===s.memberId)){
    throw Error('REVOKE_PLACEMENTS_FIRST');
   }
   const v=version(s)+1,at=new Date(now()),isTest=a.isTest===true||s.isTest===true||old.isTest===true;
   const next={status:checkingIn?'checked_in':'revoked',version:v,isTest:isTest,requestId:event.requestId,signature:signature,
    checkedInAt:checkingIn?at:old.checkedInAt||null,checkedInBy:checkingIn?actor._id:old.checkedInBy||'',
    source:backfill||(!checkingIn&&old.source==='admin_backfill')?'admin_backfill':'onsite',
    revokedAt:event.action==='revoke'?at:null,revokedBy:event.action==='revoke'?actor._id:'',revokeReason:event.action==='revoke'?reason:''};
   await tx.collection('activities').doc(a._id).update({data:{attendanceRevision:db.command.inc(1)}});
   const ref=tx.collection('activity_signups').doc(s._id);
   const changes={attendance:next,updatedAt:at};
   if(backfill&&s.status!=='applied'){
    Object.assign(changes,{status:'attendance_only',capacityCounted:false,nickname:member.nickname||'Club成员'});
   }else if(s.status==='walk_in_pending'){
    changes.status='applied';
   }
   if(existing)await ref.update({data:changes});
   else await ref.set({data:{...changes,activityId:a._id,memberId:s.memberId,isTest,createdAt:at}});
   await tx.collection('attendance_audit').doc('att_'+digest(s._id+':'+v)).set({data:{
    signupId:s._id,activityId:a._id,memberId:s.memberId,storeId:a.storeId,version:v,action:event.action,
    from:checked?'checked_in':'not_checked_in',to:next.status,operatorId:actor._id,at:at,reason:reason,isTest:isTest,requestId:event.requestId
   }});
   return {id:s._id,status:next.status,version:v,isTest:isTest};
  });
 };
}
module.exports={createService};
