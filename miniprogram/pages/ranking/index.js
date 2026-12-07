const RANKING_PATH='/pages/ranking/index';
const SHARE_IMAGE='assets/posters/ranking-share.png';
const BOARD_LABELS={battle:'战力榜',charisma:'魅力榜'};

Page({
 data:{board:'battle',loading:true,error:'',needsRegister:false,rows:[],scope:'store',storeId:'',
  period:null,nextOffset:null,loadingMore:false,moreError:'',timelinePreview:false},
 onLoad(options){
  const entry=wx.getEnterOptionsSync?wx.getEnterOptionsSync():wx.getLaunchOptionsSync?.();
  const timelinePreview=entry?.scene===1154;
  this.setData({board:options?.board==='charisma'?'charisma':'battle',timelinePreview});
  if(!timelinePreview&&wx.showShareMenu){
   this.shareImage=SHARE_IMAGE;
   if(wx.getFileSystemManager&&wx.env?.USER_DATA_PATH){
    try{
     const path=wx.env.USER_DATA_PATH+'/ranking-share.png';
     wx.getFileSystemManager().copyFileSync(SHARE_IMAGE,path);
     this.shareImage=path;
    }catch(error){
     console.warn('天梯榜分享封面无法复制，使用代码包图片',error);
    }
   }
   wx.showShareMenu({menus:['shareAppMessage','shareTimeline']});
  }
 },
 onShow(){if(!this.data.timelinePreview)this.load();},
 onShareAppMessage(){
  const {board}=this.data;
  return {title:'红圈Club · '+BOARD_LABELS[board],path:RANKING_PATH+'?board='+board,imageUrl:this.shareImage||SHARE_IMAGE};
 },
 onShareTimeline(){
  const {board}=this.data;
  return {title:'红圈Club · '+BOARD_LABELS[board],query:'board='+board,imageUrl:this.shareImage||SHARE_IMAGE};
 },
 shareTimelineHint(){
  wx.showModal({title:'分享到朋友圈',content:'点击右上角「···」，选择「分享到朋友圈」。',showCancel:false});
 },
 onHide(){this._seq=(this._seq||0)+1;},
 onUnload(){this._seq=(this._seq||0)+1;},
 onReachBottom(){this.loadMore();},
 chooseBoard(event){
  const board=event.currentTarget.dataset.board;
  if(board===this.data.board||!['battle','charisma'].includes(board))return;
  this.setData({board});
  this.load();
  if(wx.pageScrollTo)wx.pageScrollTo({scrollTop:0,duration:0});
 },
 load(){
  const seq=(this._seq||0)+1;
  this._seq=seq;
  this.setData({loading:true,error:'',needsRegister:false,rows:[],storeId:'',period:null,
   nextOffset:null,loadingMore:false,moreError:''});
  return this.fetchPage(0,seq);
 },
 loadMore(){
  const {loading,loadingMore,nextOffset}=this.data;
  if(loading||loadingMore||nextOffset===null)return;
  this.setData({loadingMore:true,moreError:''});
  return this.fetchPage(nextOffset,this._seq);
 },
 async fetchPage(offset,seq){
  const {board,period,storeId}=this.data;
  const request={board,scope:'store',offset};
  if(offset&&period)request.periodKey=period.key;
  try{
   const {result}=await wx.cloud.callFunction({name:'memberRankings',data:request});
   if(seq!==this._seq)return;
   const data=result||{};
   if(data.scope!=='store'||typeof data.storeId!=='string'||!data.storeId.trim()||data.nextOffset===undefined){
    throw Error('STORE_RANKINGS_UPDATE_REQUIRED');
   }
   if(offset&&data.storeId!==storeId)return this.load();
   if(board==='charisma'&&data.scoringBasis!=='quarter-attendance-days')throw Error('STORE_RANKINGS_UPDATE_REQUIRED');
   if(data.board!==board||!Array.isArray(data.rows)||
      (data.nextOffset!==null&&(!Number.isSafeInteger(data.nextOffset)||data.nextOffset<=offset))){
    throw Error('INVALID_RANKING_RESPONSE');
   }
   if(board==='charisma'&&(!data.period||typeof data.period.key!=='string'))throw Error('INVALID_RANKING_RESPONSE');
   this.setData({loading:false,loadingMore:false,rows:offset?this.data.rows.concat(data.rows):data.rows,
    storeId:data.storeId,period:data.period||null,nextOffset:data.nextOffset});
  }catch(error){
   if(seq!==this._seq)return;
   const text=[error.errMsg,error.message].filter(Boolean).join(' ');
   if(offset&&text.includes('RANKING_PERIOD_CHANGED'))return this.load();
   const needsRegister=text.includes('REGISTER_REQUIRED');
   const message=needsRegister?'注册成为成员后即可查看红圈Club天梯榜。':
    text.includes('STORE_RANKINGS_UPDATE_REQUIRED')?'天梯榜服务需要更新，请重新部署 memberRankings。':
    text.includes('MEMBER_STORE_REQUIRED')?'尚未设置所属门店，请联系管理员。':
    text.includes('FUNCTION_NOT_FOUND')?'天梯榜服务尚未部署，请联系管理员。':'天梯榜加载失败，请稍后重试。';
   this.setData(offset?{loadingMore:false,moreError:message}:{loading:false,error:message,needsRegister});
  }
 },
 onAvatarError(event){
  const {index, src}=event.currentTarget.dataset;
  if(this.data.rows[index]?.avatarSrc===src)this.setData({['rows['+index+'].avatarSrc']:''});
 },
 register(){wx.navigateTo({url:'/pages/register/index'});}
});
