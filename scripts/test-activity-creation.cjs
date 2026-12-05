const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const docs=new Map();
const actor={_id:'admin',storeId:'store',role:'admin'};
let failedWrite='';
const db={
 serverDate:()=>new Date(),
 collection:()=>({add:async({data})=>{
  const id='single_'+docs.size;
  docs.set(id,data);
  return {_id:id};
 }}),
 runTransaction:async fn=>{
  const pending=new Map(docs);
  const result=await fn({collection:()=>({doc:id=>({
   get:async()=>({data:pending.get(id)}),
   set:async({data})=>{
    if(failedWrite&&id.endsWith(failedWrite))throw Error('WRITE_FAILED');
    pending.set(id,data);
   }
  })})});
  for(const [id,data] of pending)docs.set(id,data);
  return result;
 }
};
const ctx={exports:{},require:name=>{
 if(name==='wx-server-sdk')return {init(){},database:()=>db,getWXContext:()=>({OPENID:'admin'})};
 if(name==='./memberLookup')return {findMember:async()=>actor};
 return require(name);
}};
vm.runInNewContext(fs.readFileSync(require.resolve('../cloudfunctions/activityAdmin/index.js'),'utf8'),ctx);
const create=ctx.exports.main;
const form={action:'create',title:'每日分享',location:'红圈',startTime:'19:30'};
const date=days=>new Date(Date.now()+(days*24+8)*3600000).toISOString().slice(0,10);

(async()=>{
 const older=await create({...form,startDate:date(-1)});
 assert.equal(older.historical,true);
 assert.equal(docs.get(older.id).status,'published');
 const future=await create({...form,startDate:date(1)});
 assert.equal(docs.get(future.id).status,'draft');
 await assert.rejects(create({...form,startDate:'2027-02-30'}),/INVALID_DATE/);

 const daily={...form,startDate:date(1),repeatUntil:date(3),requestId:'test_daily_batch_request'};
 failedWrite='_1';
 await assert.rejects(create(daily),/WRITE_FAILED/);
 assert.equal(docs.size,2);
 failedWrite='';
 const batch=await create(daily);
 assert.equal(batch.count,3);
 assert.equal(batch.status,'published');
 for(let day=0;day<3;day++){
  const item=docs.get(batch.id.slice(0,-1)+day);
  assert.equal(item.startDate,date(day+1));
  assert.equal(item.startsAt.toISOString(),date(day+1)+'T11:30:00.000Z');
  assert.equal(item.signupCount,0);
  assert.equal(item.status,'published');
 }
 assert.equal((await create(daily)).id,batch.id);
 assert.equal(docs.size,5);
 await assert.rejects(create({...daily,title:'Changed'}),/CONCURRENT_UPDATE/);
 await assert.rejects(create({...daily,repeatUntil:date(31)}),/INVALID_REPEAT_RANGE/);
 await assert.rejects(create({...daily,requestId:'past_daily_batch_request',startDate:date(-1)}),/REPEAT_START_PAST/);
 actor.role='member';
 await assert.rejects(create({...form,startDate:date(-1)}),/FORBIDDEN/);
 console.log('Activity creation checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
