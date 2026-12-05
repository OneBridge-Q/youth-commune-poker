'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
function load(name,respond){
 let page,calls=[],modals=[],navigations=[],scans=[],toasts=[];
 const filename=path.join(root,'miniprogram/pages',name,'index.js');
 const wx={env:{USER_DATA_PATH:'/mock'},cloud:{callFunction:r=>{calls.push(r);return respond(r);},getTempFileURL:()=>Promise.resolve({fileList:[]})},showToast:o=>toasts.push(o.title),showModal:o=>{modals.push(o);},navigateTo:o=>navigations.push(o.url),switchTab(){},getStorageSync(){},scanCode:o=>scans.push(o)};
 const context=vm.createContext({Page:p=>page=p,wx,console,Date,Math,Object,Array,String,Number,Error,Promise});
 const requireFromPage=createRequire(filename);
 context.require=specifier=>{
  if(!specifier.endsWith('/store-check-in'))return requireFromPage(specifier);
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(requireFromPage.resolve(specifier),'utf8'),{wx,module:mod});
  return mod.exports;
 };
 vm.runInContext(fs.readFileSync(filename,'utf8'),context);
 page.data=JSON.parse(JSON.stringify(page.data));page.setData=function(p){Object.assign(this.data,p);};
 return {page,calls,modals,navigations,scans,toasts};
}
const tick=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
const event={currentTarget:{dataset:{id:'s1'}}};
let passed=0;async function test(n,f){await f();passed++;console.log('PASS '+n);}
(async()=>{
 await test('store QR distinguishes missing cloud dependencies, outdated responses, and image errors',async()=>{
  for(const [respond,hint] of [
   [()=>Promise.reject(Error('STORE_QR_DEPENDENCY_UNAVAILABLE')),/云端安装依赖/],
   [()=>Promise.resolve({result:{image:'legacy'}}),/已部署支持门店二维码/],
   [()=>Promise.resolve({result:{day:'2026-12-05',image:'test',format:'png'}}),/当前设备打开/]
  ]){
   const {page}=load('check-in',respond);
   page.onLoad({manage:'1'});
   await page.loadCode();
   assert.match(page.data.error,hint);
   assert.equal(page.data.loading,false);
  }
  const {page}=load('check-in',()=>Promise.resolve({}));
  page.setData({codePath:'test.png'});
  page.onCodeImageError();
  assert.equal(page.data.codePath,'');
  assert.match(page.data.error,/当前设备打开/);
 });
 await test('roster response populates separate counts',async()=>{const x=load('admin-attendance',()=>Promise.resolve({result:{activity:{id:'e',title:'活动'},stats:{registered:2,checkedIn:1,notCheckedIn:1},rows:[{id:'s1',nickname:'会员',attendanceVersion:1}],canCheckIn:true,nextOffset:null}}));x.page.onLoad({id:'e'});x.page.onShow();await tick();assert.equal(x.page.data.stats.checkedIn,1);assert.equal(x.page.data.rows.length,1);});
 await test('stale roster response after tab leave ignored',async()=>{let resolve;const x=load('admin-attendance',()=>new Promise(r=>{resolve=r;}));x.page.onLoad({id:'e'});x.page.onShow();x.page.onHide();resolve({result:{activity:{id:'e'},rows:[{id:'stale'}]}});await tick();assert.equal(x.page.data.rows.length,0);});
 await test('short revoke reason never calls backend',async()=>{const x=load('admin-attendance',()=>Promise.resolve({result:{}}));x.page.data.revokeTarget={id:'s1'};x.page.data.reason='';x.page.revoke();assert.equal(x.calls.length,0);assert(x.page.data.error.includes('原因'));});
 await test('busy state prevents duplicate operation',async()=>{let resolve;const x=load('admin-attendance',()=>new Promise(r=>{resolve=r;}));const row={id:'s1',attendanceVersion:0};x.page.data.id='e';x.page.operate('checkIn',row,'');x.page.operate('checkIn',row,'');assert.equal(x.calls.length,1);assert.equal(x.page.data.busy,true);});
 await test('retry reuses same idempotency key after ambiguous failure',async()=>{const x=load('admin-attendance',()=>Promise.reject(Error('network lost'))),row={id:'s1',attendanceVersion:0};x.page.data.id='e';x.page.operate('checkIn',row,'');await tick();x.page.operate('checkIn',row,'');await tick();assert.equal(x.calls[0].data.requestId,x.calls[1].data.requestId);});
 await test('check-in asks admin to confirm arrival',async()=>{const x=load('admin-attendance',()=>Promise.resolve({result:{}}));x.page.data.rows=[{id:'s1',nickname:'会员甲'}];x.page.checkIn(event);assert.equal(x.modals.length,1);assert(x.modals[0].content.includes('已经到场'));assert.equal(x.calls.length,0);});
 await test('participation page rejects old backend instead of empty history',async()=>{const x=load('participation',()=>Promise.resolve({result:{applications:[]}}));x.page.onShow();await tick();assert(x.page.data.error.includes('重新部署'));});
 await test('participation tab starts with attended not registrations',async()=>{const x=load('participation',()=>Promise.resolve({result:{applications:[{activityId:'a'}],participated:[{activityId:'b',isTest:true}]}}));x.page.onShow();await tick();assert.equal(x.page.data.visible[0].activityId,'b');assert.equal(x.page.data.visible[0].isTest,true);x.page.choose({currentTarget:{dataset:{tab:'applied'}}});assert.equal(x.page.data.visible[0].activityId,'a');});
 await test('growth refresh clears stale participation before loading',async()=>{const x=load('growth',()=>Promise.reject(Error('offline')));x.page.data.summary={checkedInActivities:99};x.page.onShow();assert.equal(x.page.data.summary,null);await tick();assert(x.page.data.error);assert.equal(x.page.data.summary,null);});
 await test('detail explains refusal to cancel a checked-in signup',async()=>{const x=load('activity-detail',r=>r.data.action==='cancel'?Promise.reject(Error('CHECKED_IN_CONTACT_ADMIN')):Promise.resolve({result:{activity:{id:'e'},myStatus:'checked_in'}}));x.page.data.id='e';x.page.cancel();x.modals[0].success({confirm:true});await tick();assert(x.modals[1].content.includes('已签到'));assert.equal(x.page.data.myStatus,'checked_in');});
 await test('home scans a standalone store QR and rejects the former mini-program code',async()=>{
  const x=load('home',()=>Promise.resolve({result:{}}));
  const token='0123456789abcdef0123456789abcdef';
  x.page.goCheckIn();
  x.page.goCheckIn();
  assert.equal(x.scans.length,1);
  x.scans[0].success({path:'pages/check-in/index?scene='+token});
  assert.equal(x.navigations.length,0);
  assert.equal(x.toasts.length,1);
  x.scans[0].complete();
  x.page.goCheckIn();
  x.scans[1].success({result:'redcircle:store-check-in:'+token});
  assert.equal(x.navigations[0],'/pages/check-in/index?token='+token);
 });
 await test('check-in uses the store QR token and offers registration to guests',async()=>{
  const token='0123456789abcdef0123456789abcdef';
  const x=load('check-in',o=>Promise.resolve({result:o.name==='memberHome'?{registered:true}:{status:'checked_in'}}));
  x.page.onLoad({token});
  x.page.onShow();
  await tick();
  assert.equal(x.calls[1].data.token,token);
  assert.equal(x.page.data.done,'签到成功');
  const guest=load('check-in',()=>Promise.resolve({result:{registered:false}}));
  guest.page.onLoad();
  guest.page.onShow();
  await tick();
  guest.page.scan();
  guest.scans[0].success({result:'redcircle:store-check-in:'+token});
  assert.equal(guest.navigations[0],'/pages/register/index?from=check-in&token='+token);
 });
 await test('superadmin searches and confirms by member ID before submitting a backfill',async()=>{
  const x=load('admin-attendance',o=>{
   if(o.data.action==='searchMembers')return Promise.resolve({result:{members:[{id:'member-b',nickname:'同名会员',attendanceVersion:0}]}});
   if(o.data.action==='backfill')return Promise.resolve({result:{id:'attendance-b',status:'checked_in'}});
   return Promise.resolve({result:{activity:{id:'e',title:'往期活动'},rows:[],canBackfill:true}});
  });
  x.page.onLoad({id:'e'});
  x.page.onShow();
  await tick();
  x.page.onMemberKeyword({detail:{value:'同名'}});
  await x.page.findMembers();
  x.page.confirmBackfill({currentTarget:{dataset:{id:'member-b'}}});
  assert.equal(x.calls.filter(call=>call.data.action==='backfill').length,0);
  assert(x.modals[0].content.includes('往期活动'));
  x.modals[0].success({confirm:true});
  await tick();
  const request=x.calls.find(call=>call.data.action==='backfill').data;
  assert.equal(request.memberId,'member-b');
  assert.equal(request.signupId,undefined);
  assert.equal(request.expectedVersion,0);
 });
 await test('activity management opens a direct backfill route for superadmins',async()=>{
  const x=load('admin-activities',o=>Promise.resolve({result:{role:o.data?'admin':'superadmin'}}));
  const event={currentTarget:{dataset:{id:'e'}}};
  x.page.openBackfill(event);
  assert.equal(x.navigations.length,0);
  await x.page.loadRole();
  x.page.openBackfill(event);
  assert.equal(x.navigations[0],'/pages/admin-attendance/index?id=e&backfill=1');
 });
 await test('direct backfill route explains an old cloud function and clears the notice after refresh',async()=>{
  const result={activity:{id:'e',title:'往期活动'},rows:[]};
  const x=load('admin-attendance',()=>Promise.resolve({result}));
  x.page.onLoad({id:'e',backfill:'1'});
  x.page.onShow();
  await tick();
  assert.equal(x.page.data.canBackfill,false);
  assert.match(x.page.data.backfillNotice,/重新部署 activityAttendance/);
  result.canBackfill=false;
  x.page.search();
  await tick();
  assert.match(x.page.data.backfillNotice,/超级管理员账号/);
  result.canBackfill=true;
  x.page.search();
  await tick();
  assert.equal(x.page.data.canBackfill,true);
  assert.equal(x.page.data.backfillNotice,'');
 });
 await test('WXML tap/submit handlers exist in new pages',async()=>{for(const name of ['admin-attendance','participation','activity-detail','growth','admin-activities','check-in']){const x=load(name,()=>Promise.resolve({result:{}}));const markup=fs.readFileSync(path.join(root,'miniprogram/pages',name,'index.wxml'),'utf8');const names=[...markup.matchAll(/bind(?:tap|input|change)="([a-zA-Z0-9_]+)"/g)].map(m=>m[1]);names.forEach(n=>assert.equal(typeof x.page[n],'function',name+':'+n));}});
 await test('page routes include both new pages',async()=>{const app=JSON.parse(fs.readFileSync(path.join(root,'miniprogram/app.json'),'utf8'));assert(app.pages.includes('pages/admin-attendance/index'));assert(app.pages.includes('pages/participation/index'));});
 console.log('TOTAL '+passed+' UI tests passed (simulated Page, not WeChat compiler).');
})().catch(e=>{console.error(e);process.exitCode=1;});
