const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const {adminPosterBatch}=require('../cloudfunctions/championAdmin/adminPosters');
const {setAdminPosterConsent}=require('../cloudfunctions/momentDetail/adminPosterConsent');
const policy=require('../cloudfunctions/championAdmin/adminPosterPolicy');
const {draw,loadAwardMemberDetails,WIDTH,HEIGHT}=require('../miniprogram/pages/moment/sng-poster');

const clone=structuredClone;
const momentPolicyPath=path.join(__dirname,'../cloudfunctions/momentDetail/adminPosterPolicy.js');
const adminPolicyPath=path.join(__dirname,'../cloudfunctions/championAdmin/adminPosterPolicy.js');
assert.equal(fs.readFileSync(momentPolicyPath,'utf8'),fs.readFileSync(adminPolicyPath,'utf8'),'policy copies must stay identical');

function fixtures(){
 const members={
  admin:{role:'admin',storeId:'store'},root:{role:'superadmin',storeId:'elsewhere'},
  outsider:{role:'admin',storeId:'other'},ordinary:{role:'member',storeId:'store'},
  disabled:{role:'admin',status:'disabled',storeId:'store'},
  a:{storeId:'store',nickname:'小红',avatarFileID:'cloud://env/member-avatars/a.jpg',skillPoints:99},
  b:{storeId:'store',nickname:'小圈',avatarFileID:'cloud://env/member-avatars/b.jpg',skillPoints:100},
  c:{storeId:'store',nickname:'小青',avatarFileID:'cloud://env/member-avatars/c.jpg',skillPoints:77},
  d:{storeId:'store',nickname:'小年',avatarFileID:'cloud://env/member-avatars/d.jpg',skillPoints:88}
 };
 const mkAward=(memberId,place,coChampion,skill,charisma,coRunnerUp=false)=>({
  memberId,place,coChampion,coRunnerUp,storeId:'store',activityId:'event',status:'verified',source:'sng_placement',
  competitionType:'sng',memberName:'过时昵称',isTest:false,certificateId:'RC-'+memberId,
  awardedAt:new Date('2026-12-06T12:00:00Z'),posterScores:{skill,charisma}
 });
 const awards={first:mkAward('a',1,false,3,1),co:mkAward('b',1,true,6,2),second:mkAward('c',2,false,1,0),coSecond:mkAward('d',2,false,2,1,true)};
 return {members,activities:{event:{storeId:'store',title:'测试活动',status:'published',startsAt:new Date(0),
  firstPlacement:{awardId:'first',memberId:'a'},coChampionPlacement:{awardId:'co',memberId:'b'},secondPlacement:{awardId:'second',memberId:'c'},coRunnerUpPlacement:{awardId:'coSecond',memberId:'d'}}},
  champion_awards:awards,member_identities:{},hand_records:{hand:{memberId:'a',status:'verified',category:'flush'}}};
}
let data=fixtures(),writes=[],openid='admin',appid='wxf108b994bb81e185',failedReads=new Set(),failTransaction=false;
const db={
 collection(name){
  return {
   doc(id){
    return {get:async()=>{
     if(failedReads.has(name+'/'+id))throw Error('SDK read error: sensitive member data must not leak');
     return {data:data[name]?.[id]?{_id:id,...clone(data[name][id])}:undefined};
    },
     update:async({data:change})=>{
      assert.deepEqual(Object.keys(change),['adminPosterConsent'],'only consent metadata is writable in these tests');
      assert.equal(name,'champion_awards');
      writes.push({name,id,change});Object.assign(data[name][id],clone(change));
     }};
   },
   where(filter){return {limit:()=>({get:async()=>({data:Object.keys(data[name]).filter(id=>
    Object.entries(filter).every(([k,v])=>data[name][id][k]===v)).map(id=>({_id:id,...clone(data[name][id])}))})})};}
  };
 },
 runTransaction:async work=>{if(failTransaction)throw Error('SDK transaction failed');return work(db);}
};
const actor=id=>({_id:id,...data.members[id]});
const batch=(id='admin',activity='event')=>adminPosterBatch(db,actor(id),activity);
const grant=async(id,awardId,yes=true)=>setAdminPosterConsent(db,id,awardId,yes);

