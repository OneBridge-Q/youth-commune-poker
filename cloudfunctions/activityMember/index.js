'use strict';
const {findMember,APP_ID}=require('./memberLookup');
const cloud=require('wx-server-sdk');
const {createRegistration,signupId,normalizeContactPhone}=require('./registration');
const {readParticipation}=require('./participation');
const {createSignupNotifications}=require('./notifications');
const {feedbackStatus,submitFeedback,readRecaps,eligiblePeriods}=require('./feedback');
cloud.init({env:cloud.DYNAMIC_CURRENT_ENV});
const db=cloud.database({throwOnNotFound:false});
const signupNotifications=createSignupNotifications(cloud,db,findMember);
const register=createRegistration(db,Date.now,signupNotifications.send);
const valid=s=>typeof s==='string'&&s.length>0&&s.length<=128;
const view=x=>({id:x._id,title:x.title,productId:x.productId||'',category:x.category==='社交交流'?'主题社交':x.category,description:x.description||'',location:x.location,startDate:x.startDate,startTime:x.startTime,posterFileID:x.posterFileID||'',status:x.status,isTest:x.isTest===true,feeFen:x.feeFen||0,feeLabel:x.feeFen>0?'¥'+(x.feeFen/100).toFixed(2):'免费',capacity:x.capacity||0,requireContactPhone:x.requireContactPhone===true,remaining:x.capacity>0?Math.max(0,x.capacity-(x.signupCount||0)):null});
async function attachPosters(activities){
 const rows=activities.map(view);
 const ids=Array.from(new Set(rows.map(x=>x.posterFileID).filter(x=>typeof x==='string'&&/^cloud:\/\/[a-zA-Z0-9._-]+\/activity-posters\//.test(x))));
 if(!ids.length)return rows;
 try{
  const result=await cloud.getTempFileURL({fileList:ids}),urls={};
  (result.fileList||[]).forEach(x=>{if(x.fileID&&x.tempFileURL&&(!x.status||x.status===0))urls[x.fileID]=x.tempFileURL;});
  rows.forEach(x=>{x.posterSrc=urls[x.posterFileID]||'';});
 }catch(err){console.error('[activityMember:posterLinks]',err);}
 return rows;
}
async function me(){
 const ctx=cloud.getWXContext();if(!ctx.OPENID)throw Error('UNAUTHENTICATED');
 if(ctx.APPID&&ctx.APPID!==APP_ID)throw Error('APP_ID_MISMATCH');
 const m=await findMember(db,ctx.OPENID);if(!m)throw Error('REGISTER_REQUIRED');
 if(m.status&&m.status!=='active')throw Error('MEMBER_DISABLED');return m;
}
async function eventById(id){
 if(!valid(id))throw Error('INVALID_ID');
 const r=await db.collection('activities').doc(id).get();
 if(!r.data||r.data.status!=='published')throw Error('ACTIVITY_NOT_AVAILABLE');return r.data;
}
exports.main=async function(event){
 event=event||{};
 if(event.action==='list'){
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const activities=db.collection('activities');
  const upcoming=await activities.where({status:'published',startDate:db.command.gte(today)}).orderBy('startDate','asc').limit(50).get();
  const remaining=50-upcoming.data.length;
  const recent=remaining?await activities.where({status:'published',startDate:db.command.lt(today)}).orderBy('startDate','desc').limit(remaining).get():{data:[]};
  const rows=await attachPosters(upcoming.data.concat(recent.data));
  return {activities:rows.sort((a,b)=>(a.startDate+a.startTime).localeCompare(b.startDate+b.startTime))};
 }
 if(event.action==='detail'){
  const a=await eventById(event.id),decorated=await attachPosters([a]);
  const output={activity:decorated[0],myStatus:'not_registered'};
  const ctx=cloud.getWXContext();
  if(ctx.OPENID){
   if(ctx.APPID&&ctx.APPID!==APP_ID)throw Error('APP_ID_MISMATCH');
   const m=await findMember(db,ctx.OPENID);
   if(m){
    if(m.status&&m.status!=='active')throw Error('MEMBER_DISABLED');
    const r=await db.collection('activity_signups').doc(signupId(a._id,m._id)).get();
    const s=r.data;
    output.feedbackStatus=feedbackStatus(a,s);
    output.myStatus=s&&['applied','attendance_only'].includes(s.status)&&s.attendance?.status==='checked_in'
     ?'checked_in':s?.status==='applied'?'applied':'none';
   }
  }
  return output;
 }
 if(event.action==='feedback')return submitFeedback(db,event.id,await me(),event.answers);
 if(event.action==='recaps')return {recaps:await readRecaps(db,(await me())._id)};
 if(event.action==='mine'){
  const member=await me(),r=await readParticipation(db,member._id);
  return {applications:r.applications,participated:r.participated,formalAttended:r.formalParticipated.length,recapLabels:eligiblePeriods(r.formalParticipated).map(period=>period.label)};
 }
 if(event.action==='resolveContactPhone'){
  await me();
  const activity=await eventById(event.id);
  if(activity.requireContactPhone!==true||new Date(activity.startsAt).getTime()<=Date.now()||activity.feeFen>0)throw Error('ACTIVITY_NOT_AVAILABLE');
  const code=event.code;
  if(!valid(code))throw Error('INVALID_PHONE_CODE');
  let response;
  try{response=await cloud.openapi.phonenumber.getPhoneNumber({code});}
  catch(error){throw Error('PHONE_AUTH_FAILED');}
  const info=response?.phoneInfo||response?.phone_info;
  const phone=normalizeContactPhone(info?.phoneNumber||info?.phone_number||info?.purePhoneNumber||info?.pure_phone_number);
  if(!phone)throw Error('PHONE_AUTH_FAILED');
  return {phone};
 }
 if(['signupNotificationSettings','subscribeSignupNotifications'].includes(event.action)){
  const member=await me();
  return signupNotifications.settings(event.action,member,cloud.getWXContext().OPENID,event.templateId);
 }
 if(event.action==='apply'||event.action==='cancel')return register(event.action,event.id,await me(),event.contactPhone);
 throw Error('UNSUPPORTED_ACTION');
};
