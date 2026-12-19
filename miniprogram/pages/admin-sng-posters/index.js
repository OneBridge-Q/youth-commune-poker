const poster=require('../moment/sng-poster');
const LABELS={firstPlacement:'冠军',coChampionPlacement:'冠军搭档',secondPlacement:'亚军',coRunnerUpPlacement:'亚军搭档'};
const SKIPS={INVALID_PLACEMENT:'赛果槽位异常',INVALID_AWARD:'荣誉未认证、已撤销或与本场不匹配',
 MISSING_SNAPSHOT:'缺少完整获奖积分快照',PROFILE_UNAVAILABLE:'头像或会员资料不可用',
 CONSENT_REQUIRED:'会员尚未授权本次海报，或资料变更后需重新授权'};
const label=r=>r.place===2?(r.coRunnerUp?'亚军搭档':'亚军'):r.coChampion?'冠军搭档':'冠军';
const key=r=>JSON.stringify([r.id,r.place,r.coChampion,r.coRunnerUp,r.nickname,r.avatarFileID,
 r.posterScores.skill,r.posterScores.charisma,r.certificateId,r.awardedAt]);

Page({
 data:{activityTitle:'',loading:false,busy:false,rows:[],skipped:[],readyCount:0,error:''},
 onLoad(options){
  this._activityId=typeof options.activityId==='string'&&options.activityId.length<=120?options.activityId:'';
  if(!this._activityId){this.setData({error:'缺少活动编号'});return;}
  this.generate();
 },
 onUnload(){this._disposed=true;this._records=null;},
 async batch(){
  const {result}=await wx.cloud.callFunction({name:'championAdmin',data:{action:'posterBatch',activityId:this._activityId}});
  if(!result||result.activityId!==this._activityId||!Array.isArray(result.records)||!Array.isArray(result.skipped))throw Error('INVALID_RESPONSE');
  return result;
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
   if(!result.records.length)return;
   const canvas=await this.canvas();
   const rows=[];
   // Render/export sequentially. Each image has its own immutable temporary path.
   for(const record of result.records){
    if(this._disposed)return;
    const row={id:record.id,label:label(record),nickname:record.nickname,
     skill:record.posterScores.skill,charisma:record.posterScores.charisma,path:'',error:''};
    try{
     const details=await poster.loadAwardMemberDetails(record.avatarFileID);
     await poster.draw(canvas,record,details);
     row.path=await this.exportCanvas(canvas);
     if(this._disposed)return;
     this._records.set(record.id,record);
    }catch(e){row.error='头像读取或绘图导出失败，请重新生成。';}
    rows.push(row);
    if(!this._disposed)this.setData({rows:[...rows],readyCount:rows.filter(r=>r.path).length});
   }
  }catch(e){
   if(!this._disposed)this.setData({error:'无法获取本场海报，请检查管理员权限、活动状态及新版云函数部署。'});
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
    this.setData({rows:[],skipped:[],readyCount:0,error:'权限或活动核验失败，请重新获取海报。'});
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