async function serverTests(){
 // Load actual cloud entrypoints with a local fake SDK; identity comes only from WXContext.
 const oldLoad=Module._load;
 Module._load=function(request,parent,isMain){
  if(request==='wx-server-sdk')return {init(){},database:()=>db,getWXContext:()=>({OPENID:openid,APPID:appid})};
  return oldLoad.call(this,request,parent,isMain);
 };
 let adminMain,momentMain;
 try{
  adminMain=require('../cloudfunctions/championAdmin/index').main;
  momentMain=require('../cloudfunctions/momentDetail/index').main;
 }finally{Module._load=oldLoad;}
 for(const [id,m] of Object.entries(data.members))m._openid=id;
 const posterRequest={action:'posterBatch',activityId:'event'};
 openid='';assert.deepEqual(await adminMain(posterRequest),{errorCode:'UNAUTHENTICATED'});
 openid='admin';appid='wrong';assert.deepEqual(await adminMain(posterRequest),{errorCode:'APP_ID_MISMATCH'});
 await assert.rejects(momentMain({type:'champion',id:'first'}),/APP_ID_MISMATCH/);
 appid='wxf108b994bb81e185';
 openid='ordinary';assert.deepEqual(await adminMain({...posterRequest,role:'superadmin',memberId:'root'}),{errorCode:'FORBIDDEN'});
 openid='outsider';assert.deepEqual(await adminMain(posterRequest),{errorCode:'WRONG_STORE'});
 openid='disabled';assert.deepEqual(await adminMain(posterRequest),{errorCode:'FORBIDDEN'});
 openid='admin';await assert.rejects(momentMain({type:'champion',id:'first'}),/NOT_FOUND/);
 await assert.rejects(momentMain({type:'champion',id:'first',action:'setAdminPosterConsent',grant:true}),/NOT_FOUND/);
 openid='a';const own=await momentMain({type:'champion',id:'first'});
 assert.equal(own.adminPosterConsent.granted,false);
 assert.deepEqual(own.posterScores,{skill:3,charisma:1});
 await assert.rejects(momentMain({type:'hand',id:'hand',action:'setAdminPosterConsent',grant:true}),/INVALID_INPUT/);
 await assert.rejects(grant('b','first'),/NOT_FOUND/);
 await assert.rejects(grant('a','first','true'),/INVALID_INPUT/);
 openid='admin';
 let r=await adminMain(posterRequest);
 assert.equal(r.records.length,0);assert.equal(r.skipped.length,4);
 assert.ok(r.skipped.every(s=>s.reason==='CONSENT_REQUIRED'&&!('nickname' in s)&&!('avatarFileID' in s)));
 openid='a';assert.equal((await momentMain({type:'champion',id:'first',action:'setAdminPosterConsent',grant:true})).adminPosterConsent.granted,true);
 await grant('b','co');await grant('c','second');await grant('d','coSecond');
 const before=clone(data),writesBefore=writes.length;
 openid='admin';r=await adminMain({...posterRequest,memberId:'outsider',posterScores:{skill:999,charisma:0}});
 assert.deepEqual(r.records.map(x=>[x.id,x.place,x.coChampion,x.coRunnerUp,x.nickname,x.posterScores.skill,x.posterScores.charisma]),[
  ['first',1,false,false,'小红',3,1],['co',1,true,false,'小圈',6,2],['second',2,false,false,'小青',1,0],['coSecond',2,false,true,'小年',2,1]]);
 assert.equal(r.records[0].avatarFileID,data.members.a.avatarFileID);
 assert.ok(!('memberId' in r.records[0])&&!('profileHash' in r.records[0]));
 assert.deepEqual(await batch('root'),r);
 assert.deepEqual(data,before,'batch must not mutate any collection');
 assert.equal(writes.length,writesBefore,'batch must not call update');
 // Reproduce real SDK rejection behavior (the prior mock only returned undefined).
 for(const [path,slot,reason] of [
  ['champion_awards/first','firstPlacement','AWARD_READ_FAILED'],
  ['members/b','coChampionPlacement','MEMBER_READ_FAILED'],
  ['champion_awards/coSecond','coRunnerUpPlacement','AWARD_READ_FAILED']
 ]){
  failedReads.add(path);
  const partial=await adminMain(posterRequest);
  assert.equal(partial.records.length,3);
  assert.deepEqual(partial.skipped,[{slot,reason}]);
  assert.ok(!JSON.stringify(partial).includes('sensitive member data'));
  failedReads.clear();
 }
 failedReads.add('champion_awards/first');failedReads.add('members/d');
 const partial=await adminMain(posterRequest);
 assert.deepEqual(partial.records.map(x=>x.id),['co','second']);
 assert.deepEqual(partial.skipped,[{slot:'firstPlacement',reason:'AWARD_READ_FAILED'},{slot:'coRunnerUpPlacement',reason:'MEMBER_READ_FAILED'}]);
 failedReads.clear();
 // Missing documents also stay local to a slot.
 const originalMember=data.members.b;delete data.members.b;
 assert.deepEqual((await batch()).skipped,[{slot:'coChampionPlacement',reason:'PROFILE_UNAVAILABLE'}]);
 data.members.b=originalMember;
 const missingAward=data.champion_awards.co;delete data.champion_awards.co;
 assert.deepEqual((await batch()).skipped,[{slot:'coChampionPlacement',reason:'INVALID_AWARD'}]);
 data.champion_awards.co=missingAward;
 failedReads.add('activities/event');
 assert.deepEqual(await adminMain(posterRequest),{errorCode:'ACTIVITY_READ_FAILED'});
 failedReads.clear();
 failTransaction=true;
 assert.deepEqual(await adminMain(posterRequest),{errorCode:'POSTER_BATCH_FAILED'});
 failTransaction=false;
 assert.deepEqual(data,before);
 assert.equal(writes.length,writesBefore);

 await assert.rejects(batch('outsider'),/WRONG_STORE/);
 await assert.rejects(batch('ordinary'),/FORBIDDEN/);
 await assert.rejects(batch('disabled'),/FORBIDDEN/);
 await assert.rejects(batch('admin','missing'),/ACTIVITY_NOT_FOUND/);
 await assert.rejects(batch('admin',''),/INVALID_INPUT/);
 // Re-read the actor, not the role claimed in a stale actor object.
 await assert.rejects(adminPosterBatch(db,{_id:'ordinary',role:'superadmin'},'event'),/FORBIDDEN/);
 data.activities.event.isTest=true;await assert.rejects(batch(),/ACTIVITY_NOT_ELIGIBLE/);delete data.activities.event.isTest;
 data.activities.event.status='draft';await assert.rejects(batch(),/ACTIVITY_NOT_ELIGIBLE/);data.activities.event.status='published';
 data.members.admin.accountClosureRequestedAt=new Date();await assert.rejects(batch(),/FORBIDDEN/);delete data.members.admin.accountClosureRequestedAt;
 const changes=[
  ['status','pending','INVALID_AWARD'],['status','voided','INVALID_AWARD'],['status','rejected','INVALID_AWARD'],
  ['isTest',true,'INVALID_AWARD'],['certificateId','','INVALID_AWARD'],['activityId','other','INVALID_AWARD'],
  ['memberId','b','INVALID_AWARD'],['storeId','elsewhere','INVALID_AWARD'],['place',2,'INVALID_AWARD'],
  ['coChampion',true,'INVALID_AWARD'],['coRunnerUp',true,'INVALID_AWARD'],['source','admin_manual','INVALID_AWARD'],['competitionType','weekly','INVALID_AWARD'],
  ['posterScores',undefined,'MISSING_SNAPSHOT'],['posterScores',{skill:3,charisma:null},'MISSING_SNAPSHOT'],
  ['posterScores',{skill:-1,charisma:0},'MISSING_SNAPSHOT'],['posterScores',{skill:'3',charisma:0},'MISSING_SNAPSHOT']
 ];
 for(const [field,value,reason] of changes){
  const prev=data.champion_awards.first[field];data.champion_awards.first[field]=value;
  const out=await batch();assert.equal(out.records.length,3,field+': '+value);assert.deepEqual(out.skipped,[{slot:'firstPlacement',reason}]);
  data.champion_awards.first[field]=prev;
 }
 const slot=data.activities.event.firstPlacement;data.activities.event.firstPlacement={...slot,memberId:'b'};
 assert.equal((await batch()).records.length,2);data.activities.event.firstPlacement=slot;
 // A second-place partner must be separately marked, verified and authorized.
 data.champion_awards.coSecond.coRunnerUp=false;
 assert.deepEqual((await batch()).skipped,[{slot:'coRunnerUpPlacement',reason:'INVALID_AWARD'}]);
 data.champion_awards.coSecond.coRunnerUp=true;
 await grant('d','coSecond',false);
 assert.deepEqual((await batch()).skipped,[{slot:'coRunnerUpPlacement',reason:'CONSENT_REQUIRED'}]);
 await grant('d','coSecond');
 const m=data.members.a;
 for(const [field,value,reason] of [['avatarFileID','','PROFILE_UNAVAILABLE'],['avatarFileID','https://example.com/photo.jpg','PROFILE_UNAVAILABLE'],
  ['status','disabled','PROFILE_UNAVAILABLE'],['accountClosureRequestedAt',new Date(),'PROFILE_UNAVAILABLE'],
  ['storeId','elsewhere','PROFILE_UNAVAILABLE'],['nickname','新昵称','CONSENT_REQUIRED'],
  ['avatarFileID','cloud://env/member-avatars/new.png','CONSENT_REQUIRED']]){
  const old=m[field];m[field]=value;assert.equal((await batch()).skipped[0].reason,reason);m[field]=old;
 }
 const originalConsent=clone(data.champion_awards.first.adminPosterConsent);
 data.champion_awards.first.adminPosterConsent={...originalConsent,version:'unknown'};
 assert.equal((await batch()).skipped[0].reason,'CONSENT_REQUIRED');
 data.champion_awards.first.adminPosterConsent=originalConsent;
 m.nickname='新昵称';
 assert.equal(policy.consentStatus(data.champion_awards.first,m).granted,false);
 assert.equal(policy.consentStatus(data.champion_awards.first,m).hasGrant,true);
 await grant('a','first');assert.equal((await batch()).records[0].nickname,'新昵称');
 await grant('a','first',false);assert.equal((await batch()).skipped[0].reason,'CONSENT_REQUIRED');
 assert.equal(data.members.a.skillPoints,99);assert.equal(data.champion_awards.first.posterScores.skill,3);
 await grant('a','first'); // restore authorized fixture for the UI tests
 console.log('PASS server: cloud entry authorization, store isolation, certified slots, consent grant/revoke, snapshots, read-only batch');
 return (await batch()).records;
}

