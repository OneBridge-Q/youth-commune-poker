function directoryErrorState(error){
 const detail=[error?.errCode,error?.errMsg,error?.message].filter(Boolean).join(' ');
 if(/FORBIDDEN|UNAUTHENTICATED/.test(detail)){
  return {directoryRows:[],nextCursor:'',directoryError:'请用超级管理员账号登录后查看成员名单。'};
 }
 let message='成员名单加载失败，请重试。如果仍失败，请查看 adminProfile 云函数日志。';
 if(/APP_ID_MISMATCH|INVALID_ENV|ENV_NOT_FOUND|非法的 env/i.test(detail)){
  message='请确认当前小程序连接的是公司的云开发环境。';
 }else if(/UNSUPPORTED_ACTION|FUNCTION_NOT_FOUND|FUNCTION_NOT_EXIST|function (?:not found|not exist)/i.test(detail)){
  message='当前云环境的 adminProfile 未提供成员名单接口，请重新部署后重试。';
 }else if(/DIRECTORY_RESPONSE_INVALID/.test(detail)){
  message='成员名单接口返回不完整，请确认已部署最新版 adminProfile。';
 }else if(/INDEX_NOT_FOUND|(?:no|missing|required|create).*index|index.*(?:missing|not found|required)|缺少索引|需要创建索引/i.test(detail)){
  message='成员查询缺少数据库索引，请查看 adminProfile 云函数日志。';
 }
 return {directoryError:message};
}

Page({
 data:{keyword:'',members:[],searched:false,busy:false,error:'',
  directory:false,directoryRows:[],nextCursor:'',directoryBusy:false,directoryError:''},
 onLoad(options={}){
  if(options.mode!=='directory')return;
  this.setData({directory:true});
  wx.setNavigationBarTitle({title:'Club成员'});
  this.loadDirectory();
 },
 refreshDirectory(){
  if(this.data.directoryBusy)return;
  this.setData({directoryRows:[],nextCursor:''});
  this.loadDirectory();
 },
 loadMore(){
  if(this.data.nextCursor)this.loadDirectory(this.data.nextCursor);
 },
 async loadDirectory(cursor=''){
  if(this.data.directoryBusy)return;
  this.setData({directoryBusy:true,directoryError:''});
  try{
   const {result}=await wx.cloud.callFunction({name:'adminProfile',data:{action:'listMembers',cursor}});
   if(!result||!Array.isArray(result.members)||typeof result.nextCursor!=='string')throw Error('DIRECTORY_RESPONSE_INVALID');
   const rows=result.members.map(member=>({...member,initial:Array.from(member.nickname)[0]}));
   this.setData({
    directoryRows:cursor?this.data.directoryRows.concat(rows):rows,
    nextCursor:result.nextCursor
   });
  }catch(error){
   this.setData(directoryErrorState(error));
  }finally{
   this.setData({directoryBusy:false});
  }
 },
 avatarError(e){
  const index=e.currentTarget.dataset.index;
  if(this.data.directoryRows[index])this.setData({['directoryRows['+index+'].avatarSrc']:''});
 },
 onKeyword(e){
  this.setData({keyword:e.detail.value,members:[],searched:false,error:''});
 },
 async search(){
  const keyword=this.data.keyword.trim();
  if(this.data.busy)return;
  if(!keyword)return this.setData({error:'请输入完整昵称或成员编号。'});
  this.setData({busy:true,error:''});
  try{
   const {result}=await wx.cloud.callFunction({name:'adminProfile',data:{action:'findCandidates',keyword}});
   if(!result||!Array.isArray(result.members))throw Error('SEARCH_FAILED');
   if(this.data.keyword.trim()===keyword)this.setData({members:result.members,searched:true});
  }catch(e){this.setData({error:'查询失败，请检查管理员权限后重试。'});}
  finally{this.setData({busy:false});}
 },
 confirm(e){
  if(this.data.busy)return;
  const member=this.data.members.find(m=>m.id===e.currentTarget.dataset.id);
  if(!member||(member.role&&member.role!=='member'))return;
  wx.showModal({
   title:'指派门店管理员',
   content:member.nickname+' 将获得本门店的管理和指派权限。确认指派？',
   success:r=>{if(r.confirm)this.appoint(member.id);}
  });
 },
 async appoint(memberId){
  if(this.data.busy)return;
  this.setData({busy:true,error:''});
  try{
   const {result}=await wx.cloud.callFunction({name:'adminProfile',data:{action:'appointAdmin',memberId}});
   if(!result||!result.appointed)throw Error('APPOINT_FAILED');
   this.setData({members:this.data.members.map(m=>m.id===memberId?{...m,role:result.role||'admin'}:m)});
   wx.showToast({title:'指派成功'});
  }catch(e){this.setData({error:'指派失败，请重新搜索并确认该成员仍符合条件。'});}
  finally{this.setData({busy:false});}
 }
});
