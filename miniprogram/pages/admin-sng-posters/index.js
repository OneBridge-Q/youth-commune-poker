const poster=require('../moment/sng-poster');
const LABELS={firstPlacement:'冠军',coChampionPlacement:'冠军搭档',secondPlacement:'亚军',coRunnerUpPlacement:'亚军搭档'};
const SKIPS={INVALID_PLACEMENT:'赛果槽位异常',INVALID_AWARD:'荣誉未认证、已撤销或与本场不匹配',
 INVALID_POSTER_DATA:'海报数据格式异常，请核对版本后重试',
 AWARD_READ_FAILED:'该赛果记录读取失败，请重试或请管理员核查记录',
 MEMBER_READ_FAILED:'该获奖会员记录读取失败，请重试',
 MISSING_SNAPSHOT:'缺少完整获奖时积分快照；不使用当前积分替代',
 PROFILE_UNAVAILABLE:'头像或会员资料不可用，请会员核对个人资料',
 CONSENT_REQUIRED:'会员需在「我的 → 奖励墙 → 本次荣誉海报」授权；头像或昵称变更后需重新授权'};
const ERRORS={
 APP_ID_MISMATCH:'小程序与云环境不匹配，请检查当前云环境。',
 UNAUTHENTICATED:'登录状态失效，请重新登录。',
 MEMBER_NOT_FOUND:'当前登录账号未找到会员记录，请确认账号。',
 IDENTITY_BLOCKED:'当前账号身份已停用，请联系超级管理员。',
 REGISTRATION_INCOMPLETE:'会员注册尚未完成，请先完成注册。',
 IDENTITY_MEMBER_MISSING:'会员身份关联异常，请联系超级管理员核查账号。',
 DUPLICATE_LEGACY_IDENTITY:'历史会员身份重复，请联系超级管理员核查账号。',
 FORBIDDEN:'当前账号没有有效管理员权限，请联系超级管理员核查授权。',
 WRONG_STORE:'当前管理员无权获取此门店的活动海报。',
 INVALID_INPUT:'活动编号无效，请返回赛果管理重新选择活动。',
 ACTIVITY_NOT_FOUND:'活动不存在或已被移除，请返回赛果管理重新选择。',
 ACTIVITY_NOT_ELIGIBLE:'活动未正式发布、尚未开始或为测试活动，不能生成海报。',
 ACTIVITY_READ_FAILED:'活动记录读取失败，请稍后重试。',
 ACTOR_READ_FAILED:'管理员身份核验读取失败，请稍后重试。',
 UNSUPPORTED_ACTION:'当前 championAdmin 云函数不支持海报接口，请部署新版。',
 INVALID_RESPONSE:'海报接口返回格式不兼容，请核对 championAdmin 云函数与小程序版本。',
 CLOUD_FUNCTION_MISSING:'未找到 championAdmin 云函数，请检查云环境及部署。',
 POSTER_BATCH_FAILED:'服务端海报核验失败，请查看 championAdmin 云函数日志后重试。',
 CLOUD_CALL_FAILED:'海报云函数调用失败，请检查网络、云环境或 championAdmin 调用日志。',
 CANVAS_UNAVAILABLE:'海报画布初始化失败，请返回页面后重新生成。'
};
function errorCode(e){
 const raw=[e?.message,e?.errMsg,e?.code,e?.errCode].filter(v=>v!==undefined).join(' ');
 const match=Object.keys(ERRORS).find(code=>new RegExp('(?:^|[^A-Z0-9_])'+code+'(?:$|[^A-Z0-9_])').test(raw));
 if(match)return match;
 if(/FUNCTION_NOT_FOUND|FUNCTION_NOT_EXIST|function not found|function does not exist|云函数不存在/i.test(raw))return 'CLOUD_FUNCTION_MISSING';
 return 'CLOUD_CALL_FAILED';
}
const errorMessage=e=>ERRORS[errorCode(e)];
const label=r=>r.place===2?(r.coRunnerUp?'亚军搭档':'亚军'):r.coChampion?'冠军搭档':'冠军';
const validRecord=r=>!!r&&typeof r.id==='string'&&!!r.id&&[1,2].includes(r.place)&&
 typeof r.coChampion==='boolean'&&typeof r.coRunnerUp==='boolean'&&
 (!r.coChampion||r.place===1)&&(!r.coRunnerUp||r.place===2)&&
 typeof r.nickname==='string'&&!!r.nickname&&typeof r.avatarFileID==='string'&&!!r.avatarFileID&&
 [r.posterScores?.skill,r.posterScores?.charisma].every(n=>Number.isSafeInteger(n)&&n>=0)&&
 typeof r.certificateId==='string'&&!!r.certificateId&&typeof r.awardedAt==='string'&&!!r.awardedAt;
