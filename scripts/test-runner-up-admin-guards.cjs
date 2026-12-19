'use strict';
// Mock WeChat identity, transactions and page; no live credentials or database writes.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const Module=require('node:module');
const {createHash}=require('node:crypto');

const uid=member=>'as_'+createHash('sha256').update('event:'+member).digest('hex').slice(0,36);
const now=Date.parse('2026-12-20T12:00:00+08:00');
const table={
 members:{
  admin:{_id:'admin',_openid:'admin-wx',role:'admin',storeId:'store'},
  root:{_id:'root',_openid:'root-wx',role:'superadmin',storeId:'store'},
  other:{_id:'other',_openid:'other-wx',role:'admin',storeId:'other'},
  a:{_id:'a',_openid:'a-wx',role:'member',storeId:'store',nickname:'测试亚军',skillPoints:4}
 },
 member_identities:{},
 activities:{event:{_id:'event',title:'演练',storeId:'store',status:'published',startsAt:new Date(0)}},
 activity_signups:{[uid('a')]:{_id:uid('a'),activityId:'event',memberId:'a',status:'applied',attendance:{status:'checked_in',version:1,checkedInAt:new Date(0)}}},
 champion_awards:{},store_checkins:{},attendance_audit:{}
};
let openid='admin-wx';
const clone=structuredClone;
const remove=Symbol('remove');
function match(row,filter){
 return Object.entries(filter).every(([key,expected])=>{
  const actual=key.split('.').reduce((v,k)=>v?.[k],row);
  return expected?.values?expected.values.includes(actual):actual===expected;
 });
}
const db={
 command:{in:values=>({values}),remove:()=>remove,inc:n=>({increment:n})},
 collection(name){
  return {
   doc(id){return {
    get:async()=>({data:table[name][id]?clone(table[name][id]):null}),
    update:async({data})=>{
     for(const [key,val] of Object.entries(data)){
      if(val===remove)delete table[name][id][key];
      else if(val?.increment)table[name][id][key]=(table[name][id][key]||0)+val.increment;
      else table[name][id][key]=clone(val);
     }
     return {stats:{updated:1}};
    },
    set:async({data})=>{table[name][id]={...clone(data),_id:id};}
   };},
   where(filter){const q={
    field:()=>q,orderBy:()=>q,limit:()=>q,
    get:async()=>({data:Object.values(table[name]).filter(x=>match(x,filter)).map(x=>clone(x))})
   };return q;}
  };
 },
 runTransaction:async fn=>fn(db),
 serverDate:()=>new Date(now)
};
const cloud={init(){},database:()=>db,getWXContext:()=>({OPENID:openid,APPID:'wxf108b994bb81e185'})};
const oldLoad=Module._load;
Module._load=function(request,parent,isMain){
 if(request==='wx-server-sdk')return cloud;
 return oldLoad.call(this,request,parent,isMain);
};
let champions,activities,adminProfile,attendance;
try{
 champions=require('../cloudfunctions/championAdmin/index').main;
 activities=require('../cloudfunctions/activityAdmin/index').main;
 adminProfile=require('../cloudfunctions/adminProfile/index').main;
 attendance=require('../cloudfunctions/activityAttendance/service').createService(cloud,()=>now);
}finally{Module._load=oldLoad;}
async function server(){
 assert.deepEqual(await adminProfile(),{storeId:'store',role:'admin'});
 openid='root-wx';assert.equal((await adminProfile()).role,'superadmin');
 openid='a-wx';await assert.rejects(adminProfile(),/FORBIDDEN/);
 const request={action:'awardRunnerUpPartner',activityId:'event',memberId:'a'};
 await assert.rejects(champions(request),/FORBIDDEN/);
 openid='other-wx';await assert.rejects(champions(request),/WRONG_STORE/);
 openid='admin-wx';
 const result=await champions(request);
 assert.equal(result.points,1);
 assert.equal(table.members.a.skillPoints,5);
 assert.equal(table.activities.event.coRunnerUpPlacement.awardId,result.id);
 assert.equal(table.activities.event.secondPlacement,undefined);
 assert.equal(table.champion_awards[result.id].place,2);
 assert.equal(table.champion_awards[result.id].coRunnerUp,true);
 assert.deepEqual(table.champion_awards[result.id].posterScores,{skill:5,charisma:1});
 assert.deepEqual(await champions(request),{id:result.id,unchanged:true});
 const listed=await champions({action:'list',status:'verified',activityId:'event'});
 assert.equal(listed.records.length,1);assert.equal(listed.records[0].placementLabel,'亚军搭档');
 // Crucial: the only slot set is the partner, still cannot cancel the event or revoke attendance.
 await assert.rejects(activities({action:'cancel',id:'event'}),/REVOKE_PLACEMENTS_FIRST/);
 await assert.rejects(activities({action:'markTest',id:'event'}),/REVOKE_PLACEMENTS_FIRST/);
 const revoke={action:'revoke',activityId:'event',signupId:uid('a'),expectedVersion:1,requestId:'request_0000000001',reason:'误签'};
 await assert.rejects(attendance(revoke),/REVOKE_PLACEMENTS_FIRST/);
 await champions({action:'review',decision:'voided',id:result.id});
 assert.equal(table.members.a.skillPoints,4);
 assert.equal(table.activities.event.coRunnerUpPlacement,undefined);
 assert.equal((await attendance(revoke)).status,'revoked');
 assert.equal((await activities({action:'cancel',id:'event'})).status,'cancelled');
 console.log('PASS actual cloud handlers: admin/ordinary/other-store role checks, separate endpoint and list, cancel/revoke guards, independent rollback');
}
async function ui(){
 let page,requests=[],modals=[];
 const source=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/admin-champions/index.js'),'utf8');
 const wx={
  cloud:{callFunction:async req=>{requests.push(req);if(req.data.action==='awardRunnerUpPartner')return {result:{id:'partner',points:1}};throw Error('unexpected request');}},
  showToast(){},showModal(o){modals.push(o);}
 };
 vm.runInNewContext(source,{Page:definition=>{page=definition;},wx,Date,console,Error});
 page.setData=function(values){Object.assign(this.data,values);};
 page.setData({activities:[{id:'event'}],activityIndex:0,memberId:'a',placeIndex:3});
 page.refresh=()=>{};
 await page.create();
 assert.equal(JSON.stringify(requests[0]),JSON.stringify({name:'championAdmin',data:{action:'awardRunnerUpPartner',activityId:'event',memberId:'a'}}));
 assert.equal(page.data.memberId,'');
 page.setData({memberId:'a'});
 wx.cloud.callFunction=async()=>{throw Error('UNSUPPORTED_ACTION');};
 await page.create();
 assert.match(modals[0].content,/新版 championAdmin/);
 assert.ok(page.data.memberId,'old cloud error must not clear selected member');
 assert.match(page.data.places[3],/亚军搭档.*\+1/);
 console.log('PASS admin page: explicit new action, old-cloud rejection is visible without mis-awarding');
}
(async()=>{await server();await ui();})().catch(e=>{console.error(e);process.exitCode=1;});
