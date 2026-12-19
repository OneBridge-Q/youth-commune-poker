'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const path=require('node:path'),root=path.resolve(__dirname,'..');
function pageAt(name,replies){
 let definition,calls=[],nav=[],previews=[];
 const wx={cloud:{callFunction(o){calls.push(o);return replies(o);},getTempFileURL(){return Promise.reject(Error('avatar unavailable'));}},setNavigationBarTitle(){},previewImage:o=>previews.push(o),navigateTo:o=>nav.push(o.url),switchTab:o=>nav.push(o.url),getStorageSync:()=>'',removeStorageSync(){}};
 const context={wx,console,clearTimeout,setTimeout,Page(x){definition=x;},require(){return {products:[],upcoming:x=>x,findProduct:()=>null};}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'miniprogram/pages',name,'index.js'),'utf8'),context);
 definition.data=JSON.parse(JSON.stringify(definition.data));definition.setData=function(p){Object.assign(this.data,p);};
 return{page:definition,calls,nav,previews};
}
const tick=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
let passed=0;async function test(n,f){if(process.argv.includes('--ranking-only')&&!n.startsWith('ranking'))return;if(process.argv.includes('--admin-only')&&!/superadmin count|store admin|ordinary member and revoked admin|admin permission|recap photos precede copy/.test(n))return;await f();passed++;console.log('PASS '+n);}
(async()=>{
 await test('scores and superadmin count load into their respective sections',async()=>{
  const x=pageAt('profile',o=>Promise.resolve({result:o.name==='memberHome'
   ?{registered:true,member:{nickname:'苏提',skillPoints:120,rewardPoints:60}}
   :o.name==='adminProfile'?(o.data?{total:42}:{role:'superadmin'})
   :o.name==='activityAttendance'&&o.data.action==='storeCheckInStatus'?{count:5}
   :{records:[]}}));
  x.page.onShow();
  await tick();
  assert.equal(x.page.data.skillDisplay,'120');
  assert.equal(x.page.data.charmDisplay,'5');
  assert.equal(x.page.data.isSuperAdmin,true);
  assert.equal(x.page.data.memberCount,42);
 });
 await test('store admin does not request the system member count',async()=>{
  const x=pageAt('profile',o=>Promise.resolve({result:o.name==='memberHome'?{registered:true,member:{}}:o.name==='adminProfile'?{role:'admin'}:{records:[]}}));
  x.page.onShow();
  await tick();
  assert.equal(x.page.data.isAdmin,true);
  assert.equal(x.page.data.isSuperAdmin,false);
  assert(!x.calls.some(o=>o.data&&o.data.action==='memberCount'));
 });
 await test('store admin can expand workbench without superadmin role',async()=>{
  const x=pageAt('profile',o=>Promise.resolve({result:o.name==='memberHome'?{registered:true,member:{}}:o.name==='adminProfile'?{role:'admin'}:{records:[]}}));
  let codes=0;x.page.loadAdminCode=()=>{codes++;};
  x.page.onShow();await tick();
  assert.equal(x.page.data.isAdmin,true);assert.equal(x.page.data.isSuperAdmin,false);
  x.page.toggleAdmin();assert.equal(x.page.data.adminExpanded,true);assert.equal(codes,1);
  assert(!x.calls.some(o=>o.data&&o.data.action==='memberCount'));
  x.page.toggleAdmin();assert.equal(x.page.data.adminExpanded,false);
 });
 await test('ordinary member and revoked admin cannot open workbench',async()=>{
  let role='admin';
  const x=pageAt('profile',o=>o.name==='memberHome'?Promise.resolve({result:{registered:true,member:{}}}):
   o.name==='adminProfile'?(role==='admin'?Promise.resolve({result:{role}}):Promise.reject(Error('FORBIDDEN'))):Promise.resolve({result:{}}));
  x.page.loadAdminCode=()=>{};
  x.page.onShow();await tick();x.page.toggleAdmin();assert.equal(x.page.data.adminExpanded,true);
  role='member';x.page.onShow();await tick();
  assert.equal(x.page.data.isAdmin,false);assert.equal(x.page.data.isSuperAdmin,false);
  assert.equal(x.page.data.adminExpanded,false);assert.equal(x.page.data.adminAccessError,'');
  x.page.toggleAdmin();assert.equal(x.page.data.adminExpanded,false);
 });
 await test('admin permission check transport failure is retriable, not a silent role downgrade',async()=>{
  let fail=true;
  const x=pageAt('profile',o=>o.name==='memberHome'?Promise.resolve({result:{registered:true,member:{}}}):
   o.name==='adminProfile'?(fail?Promise.reject(Error('NETWORK_ERROR')):Promise.resolve({result:{role:'admin'}})):Promise.resolve({result:{}}));
  x.page.onShow();await tick();assert.equal(x.page.data.isAdmin,false);
  assert.match(x.page.data.adminAccessError,/重新检查/);
  fail=false;x.page.loadProfile();await tick();
  assert.equal(x.page.data.isAdmin,true);assert.equal(x.page.data.adminAccessError,'');
 });
 await test('unregistered visitors do not fetch protected modules',async()=>{const x=pageAt('profile',()=>Promise.resolve({result:{registered:false,member:{}}}));x.page.onShow();await tick();assert.equal(x.calls.length,1);assert.equal(x.page.data.registered,false);});
 await test('member errors do not masquerade as real zero scores',async()=>{const x=pageAt('profile',()=>Promise.reject(Error('offline')));x.page.onShow();await tick();assert(x.page.data.error);assert.equal(x.page.data.skillDisplay,'—');assert.equal(x.page.data.isAdmin,false);});
 await test('avatar errors do not hide profile',async()=>{const x=pageAt('profile',o=>Promise.resolve({result:o.name==='memberHome'?{registered:true,member:{nickname:'苏提',avatarFileID:'cloud://x'}}:o.name==='adminProfile'?{role:'member'}:{records:[],applications:[]}}));x.page.onShow();await tick();assert.equal(x.page.data.nickname,'苏提');assert.equal(x.page.data.registered,true);assert.equal(x.page.data.isAdmin,false);});
 await test('charisma card links to rules page',async()=>{const s=fs.readFileSync(path.join(root,'miniprogram/pages/profile/index.wxml'),'utf8');assert(s.includes('url="/pages/charisma/index"'));});
 await test('stale requests after tab leave cannot overwrite current identity',async()=>{let resolve;const x=pageAt('profile',()=>new Promise(r=>{resolve=r;}));x.page.onShow();x.page.onHide();resolve({result:{registered:true,member:{nickname:'stale'}}});await tick();assert.notEqual(x.page.data.nickname,'stale');});
 await test('reward wall loads on demand and retains the trophy detail link',async()=>{
  const x=pageAt('profile',()=>Promise.resolve({result:{records:[{id:'trophy-1'}]}}));
  assert.equal(x.calls.length,0);
  x.page.toggleRewardWall();
  await tick();
  assert.equal(x.calls[0].data.action,'mine');
  assert.equal(x.page.data.championPreview[0].id,'trophy-1');
  x.page.openChampion({currentTarget:{dataset:{id:'trophy-1'}}});
  assert.equal(x.nav[0],'/pages/moment/index?type=champion&id=trophy-1');
 });
 await test('activity links open the appropriate participation tabs',async()=>{
  for(const [options,expected] of [[{},'attended'],[{tab:'applied'},'applied']]){
   const x=pageAt('participation',()=>Promise.resolve({result:{
    participated:[{activityId:'attended'}],applications:[{activityId:'applied'}]
   }}));
   x.page.onLoad(options);
   x.page.onShow();
   await tick();
   assert.equal(x.page.data.visible[0].activityId,expected);
  }
 });
 await test('ranking rejects older unscoped service',async()=>{const x=pageAt('ranking',()=>Promise.resolve({result:{rows:[{nickname:'stranger',score:99}],me:{}}}));x.page.onShow();await tick();assert(x.page.data.error.includes('重新部署'));assert.equal(x.page.data.rows.length,0);});
 await test('ranking accepts explicit store scope without a personal card',async()=>{const x=pageAt('ranking',()=>Promise.resolve({result:{board:'battle',scope:'store',storeId:'store-001',nextOffset:null,rows:[{nickname:'同店会员',score:9,rank:1,key:'x'}]}}));x.page.onShow();await tick();assert.equal(x.page.data.rows.length,1);assert.equal(x.page.data.storeId,'store-001');assert.equal(x.page.data.me,undefined);});
 await test('ranking rejects older friends response',async()=>{const x=pageAt('ranking',()=>Promise.resolve({result:{board:'battle',scope:'confirmed_friends',friendCount:1,rows:[{nickname:'old',score:9}]}}));x.page.onShow();await tick();assert(x.page.data.error.includes('重新部署'));assert.equal(x.page.data.rows.length,0);});
 await test('ranking rejects system response in default store page',async()=>{const x=pageAt('ranking',()=>Promise.resolve({result:{board:'battle',scope:'system',storeId:null,rows:[{nickname:'other store',score:99}]}}));x.page.onShow();await tick();assert(x.page.data.error);assert.equal(x.page.data.rows.length,0);});
 await test('ranking rejects absent store identity in response',async()=>{const x=pageAt('ranking',()=>Promise.resolve({result:{board:'battle',scope:'store',rows:[]}}));x.page.onShow();await tick();assert(x.page.data.error.includes('重新部署'));});
 await test('ranking always explicitly requests store, without client storeId',async()=>{const x=pageAt('ranking',()=>Promise.resolve({result:{board:'battle',scope:'store',storeId:'store-001',nextOffset:null,rows:[]}}));x.page.onShow();await tick();assert.equal(x.calls[0].data.scope,'store');assert.equal(x.calls[0].data.storeId,undefined);});
 await test('ranking explains missing membership store instead of fallback',async()=>{const x=pageAt('ranking',()=>Promise.reject(Error('MEMBER_STORE_REQUIRED')));x.page.onShow();await tick();assert(x.page.data.error.includes('所属门店'));assert.equal(x.calls.length,1);assert.equal(x.page.data.rows.length,0);});
 await test('ranking ignores late reply after leaving tab',async()=>{let resolve;const x=pageAt('ranking',()=>new Promise(r=>{resolve=r;}));x.page.onShow();x.page.onHide();resolve({result:{board:'battle',scope:'store',storeId:'store-001',nextOffset:null,rows:[{nickname:'stale',score:9}]}});await tick();assert.equal(x.page.data.rows.length,0);});
 await test('ranking switches boards and appends rows when reaching the bottom',async()=>{
  const view=pageAt('ranking',({data})=>Promise.resolve({result:{
   board:data.board,scope:'store',storeId:'store-001',nextOffset:data.offset?null:40,
   scoringBasis:data.board==='charisma'?'quarter-attendance-days':'lifetime-skill-points',
   period:data.board==='charisma'?{key:'2026-Q4',label:'2026年第4季度'}:null,
   rows:[{key:'row-'+data.offset,nickname:data.board+data.offset,rank:data.offset+1,score:3}]
  }}));
  view.page.onShow();
  await tick();
  view.page.chooseBoard({currentTarget:{dataset:{board:'charisma'}}});
  await tick();
  assert.equal(view.page.data.rows[0].nickname,'charisma0');
  await view.page.onReachBottom();
  await tick();
  assert.deepEqual(Array.from(view.page.data.rows,row=>row.nickname),['charisma0','charisma40']);
  assert.equal(view.calls[2].data.periodKey,'2026-Q4');
  view.page.onReachBottom();
  assert.equal(view.calls.length,3);
  view.page.chooseBoard({currentTarget:{dataset:{board:'battle'}}});
  await tick();
  assert.equal(view.page.data.rows[0].nickname,'battle0');
  assert.equal(view.page.data.rows.length,1);
 });
 await test('home order: banner, welcome, activities; no score duplication',async()=>{const s=fs.readFileSync(path.join(root,'miniprogram/pages/home/index.wxml'),'utf8');assert(s.indexOf('class="hero"')<s.indexOf('class="welcome-card welcome-row"'));assert(s.indexOf('class="welcome-card welcome-row"')<s.indexOf('FIND YOUR CIRCLE'));assert(!/skillPoints|rewardPoints|value-rule/.test(s));assert.equal((s.match(/欢迎回来/g)||[]).length,1);});
 await test('personal card contains both values and preserves admin links',async()=>{const s=fs.readFileSync(path.join(root,'miniprogram/pages/profile/index.wxml'),'utf8');assert(s.indexOf('我的战力值')<s.indexOf('shortcut-grid'));assert(s.indexOf('我的魅力值')<s.indexOf('shortcut-grid'));for(const n of ['openRecapAdmin','openActivityAdmin','openAdmin','openChampionAdmin'])assert(s.includes(n));assert(!s.includes('value-rule'));});
 await test('recap photos precede copy and the member preview stays inside the admin workbench',async()=>{
  const home=fs.readFileSync(path.join(root,'miniprogram/pages/home/index.wxml'),'utf8');
  const profile=fs.readFileSync(path.join(root,'miniprogram/pages/profile/index.wxml'),'utf8');
  assert(home.includes('深圳福田'));
  assert(home.indexOf('class="recap-cover"')<home.indexOf('class="recap-content"'));
  assert.match(profile,/<block wx:if="{{isAdmin}}">\s*<view[^>]+bindtap="toggleAdmin">/);
  assert.match(profile,/<block wx:if="{{isSuperAdmin}}">\s*<navigator url="\/pages\/admin-members\/index\?mode=directory"[\s\S]*?场地管理[\s\S]*?<\/block>/);
  assert.match(profile,/<block wx:if="{{isSuperAdmin}}">\s*<navigator url="\/pages\/member-recaps\/index\?preview=1"[\s\S]*?指派管理员[\s\S]*?<\/block>/);
  assert(profile.indexOf('class="admin-panel"')<profile.indexOf('/pages/member-recaps/index?preview=1'));
  assert(profile.indexOf('/pages/member-recaps/index?preview=1')<profile.indexOf('已报名 · 待签到'));
  assert(profile.includes('url="/pages/admin-members/index?mode=directory"'));
 });
 await test('home thumbnails open recap detail, and only detail photos open the image gallery',async()=>{
  const photos=['https://example.test/portrait.jpg','https://example.test/landscape.jpg'];
  const recaps=[{id:'event-1',title:'第一场',photos},{id:'event-2',title:'第二场',photos}];
  const replies=o=>Promise.resolve({result:o.name==='activityRecaps'?{recaps}:{}});
  const home=pageAt('home',replies);
  home.page.onShow();
  await tick();
  const route=home.page.data.recaps[1].detailUrl;
  assert.equal(route,'/pages/activity-recap/index?id=event-2');
  const homeMarkup=fs.readFileSync(path.join(root,'miniprogram/pages/home/index.wxml'),'utf8');
  assert.match(homeMarkup,/<navigator[^>]+url="{{recap.detailUrl}}"/);
  assert.match(homeMarkup,/<image[^>]+class="recap-cover"[^>]+mode="aspectFit"/);
  const detailMarkup=fs.readFileSync(path.join(root,'miniprogram/pages/activity-recap/index.wxml'),'utf8');
  assert.match(detailMarkup,/<image[^>]+mode="aspectFit"[^>]+bindtap="previewPhoto"/);
  const app=JSON.parse(fs.readFileSync(path.join(root,'miniprogram/app.json'),'utf8'));
  assert(app.pages.includes('pages/activity-recap/index'));
  const detail=pageAt('activity-recap',replies);
  detail.page.onLoad({id:route.split('id=')[1]});
  await tick();
  assert.equal(detail.page.data.recap.title,'第二场');
  detail.page.previewPhoto({currentTarget:{dataset:{index:1}}});
  assert.equal(detail.previews[0].current,photos[1]);
  assert.deepEqual(detail.previews[0].urls,photos);
 });
 await test('member directory explains old deployment, missing index, and access errors',async()=>{
  let error={errMsg:'callFunction:fail',message:'UNSUPPORTED_ACTION'};
  const view=pageAt('admin-members',()=>Promise.reject(error));
  await view.page.loadDirectory();
  assert.match(view.page.data.directoryError,/未提供会员名单接口/);
  error={errMsg:'database query: index not found'};
  await view.page.loadDirectory();
  assert.match(view.page.data.directoryError,/缺少数据库索引/);
  error={errMsg:'callFunction:fail',message:'FORBIDDEN'};
  view.page.setData({directoryRows:[{id:'stale'}],nextCursor:'old'});
  await view.page.loadDirectory('old');
  assert.match(view.page.data.directoryError,/超级管理员/);
  assert.equal(view.page.data.directoryRows.length,0);
  assert.equal(view.page.data.nextCursor,'');
 });
 await test('ranking WXML is store-scoped and has no own standing',async()=>{const s=fs.readFileSync(path.join(root,'miniprogram/pages/ranking/index.wxml'),'utf8');assert(!/me\.score|me\.rank|my-standing|isMe|好友/.test(s));assert(s.includes('本店会员'));});
 console.log('TOTAL '+passed+' UI/structure tests passed; simulated Page only, not WeChat compiler.');
})().catch(e=>{console.error(e);process.exitCode=1;});
