'use strict';
const crypto=require('crypto');
const {countVisitDays,dayAt}=require('./visitDays');
const CODE_KIND='qr-code';

function key(...parts){
 return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
}

async function record(reader,id){
 return (await reader.collection('store_checkins').doc(id).get()).data;
}

function active(member){
 return member&&(!member.status||member.status==='active');
}

async function handleStoreCheckIn(db,actor,event,now){
 if(event.action==='storeCheckInStatus'){
  if(!actor)return {registered:false};
  if(!active(actor))throw Error('MEMBER_NOT_ACTIVE');
  return {registered:true,count:actor.isTest===true?0:await countVisitDays(db,actor._id)};
 }
 if(!actor)throw Error('REGISTER_REQUIRED');
 if(!active(actor))throw Error('MEMBER_NOT_ACTIVE');

 if(event.action==='storeCheckInCode'){
  let QRCode;
  try{QRCode=require('qrcode');}
  catch(error){
   console.error('[storeCheckInCode] QR dependency failed', {code:error.code});
   throw Error('STORE_QR_DEPENDENCY_UNAVAILABLE');
  }
  const day=dayAt(now());
  const code=await db.runTransaction(async tx=>{
   const member=(await tx.collection('members').doc(actor._id).get()).data;
   if(!active(member)||!['admin','superadmin'].includes(member.role)||!member.storeId)throw Error('FORBIDDEN');
   const id=key(CODE_KIND,member.storeId,day),existing=await record(tx,id);
   if(existing&&/^[a-f0-9]{32}$/.test(existing.token)&&existing.kind===CODE_KIND&&
    existing.storeId===member.storeId&&existing.day===day)return existing;
   const data={kind:CODE_KIND,storeId:member.storeId,day,token:crypto.randomBytes(16).toString('hex')};
   await tx.collection('store_checkins').doc(id).set({data});
   return data;
  });
  let image;
  try{
   image=await QRCode.toBuffer('redcircle:store-check-in:'+code.token,{
    type:'png',width:430,margin:4,errorCorrectionLevel:'M'
   });
  }catch(error){
   console.error('[storeCheckInCode] PNG rendering failed', {code:error.code});
   throw Error('STORE_QR_RENDER_FAILED');
  }
  return {day,format:'png',image:image.toString('base64')};
 }

 if(typeof event.token!=='string'||!/^[a-f0-9]{32}$/.test(event.token))throw Error('INVALID_STORE_CODE');
 const day=dayAt(now());
 const matches=await db.collection('store_checkins').where({kind:CODE_KIND,day,token:event.token}).limit(2).get();
 if(matches.data.length!==1)throw Error('STORE_CODE_EXPIRED');
 const code=matches.data[0];
 return db.runTransaction(async tx=>{
  const at=now();
  if(dayAt(at)!==day)throw Error('STORE_CODE_EXPIRED');
  const member=(await tx.collection('members').doc(actor._id).get()).data;
  if(!active(member)||member.isTest===true)throw Error('MEMBER_NOT_ACTIVE');
  const visitId=key('visit',member._id,day);
  const previous=await record(tx,visitId);
  if(previous)return {status:'already_checked_in',day};
  await tx.collection('store_checkins').doc(visitId).set({data:{
   kind:'visit',memberId:member._id,storeId:code.storeId,day,checkedInAt:new Date(at)
  }});
  return {status:'checked_in',day};
 });
}

module.exports={handleStoreCheckIn};