function makeCanvas(log,failAvatar=false){
 const ctx={drawImage:(...args)=>log.push(['draw',args[0].src,...args.slice(1)]),fillText:(...args)=>log.push(['text',...args]),
  fillRect:(...args)=>log.push(['fillRect',...args]),save(){},beginPath(){},arc:(...args)=>log.push(['arc',...args]),clip(){},restore(){}};
 return {getContext:()=>ctx,createImage(){return {set src(v){this._src=v;queueMicrotask(()=>failAvatar&&v.startsWith('/tmp/avatar')?this.onerror(Error('bad avatar')):this.onload());},get src(){return this._src;}};}};
}
async function rendererTests(records){
 global.wx={cloud:{downloadFile:async({fileID})=>({tempFilePath:'/tmp/avatar-'+fileID.split('/').pop()})},
  getImageInfo:({src,success})=>success({path:src,width:128,height:128})};
 for(const r of records){
  const log=[],canvas=makeCanvas(log);
  await draw(canvas,r,await loadAwardMemberDetails(r.avatarFileID));
  assert.equal(canvas.width,1086);assert.equal(canvas.height,1448);
  assert.equal(log[0][1],'/assets/posters/'+(r.place===2?'sng-runner-up':'sng-champion')+'.jpg');
  assert.ok(log.some(x=>x[0]==='draw'&&x[1].includes(r.avatarFileID.split('/').pop())));
  assert.ok(log.some(x=>x[0]==='text'&&x[1]===r.nickname));
  assert.ok(log.some(x=>x[0]==='text'&&x[1]===String(r.posterScores.skill)));
  assert.ok(log.some(x=>x[0]==='text'&&x[1]===String(r.posterScores.charisma)));
  // QR codes begin below y=1248 (champion) / 1286 (runner-up) in the original assets.
  const qrTop=r.place===2?1286:1248;
  for(const x of log){
   if(x[0]==='fillRect')assert.ok(x[2]+x[4]<qrTop,'dynamic text box must not cover QR');
   if(x[0]==='arc')assert.ok(x[2]+x[3]<qrTop,'avatar must not cover QR');
   if(x[0]==='draw'&&x[1].startsWith('/tmp/avatar'))assert.ok(x[7]+x[9]<qrTop,'avatar draw must not cover QR');
  }
 }
 await assert.rejects(loadAwardMemberDetails(''),/AVATAR_UNAVAILABLE/);
 const details=await loadAwardMemberDetails(records[0].avatarFileID);
 await assert.rejects(draw(makeCanvas([],true),records[0],details),/bad avatar/);
 await assert.rejects(draw(makeCanvas([]),{...records[0],posterScores:{skill:null,charisma:0}},details),/INVALID_POSTER/);
 console.log('PASS renderer: champion and runner-up fixed assets, independent avatars/scores, 1086x1448, strict failures');
}