const recordSlot=r=>r?.place===2?(r.coRunnerUp?'coRunnerUpPlacement':'secondPlacement'):
 r?.place===1?(r.coChampion?'coChampionPlacement':'firstPlacement'):null;
const key=r=>JSON.stringify([r.id,r.place,r.coChampion,r.coRunnerUp,r.nickname,r.avatarFileID,
 r.posterScores.skill,r.posterScores.charisma,r.certificateId,r.awardedAt]);

Page({
 data:{activityTitle:'',loading:false,busy:false,rows:[],skipped:[],readyCount:0,error:''},
 onLoad(options){
  this._activityId=typeof options.activityId==='string'&&!!options.activityId.trim()&&options.activityId.length<=120?options.activityId:'';
  if(!this._activityId){this.setData({error:'缺少活动编号'});return;}
  this.generate();
 },
 onUnload(){this._disposed=true;this._records=null;},
 async batch(){
  const {result}=await wx.cloud.callFunction({name:'championAdmin',data:{action:'posterBatch',activityId:this._activityId}});
  if(result?.errorCode)throw Error(Object.prototype.hasOwnProperty.call(ERRORS,result.errorCode)?result.errorCode:'POSTER_BATCH_FAILED');
  if(!result||result.activityId!==this._activityId||!Array.isArray(result.records)||!Array.isArray(result.skipped))throw Error('INVALID_RESPONSE');
  // A malformed individual record must not crash the remaining render loop or
  // the later revalidation. Never render incomplete or duplicate award data.
  const skipped=[...result.skipped],records=[];
  result.records.forEach((r,i)=>{
   if(!validRecord(r)||result.records.some((other,j)=>i!==j&&other?.id===r.id)){
    skipped.push({slot:recordSlot(r)||'invalid-'+i,reason:'INVALID_POSTER_DATA'});
   }else records.push(r);
  });
  return {...result,records,skipped};
 },
 canvas(){
  return new Promise((resolve,reject)=>{
   wx.createSelectorQuery().in(this).select('#batchCanvas').node(result=>{
    if(result?.node)resolve(result.node);else reject(Error('CANVAS_UNAVAILABLE'));
   }).exec();
  });
 },
 exportCanvas(canvas){
  return new Promise((resolve,reject)=>wx.canvasToTempFilePath({canvas,width:poster.WIDTH,height:poster.HEIGHT,
   destWidth:poster.WIDTH,destHeight:poster.HEIGHT,fileType:'png',
   success:r=>r.tempFilePath?resolve(r.tempFilePath):reject(Error('EXPORT_FAILED')),fail:reject},this));
 },
 async generate(){
  if(this.data.loading||this.data.busy||this._disposed||!this._activityId)return;
  this._records=new Map();
  this.setData({loading:true,rows:[],skipped:[],readyCount:0,error:''});
  try{
   const result=await this.batch();
   if(this._disposed)return;
   this.setData({activityTitle:result.activityTitle,skipped:result.skipped.map(s=>({
    slot:s.slot,label:LABELS[s.slot]||'名次',message:SKIPS[s.reason]||'记录待核验'
   }))});
   if(!result.records.length){
    this.setData({error:result.skipped.length?'本场暂无符合条件的海报，请按下方各名次的原因处理后重新核验。':'本场尚未录入可核验的冠亚军赛果，请先在赛果管理确认。'});
    return;
   }
   const canvas=await this.canvas();
   const rows=[];
   // Render/export sequentially. Each image has its own immutable temporary path.
   for(const record of result.records){
    if(this._disposed)return;
    const row={id:record.id,label:label(record),nickname:record.nickname,
     skill:record.posterScores.skill,charisma:record.posterScores.charisma,path:'',error:''};
    let stage='avatar';
    try{
     const details=await poster.loadAwardMemberDetails(record.avatarFileID);
     stage='draw';
     await poster.draw(canvas,record,details);
     stage='export';
     row.path=await this.exportCanvas(canvas);
     if(this._disposed)return;
     this._records.set(record.id,record);
    }catch(e){row.error={
     avatar:'头像下载或读取失败，请检查该会员头像与云存储访问权限。',
     draw:'海报绘制失败，请检查模板或头像图片。',
     export:'海报图片导出失败，请重新生成。'
    }[stage];}
    rows.push(row);
    if(!this._disposed)this.setData({rows:[...rows],readyCount:rows.filter(r=>r.path).length});
   }
  }catch(e){
   if(!this._disposed)this.setData({error:errorMessage(e)});
  }finally{if(!this._disposed)this.setData({loading:false});}
 },
 invalidate(id){
  this._records.delete(id);
  const rows=this.data.rows.map(r=>r.id===id?{...r,path:'',nickname:'',skill:'—',charisma:'—',error:'荣誉、授权或资料已变化，请重新核验并生成。'}:r);
  this.setData({rows,readyCount:rows.filter(r=>r.path).length});
 },
 async checkedPath(id){
  const record=this._records?.get(id),row=this.data.rows.find(r=>r.id===id);
  if(!record||!row?.path)throw Error('POSTER_UNAVAILABLE');
  // Revalidate the server authorization and compare the exact render inputs before each export action.
  let fresh;
  try{fresh=(await this.batch()).records;}
  catch(e){
   if(!this._disposed){
    this._records.clear();
    this.setData({rows:[],skipped:[],readyCount:0,error:errorMessage(e)});
   }
   throw Error('REVALIDATION_FAILED');
  }
  if(this._disposed)throw Error('PAGE_CLOSED');
  // Also remove stale images of other awards from the page, not just the tapped one.
  for(const [awardId,previous] of this._records){
   const current=fresh.find(r=>r.id===awardId);
   if(!current||key(current)!==key(previous))this.invalidate(awardId);
  }
  if(!this._records.has(id))throw Error('POSTER_STALE');
  return row.path;
 },
 async preview(e){
  if(this.data.busy||this.data.loading)return;
  this.setData({busy:true});
  try{
   const path=await this.checkedPath(e.currentTarget.dataset.id);
   if(!this._disposed)wx.previewImage({current:path,urls:[path],fail:()=>wx.showToast({title:'预览失败，请重试',icon:'none'})});
  }catch(e){if(!this._disposed)wx.showToast({title:'无法预览，请重新核验',icon:'none'});}
  finally{if(!this._disposed)this.setData({busy:false});}
 },
 saveOne(e){return this.save([e.currentTarget.dataset.id]);},
 saveAll(){return this.save(this.data.rows.filter(r=>r.path).map(r=>r.id));},
 async save(ids){
  if(this.data.busy||this.data.loading||!ids.length)return;
  this.setData({busy:true});
  let saved=0,failed=0,stale=0;
  try{
   for(const id of ids){
    if(this._disposed)return;
    let filePath;
    try{filePath=await this.checkedPath(id);}
    catch(e){stale++;continue;}
    if(this._disposed)return;
    try{
     await new Promise((resolve,reject)=>wx.saveImageToPhotosAlbum({filePath,success:resolve,fail:reject}));
     saved++;
    }catch(e){failed++;}
   }
   if(!this._disposed)wx.showModal({title:failed||stale?'保存结果':'保存成功',
    content:'已保存 '+saved+' 张。'+(stale?' '+stale+' 张核验失败，需重新生成。':'')+
     (failed?' '+failed+' 张保存失败，请检查相册权限。':''),showCancel:false});
  }finally{if(!this._disposed)this.setData({busy:false});}
 }
});
