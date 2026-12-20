const {findMember,APP_ID}=require('./memberLookup');
const cloud=require('wx-server-sdk');
cloud.init({env:cloud.DYNAMIC_CURRENT_ENV});
const db=cloud.database({throwOnNotFound:false});
const active=m=>m&&(!m.status||m.status==='active')&&m.isTest!==true;
const admin=m=>active(m)&&['admin','superadmin'].includes(m.role)&&m.storeId;
const candidate=(m,store)=>active(m)&&m.storeId===store&&(!m.role||['member','admin','superadmin'].includes(m.role));

const MEMBER_PAGE_SIZE=40;

async function memberDirectory(event){
 const command=db.command;
 const condition=command.and([
  command.or([{status:'active'},{status:command.exists(false)}]),
  {isTest:command.neq(true)}
 ]);
 const members=db.collection('members');
 if(event.action==='memberCount'){
  const result=await members.where(condition).count();
  return {total:result.total};
 }

 const cursor=event.cursor===undefined?'':event.cursor;
 if(typeof cursor!=='string'||cursor.length>128)throw Error('INVALID_CURSOR');
 const filter=cursor?command.and([condition,{_id:command.gt(cursor)}]):condition;
 const result=await members.where(filter)
  .field({_id:true,nickname:true,avatarFileID:true})
  .orderBy('_id','asc').limit(MEMBER_PAGE_SIZE+1).get();
 const rows=result.data.slice(0,MEMBER_PAGE_SIZE);
 const fileIDs=[...new Set(rows.map(member=>member.avatarFileID).filter(id=>typeof id==='string'&&id.startsWith('cloud://')))];
 const urls=new Map();
 if(fileIDs.length){
  try{
   const images=await cloud.getTempFileURL({fileList:fileIDs.map(fileID=>({fileID,maxAge:600}))});
   for(const file of images.fileList||[]){
    if(file.status===0&&/^https:\/\//.test(file.tempFileURL||''))urls.set(file.fileID,file.tempFileURL);
   }
  }catch(error){
   console.warn('[adminProfile:avatars]',error.errCode||'UNAVAILABLE');
  }
 }
 return {
  members:rows.map(member=>({
   id:member._id,nickname:member.nickname||'Club成员',avatarSrc:urls.get(member.avatarFileID)||''
  })),
  nextCursor:result.data.length>MEMBER_PAGE_SIZE?rows[rows.length-1]._id:''
 };
}

exports.main=async (event={})=>{
 const {OPENID,APPID}=cloud.getWXContext();
 if(!OPENID)throw Error('UNAUTHENTICATED');
 if(APPID&&APPID!==APP_ID)throw Error('APP_ID_MISMATCH');
 const actor=await findMember(db,OPENID);
 if(event.action==='memberCount'||event.action==='listMembers'){
  if(!active(actor)||actor.role!=='superadmin')throw Error('FORBIDDEN');
  return memberDirectory(event);
 }
 if(!admin(actor))throw Error('FORBIDDEN');
 if(!event.action)return {storeId:actor.storeId,role:actor.role};

 if(event.action==='findCandidates'){
  const keyword=typeof event.keyword==='string'?event.keyword.trim():'';
  if(!keyword||keyword.length>32)throw Error('INVALID_SEARCH');
  const command=db.command;
  const result=await db.collection('members').where(command.and([
   {storeId:actor.storeId},command.or([{nickname:keyword},{memberNo:keyword}])
  ])).limit(30).get();
  return {members:result.data.filter(m=>candidate(m,actor.storeId)).map(m=>({
   id:m._id,nickname:m.nickname||'Club成员',memberNo:m.memberNo||'',
   role:m.role||'member'
  }))};
 }

 if(event.action==='appointAdmin'){
  if(typeof event.memberId!=='string'||!event.memberId||event.memberId.length>128)throw Error('INVALID_MEMBER');
  return db.runTransaction(async tx=>{
   const ref=id=>tx.collection('members').doc(id);
   const live=(await ref(actor._id).get()).data;
   if(!admin(live)||live.storeId!==actor.storeId)throw Error('FORBIDDEN');
   const target=(await ref(event.memberId).get()).data;
   if(!candidate(target,live.storeId))throw Error('MEMBER_NOT_ELIGIBLE');
   if(target.role==='admin'||target.role==='superadmin')return {appointed:true,role:target.role};
   await ref(event.memberId).update({data:{
    role:'admin',adminAppointedBy:live._id,adminAppointedAt:new Date()
   }});
   return {appointed:true,role:'admin'};
  });
 }
 throw Error('UNSUPPORTED_ACTION');
};