async function consentUiTests(){
 let config;global.Page=p=>{config=p;};
 require('../miniprogram/pages/moment/index.js');
 const page={...config,data:{...config.data,adminPosterConsent:{eligible:true,granted:false,hasGrant:false,canGrant:true}},
  _awardId:'first',setData(change){Object.assign(this.data,change);}};
 let confirmed=false;
 const requests=[];
 global.wx={
  showModal:async()=>({confirm:confirmed}),
  cloud:{callFunction:async request=>{
   requests.push(request);
   const grant=request.data.grant;
   return {result:{adminPosterConsent:{eligible:true,granted:grant,hasGrant:grant,canGrant:true}}};
  }},
  showToast(){}
 };
 const event=grant=>({currentTarget:{dataset:{grant}}});
 await page.changeAdminPosterConsent(event('yes'));
 assert.equal(requests.length,0,'cancelling the consent dialog must not write authorization');
 confirmed=true;
 await page.changeAdminPosterConsent(event('yes'));
 assert.deepEqual(requests[0],{name:'momentDetail',data:{type:'champion',id:'first',action:'setAdminPosterConsent',grant:true}});
 assert.equal(page.data.adminPosterConsent.granted,true);
 await page.changeAdminPosterConsent(event('no'));
 assert.equal(requests[1].data.grant,false);
 assert.equal(page.data.adminPosterConsent.granted,false);
 console.log('PASS owner UI: explicit per-award consent, cancel is no-op, revoke');
}

