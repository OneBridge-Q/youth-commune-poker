Page({data:{keyword:'',members:[],memberId:'',memberName:'',activities:[],activityLabels:[],activityIndex:-1,
 placeIndex:0,places:['冠军 · 战力 +3','亚军 · 战力 +1','冠军搭档 · 战力 +3','亚军搭档 · 战力 +1','深筹赛冠军 · 战力 +4','深筹赛亚军 · 战力 +2','深筹赛季军 · 战力 +1'],pending:[],verified:[],busy:false,activityError:false},
 onShow(){this.refresh();this.loadActivities();},
 onKeyword(e){this.setData({keyword:e.detail.value});},
 async search(){if(this.data.keyword.trim().length<2)return wx.showToast({title:'至少输入2字',icon:'none'});try{const r=await wx.cloud.callFunction({name:'highlightAdmin',data:{action:'members',keyword:this.data.keyword.trim()}});this.setData({members:r.result.members||[]});}catch(e){wx.showToast({title:'搜索失败',icon:'none'});}},
 choose(e){this.setData({memberId:e.currentTarget.dataset.id,memberName:e.currentTarget.dataset.name,members:[]});},
 async loadActivities(){
  try{
   const res=await wx.cloud.callFunction({name:'activityAdmin',data:{action:'list'}});
   const activities=(res.result.activities||[]).filter(item=>item.status==='published'&&!item.isTest&&
    new Date(item.startDate+'T'+item.startTime+':00+08:00').getTime()<=Date.now());
   const previous=this.data.activities[this.data.activityIndex];
   const previousIndex=previous?activities.findIndex(item=>item.id===previous.id):-1;
   const activityIndex=activities.length?Math.max(0,previousIndex):-1;
   this.setData({activities,activityIndex,activityLabels:activities.map(item=>item.startDate+' · '+item.title),activityError:false});
   this.refreshPlacements();
  }catch(e){this.setData({activityError:true});}
 },
 chooseActivity(e){
  this.setData({activityIndex:Number(e.detail.value),memberId:'',memberName:''});
  this.refreshPlacements();
 },
 async refreshPlacements(){
  const activity=this.data.activities[this.data.activityIndex];
  const sequence=(this._placementSequence||0)+1;
  this._placementSequence=sequence;
  this.setData({placements:[],placementError:false});
  if(!activity)return;
  try{
   const res=await wx.cloud.callFunction({name:'championAdmin',data:{action:'list',status:'verified',activityId:activity.id}});
   if(this._placementSequence===sequence)this.setData({placements:res.result.records||[]});
  }catch(e){
   if(this._placementSequence===sequence)this.setData({placementError:true});
  }
 },
 openBatchPosters(){
  const activity=this.data.activities[this.data.activityIndex];
  // The batch endpoint independently revalidates permissions and each slot.
  // A failed list call must not prevent access to its diagnostics.
  if(!activity||this.data.busy||typeof activity.id!=='string'||!activity.id.trim())return;
  wx.navigateTo({url:'/pages/admin-sng-posters/index?activityId='+encodeURIComponent(activity.id)});
 },
 choosePlace(e){this.setData({placeIndex:Number(e.detail.value)});},
 async create(){
  const {busy,activities,activityIndex,memberId,placeIndex}=this.data;
  if(busy)return;
  const activity=activities[activityIndex];
  if(!activity||!memberId)return wx.showToast({title:'请选择活动和已签到成员',icon:'none'});
  if(![0,1,2,3,4,5,6].includes(placeIndex))return wx.showToast({title:'请选择有效名次',icon:'none'});
  this.setData({busy:true});
  try{
   const request=placeIndex>=4?{action:'awardDeepStackPlacement',activityId:activity.id,memberId,place:placeIndex-3}:
    placeIndex===3?{action:'awardRunnerUpPartner',activityId:activity.id,memberId}:
    {action:'awardPlacement',activityId:activity.id,memberId,place:placeIndex===1?2:1,coChampion:placeIndex===2};
   const {result}=await wx.cloud.callFunction({name:'championAdmin',data:request});
   if(!result?.id)throw Error('SAVE_FAILED');
   const title=result.unchanged?'已录入':'奖杯与战力已发放';
   wx.showToast({title,icon:'none'});
   this.setData({memberId:'',memberName:''});
   this.refresh();
  }catch(e){
   const error=String(e.errMsg||e.message||e);
   const hints={
    PLACEMENT_TAKEN:'该名次已录入，或成员已有本场名次。更正前请撤销原记录。',
    CHECK_IN_REQUIRED:'请在「活动管理 → 名单与签到」确认同一场活动、同一位成员已签到。若已补签，请检查 championAdmin 是否已部署最新版。',
    ACTIVITY_NOT_ELIGIBLE:'请选择已开始的正式活动。',
    MEMBER_NOT_ELIGIBLE:'该成员不符合本场战力结算条件。',
    UNSUPPORTED_ACTION:'请先部署含亚军搭档功能的新版 championAdmin 云函数。'
   };
   const code=Object.keys(hints).find(key=>error.includes(key));
   wx.showModal({title:'赛果录入失败',content:hints[code]||'请确认账号权限及云函数部署后重试。',showCancel:false});
  }finally{this.setData({busy:false});}
 },
 async restoreEliminations(){
  if(this.data.busy||this.data.restoreAccess!=='ready')return;
  this.setData({busy:true});
  let restored=0,missing=0;
  try{
   const {confirm}=await wx.showModal({title:'恢复历史淘汰扣分',content:'补回所有成员因淘汰被扣除的战力值。已补回的记录会自动跳过。'});
   if(!confirm)return;
   let cursor;
   do{
    const data={action:'restoreEliminations'};
    if(cursor)data.cursor=cursor;
    const {result}=await wx.cloud.callFunction({name:'championAdmin',data});
    if(!Number.isInteger(result?.restored))throw Error('RESTORE_FAILED');
    restored+=result.restored;
    missing+=result.missing;
    cursor=result.nextCursor;
   }while(cursor);
   wx.showModal({title:missing?'有记录待核查':'历史扣分核对完成',content:'本次补回 '+restored+' 分。'+(missing?'有 '+missing+' 笔记录找不到对应成员。':''),showCancel:false});
  }catch(e){
   wx.showModal({title:'补分未完成',content:'本次收到 '+restored+' 分的补分回执。可再次运行，已补回的记录会自动跳过。',showCancel:false});
  }finally{this.setData({busy:false});}
 },
 async refresh(){
  this.refreshPlacements();
  this.setData({restoreAccess:'loading'});
  try{
   const {result}=await wx.cloud.callFunction({name:'championAdmin',data:{action:'list',status:'pending'}});
   const restoreAccess=typeof result.isSuperAdmin!=='boolean'?'outdated':result.isSuperAdmin?'ready':'forbidden';
   this.setData({restoreAccess,pending:result.records||[]});
   const {result:verified}=await wx.cloud.callFunction({name:'championAdmin',data:{action:'list',status:'verified'}});
   this.setData({verified:(verified.records||[]).filter(item=>!item.placement)});
  }catch(e){
   if(this.data.restoreAccess==='loading')this.setData({restoreAccess:'failed'});
   wx.showToast({title:'列表加载失败',icon:'none'});
  }
 },
 markTest(e){const id=e.currentTarget.dataset.id,isTest=e.currentTarget.dataset.test!==true,page=this;
 wx.showModal({title:isTest?'标记测试证书':'恢复正式证书',content:isTest?'确认这是联调测试荣誉，不计入成长履历？':'确认该证书对应真实活动，应纳入成长履历？',success:async function(r){
 if(!r.confirm)return;
 try{await wx.cloud.callFunction({name:'championAdmin',data:{action:'markTest',id,isTest,reason:isTest?'管理员确认：证书联调测试':'管理员核实：真实活动证书'}});
 wx.showToast({title:'标记成功'});page.refresh();
 }catch(err){console.error('[champion:markTest]',err);wx.showToast({title:'标记失败，仅超级管理员可操作',icon:'none'});}
 }});},review(e){const id=e.currentTarget.dataset.id,decision=e.currentTarget.dataset.decision;wx.showModal({title:'确认操作',content:'确认'+(decision==='verified'?'认证历史荣誉':decision==='voided'?'撤销荣誉及本次发放的战力值（如有）':'驳回记录')+'？',success:async r=>{if(!r.confirm)return;try{await wx.cloud.callFunction({name:'championAdmin',data:{action:'review',id,decision}});wx.showToast({title:'操作成功'});this.refresh();}catch(err){wx.showToast({title:'操作失败',icon:'none'});}}});}
});