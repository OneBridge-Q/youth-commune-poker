const {loadStoreCode,storeCodeError}=require('../../utils/store-check-in');
const SIGNED_OUT='redcircle:signed-out';
function displayScore(value){return typeof value==='number'&&isFinite(value)?String(value):'0';}
Page({
 data:{loading:true,error:'',registered:false,nickname:'',avatarSrc:'',initial:'圈',skillDisplay:'—',charmDisplay:'—',isAdmin:false,isSuperAdmin:false,signupTemplateId:'',signupSubscribing:false,adminAccessError:'',memberCount:null,adminExpanded:false,rewardExpanded:false,champions:[],championPreview:[],showAllChampions:false,championsLoading:false,championsError:''},
 onLoad:function(){wx.setNavigationBarTitle({title:'我的 · 红圈青年'});},
 onShow:function(){this.loadProfile();},
 onHide:function(){clearTimeout(this._codeTimer);this._seq=(this._seq||0)+1;},
 onUnload:function(){clearTimeout(this._codeTimer);this._seq=(this._seq||0)+1;},
 loadProfile:function(){
  var page=this,seq=(page._seq||0)+1;page._seq=seq;
  clearTimeout(page._codeTimer);
  page.setData({adminCode:'',adminCodeError:false,loading:true,error:'',registered:false,isAdmin:false,isSuperAdmin:false,signupTemplateId:'',signupSubscribing:false,adminAccessError:'',memberCount:null,avatarSrc:'',nickname:'',skillDisplay:'—',charmDisplay:'—',champions:[],championPreview:[],championsLoading:false,championNextOffset:0,championsError:''});
  if(wx.getStorageSync(SIGNED_OUT)){
   page.setData({loading:false,signedOut:true,adminExpanded:false});
   return;
  }
  page.setData({signedOut:false});
  wx.cloud.callFunction({name:'memberHome'}).then(function(response){
   if(seq!==page._seq)return;
   var result=response.result||{},m=result.member||{};
   if(typeof result.registered!=='boolean')throw Error('INVALID_MEMBER_RESPONSE');
   var name=m.nickname||'Club成员';
   page.setData({loading:false,registered:result.registered,nickname:name,closureRequested:m.closureRequested===true,initial:Array.from(name)[0]||'圈',skillDisplay:displayScore(m.skillPoints)});
   if(!result.registered)return;
   if(m.avatarFileID){
    wx.cloud.getTempFileURL({fileList:[m.avatarFileID]}).then(function(f){var file=f.fileList&&f.fileList[0];if(seq===page._seq&&file&&file.tempFileURL)page.setData({avatarSrc:file.tempFileURL});}).catch(function(){/* An unavailable avatar must not hide the member card. */});
   }
   page.loadStoreCheckInCount(seq);
   if(page.data.rewardExpanded)page.loadChampions(seq);
   wx.cloud.callFunction({name:'adminProfile'}).then(function(r){if(seq!==page._seq)return;
    const isAdmin=!!(r.result&&['admin','superadmin'].includes(r.result.role));
    const isSuperAdmin=isAdmin&&r.result.role==='superadmin';
    page.setData({isAdmin,isSuperAdmin,adminAccessError:'',...(!isAdmin?{adminExpanded:false}:{})});
    if(isAdmin&&page.data.adminExpanded)page.loadAdminCode();
    if(isSuperAdmin)page.loadMemberCount(seq);
    if(isAdmin){
     wx.cloud.callFunction({name:'activityMember',data:{action:'signupNotificationSettings'}}).then(({result})=>{
      if(seq===page._seq)page.setData({signupTemplateId:result?.templateId||''});
     }).catch(()=>{});
    }
   }).catch(function(error){
    if(seq!==page._seq)return;
    // FORBIDDEN is the normal response for a non-admin; transport/deployment errors are retriable.
    const detail=[error?.errCode,error?.errMsg,error?.message].filter(Boolean).join(' ');
    page.setData({isAdmin:false,isSuperAdmin:false,adminExpanded:false,adminCode:'',memberCount:null,
     adminAccessError:/FORBIDDEN/.test(detail)?'':'管理权限检查失败，点击重新检查'});
   });
  }).catch(function(){if(seq===page._seq)page.setData({loading:false,error:'个人资料暂未加载，请重试。',isAdmin:false});});
 },
 async subscribeActivitySignups(){
  const seq=this._seq;
  const templateId=this.data.signupTemplateId;
  if(!this.data.isAdmin||!templateId||this.data.signupSubscribing)return;
  this.setData({signupSubscribing:true});
  try{
   const selection=await wx.requestSubscribeMessage({tmplIds:[templateId]});
   if(seq!==this._seq)return;
   if(selection[templateId]!=='accept'){
    wx.showToast({title:'未开启报名提醒',icon:'none'});
    return;
   }
   const {result}=await wx.cloud.callFunction({name:'activityMember',data:{action:'subscribeSignupNotifications',templateId}});
   if(!result?.saved)throw Error('SUBSCRIPTION_NOT_SAVED');
   if(seq===this._seq)wx.showToast({title:'报名提醒已开启'});
  }catch(error){
   if(seq===this._seq)wx.showToast({title:'订阅失败，请重试',icon:'none'});
  }finally{
   if(seq===this._seq)this.setData({signupSubscribing:false});
  }
 },
 loadMemberCount:function(seq){
  wx.cloud.callFunction({name:'adminProfile',data:{action:'memberCount'}}).then(({result})=>{
   if(seq===this._seq&&result&&Number.isSafeInteger(result.total)&&result.total>=0){
    this.setData({memberCount:result.total});
   }
  }).catch(()=>{/* The directory remains available when the count fails. */});
 },
 async loadAdminCode(){
  if(!this.data.isAdmin||!this.data.adminExpanded)return;
  const seq=this._seq;
  this.setData({adminCode:'',adminCodeError:false});
  try{
   const {day,filePath}=await loadStoreCode();
   if(seq!==this._seq||!this.data.isAdmin||!this.data.adminExpanded)return;
   this.setData({adminCode:filePath,adminCodeDay:day});
   clearTimeout(this._codeTimer);
   const expires=Date.parse(day+'T00:00:00+08:00')+86400000;
   this._codeTimer=setTimeout(()=>this.loadAdminCode(),Math.max(1000,expires-Date.now()+1000));
  }catch(e){if(seq===this._seq&&this.data.isAdmin&&this.data.adminExpanded)this.setData({adminCodeError:storeCodeError(e)});}
 },
 onAdminCodeImageError(){
  if(this.data.adminCode)this.setData({adminCode:'',adminCodeError:storeCodeError(Error('STORE_QR_IMAGE_LOAD_FAILED'))});
 },
 loadStoreCheckInCount:function(seq){
  wx.cloud.callFunction({name:'activityAttendance',data:{action:'storeCheckInStatus'}}).then(r=>{
   const count=r.result&&r.result.count;
   if(seq===this._seq&&Number.isSafeInteger(count)&&count>=0)this.setData({charmDisplay:String(count)});
  }).catch(()=>{});
 },
 toggleRewardWall:function(){
  const rewardExpanded=!this.data.rewardExpanded;
  this.setData({rewardExpanded});
  if(rewardExpanded&&!this.data.championsLoading&&!this.data.champions.length)this.loadChampions(this._seq);
 },
 loadChampions:function(seq,offset){
  var page=this;
  if(offset&&page.data.championsLoading)return;
  page.setData({championsLoading:true,championsError:''});
  wx.cloud.callFunction({name:'championAdmin',data:{action:'mine',offset:offset||0}}).then(function(r){
   if(seq!==page._seq)return;
   var result=r.result||{},rows=(offset?page.data.champions:[]).concat(result.records||[]);
   page.setData({champions:rows,championPreview:page.data.showAllChampions?rows:rows.slice(0,3),
    championNextOffset:result.nextOffset||0,championsLoading:false});
  }).catch(function(){if(seq===page._seq)page.setData({championsLoading:false,championsError:'荣誉记录加载失败'});});
 },
 loadMoreChampions:function(){
  if(this.data.championNextOffset)this.loadChampions(this._seq,this.data.championNextOffset);
 },
 retryChampions:function(){this.loadChampions(this._seq);},
 toggleChampions:function(){var show=!this.data.showAllChampions;this.setData({showAllChampions:show,championPreview:show?this.data.champions:this.data.champions.slice(0,3)});},
 toggleAdmin:function(){
  if(!this.data.isAdmin)return;
  const adminExpanded=!this.data.adminExpanded;
  this.setData({adminExpanded});
  if(adminExpanded&&!this.data.adminCode)this.loadAdminCode();
  if(!adminExpanded){clearTimeout(this._codeTimer);this.setData({adminCode:'',adminCodeError:false});}
 },
 onAvatarError:function(){this.setData({avatarSrc:''});},
 signIn:function(){
  wx.removeStorageSync(SIGNED_OUT);
  this.loadProfile();
 },
 signOut:function(){
  wx.showModal({
   title:'退出登录',content:'退出后可用当前微信账号重新登录红圈。',
   success:r=>{
    if(!r.confirm)return;
    clearTimeout(this._codeTimer);
    wx.setStorageSync(SIGNED_OUT,true);
    this.loadProfile();
   }
  });
 },
 requestClosure:function(){
  if(this.data.closureRequested||this.data.closureBusy)return;
  wx.showModal({
   title:'申请注销账户',content:'确认提交注销申请？申请提交后账户进入待处理状态。',
   confirmText:'提交申请',confirmColor:'#a83232',
   success:async r=>{
    if(!r.confirm||this.data.closureBusy)return;
    this.setData({closureBusy:true});
    try{
     const {result}=await wx.cloud.callFunction({name:'memberHome',data:{action:'requestClosure',confirm:true}});
     if(!result||result.requested!==true)throw Error('CLOSURE_REQUEST_FAILED');
     this.setData({closureRequested:true});
     wx.showToast({title:'注销申请已提交',icon:'none'});
    }catch(e){wx.showToast({title:'提交失败，请重试',icon:'none'});}
    finally{this.setData({closureBusy:false});}
   }
  });
 },
 openRegister:function(){wx.navigateTo({url:'/pages/register/index'});},
 editProfile:function(){wx.navigateTo({url:'/pages/register/index?mode=edit'});},
 openActivities:function(){wx.navigateTo({url:'/pages/activities/index'});},
 openChampion:function(e){if(e.currentTarget.dataset.id)wx.navigateTo({url:'/pages/moment/index?type=champion&id='+encodeURIComponent(e.currentTarget.dataset.id)});},
 openAdmin:function(){wx.navigateTo({url:'/pages/admin-highlights/index'});},
 openChampionAdmin:function(){wx.navigateTo({url:'/pages/admin-champions/index'});},
 openActivityAdmin:function(){wx.navigateTo({url:'/pages/admin-activities/index?mode=manage'});},
 openActivityCreate:function(){wx.navigateTo({url:'/pages/admin-activities/index?mode=create'});},
 openRecapAdmin:function(){wx.navigateTo({url:'/pages/admin-recaps/index'});}
});