async function uiTests(records){
 assert.ok(JSON.parse(fs.readFileSync(path.join(__dirname,'../miniprogram/app.json'),'utf8')).pages.includes('pages/admin-sng-posters/index'));
 const adminWxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/admin-champions/index.wxml'),'utf8');
 const momentWxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/moment/index.wxml'),'utf8');
 assert.match(adminWxml,/bindtap="openBatchPosters" disabled="{{busy}}"/);
 let entry;global.Page=p=>{entry=p;};
 require('../miniprogram/pages/admin-champions/index.js');
 const navigation=[];global.wx={navigateTo:o=>navigation.push(o.url)};
 entry.data={...entry.data,busy:false,activityIndex:0,activities:[{id:'event'}],placementError:true,placements:[]};
 entry.openBatchPosters();
 assert.deepEqual(navigation,['/pages/admin-sng-posters/index?activityId=event']);
 entry.data.busy=true;entry.openBatchPosters();assert.equal(navigation.length,1);
 assert.match(momentWxml,/bindtap="changeAdminPosterConsent"/);
 let config;global.Page=p=>{config=p;};
 require('../miniprogram/pages/admin-sng-posters/index.js');
 const page={...config,data:clone(config.data),setData(change){Object.assign(this.data,change);},_activityId:'event'};
 const canvas=makeCanvas([]),saved=[],previewed=[],notices=[],requests=[];
 let counter=0,available=clone(records),failDownload='',deny=false,failSave='',responseOverride=null,callError=null,failExport=false,skipped=[];
 global.wx={
  cloud:{callFunction:async request=>{
   requests.push(request);
   assert.deepEqual(request,{name:'championAdmin',data:{action:'posterBatch',activityId:'event'}});
   if(deny)throw Error('FORBIDDEN');
   if(callError)throw callError;
   if(responseOverride)return {result:responseOverride};
   return {result:{activityId:'event',activityTitle:'测试活动',records:clone(available),skipped:clone(skipped)}};
  },downloadFile:async({fileID})=>{
   if(fileID===failDownload)throw Error('download failed');
   return {tempFilePath:'/tmp/avatar-'+fileID.split('/').pop()};
  }},
  getImageInfo:({src,success})=>success({path:src,width:128,height:128}),
  createSelectorQuery(){const q={in:()=>q,select:()=>q,node(cb){cb({node:canvas});return q;},exec(){}};return q;},
  canvasToTempFilePath(o){assert.equal(o.canvas,canvas);assert.equal(o.destWidth,WIDTH);assert.equal(o.destHeight,HEIGHT);assert.equal(o.fileType,'png');if(failExport){failExport=false;o.fail(Error('export failed'));}else o.success({tempFilePath:'/tmp/poster-'+(++counter)+'.png'});},
  previewImage(o){previewed.push(o);},
  saveImageToPhotosAlbum(o){if(o.filePath===failSave)o.fail(Error('permission denied'));else{saved.push(o.filePath);o.success();}},
  showModal(o){notices.push(o);},showToast(o){notices.push(o);}
 };
 await page.generate();
 assert.equal(page.data.readyCount,4);
 assert.equal(page.data.rows[3].label,'亚军搭档');
 assert.equal(new Set(page.data.rows.map(r=>r.path)).size,4);
 assert.equal(saved.length,0);assert.equal(previewed.length,0); // generate alone never publishes/saves
 const event=id=>({currentTarget:{dataset:{id}}});
 await page.preview(event('first'));assert.equal(previewed.length,1);assert.deepEqual(previewed[0].urls,[page.data.rows[0].path]);
 await page.saveAll();assert.equal(saved.length,4);
 available=available.filter(x=>x.id!=='co');
 await page.saveOne(event('co'));assert.equal(saved.length,4);assert.equal(page.data.readyCount,3);
 available=clone(records);await page.generate();
 failDownload=records[1].avatarFileID;await page.generate();
 assert.equal(page.data.readyCount,3);assert.equal(page.data.rows[1].path,'');assert.ok(page.data.rows[1].error);
 failDownload='';await page.generate();failSave=page.data.rows[1].path;
 const count=saved.length;await page.saveAll();assert.equal(saved.length,count+3);assert.match(notices.at(-1).content,/1 张保存失败/);
 deny=true;await page.preview(event('first'));assert.equal(page.data.readyCount,0);assert.deepEqual(page.data.rows,[]);
 assert.equal(previewed.length,1);
 assert.match(page.data.error,/管理员权限/);
 deny=false;
 for(const [code,message] of [
  ['WRONG_STORE',/门店/],['INVALID_INPUT',/活动编号/],['ACTIVITY_NOT_FOUND',/活动不存在/],
  ['ACTIVITY_NOT_ELIGIBLE',/测试活动/],['ACTIVITY_READ_FAILED',/活动记录读取失败/],
  ['APP_ID_MISMATCH',/云环境不匹配/],['MEMBER_NOT_FOUND',/会员记录/],
  ['POSTER_BATCH_FAILED',/云函数日志/]
 ]){
  responseOverride={errorCode:code};await page.generate();
  assert.match(page.data.error,message);assert.equal(page.data.readyCount,0);
 }
 responseOverride={records:[],skipped:[]};await page.generate();assert.match(page.data.error,/格式不兼容/);
 responseOverride=null;
 callError={errMsg:'cloud.callFunction:fail Error: UNSUPPORTED_ACTION'};await page.generate();assert.match(page.data.error,/部署新版/);
 callError={errMsg:'cloud.callFunction:fail FUNCTION_NOT_FOUND'};await page.generate();assert.match(page.data.error,/未找到 championAdmin/);
 callError=null;
 available=[];await page.generate();assert.match(page.data.error,/尚未录入/);
 skipped=[{slot:'firstPlacement',reason:'CONSENT_REQUIRED'},{slot:'coRunnerUpPlacement',reason:'MISSING_SNAPSHOT'}];
 await page.generate();assert.match(page.data.error,/下方各名次/);
 assert.match(page.data.skipped[0].message,/奖励墙/);assert.match(page.data.skipped[1].message,/不使用当前积分/);
 available=clone(records).slice(1);skipped=[{slot:'firstPlacement',reason:'AWARD_READ_FAILED'}];
 await page.generate();assert.equal(page.data.readyCount,3);assert.match(page.data.skipped[0].message,/赛果记录读取失败/);
 skipped=[];available=clone(records);available[0].posterScores=null;
 await page.generate();assert.equal(page.data.readyCount,3);assert.match(page.data.skipped[0].message,/数据格式异常/);
 available=clone(records);failExport=true;
 await page.generate();assert.equal(page.data.readyCount,3);assert.match(page.data.rows[0].error,/导出失败/);
 assert.ok(requests.length>=10);
 console.log('PASS UI: sequential per-award PNGs, no implicit save/publish, preview, batch/individual save, revocation and partial failures');
}

(async()=>{
 const records=await serverTests();
 await rendererTests(records);
 await consentUiTests();
 await uiTests(records);
 console.log('Admin award poster tests passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
