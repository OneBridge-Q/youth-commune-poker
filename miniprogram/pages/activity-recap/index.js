Page({
 data:{recap:null,loading:true,error:''},
 onLoad(options={}){
  this.recapId=options.id||'';
  this.loadRecap();
 },
 async loadRecap(){
  this.setData({recap:null,loading:true,error:''});
  try{
   const {result}=await wx.cloud.callFunction({name:'activityRecaps',data:{action:'list'}});
   if(!result||!Array.isArray(result.recaps))throw Error('RECAP_LOAD_FAILED');
   const recap=result.recaps.find(item=>item.id===this.recapId);
   this.setData({recap:recap||null});
  }catch(error){
   this.setData({error:'活动回顾加载失败，请重试。'});
  }finally{
   this.setData({loading:false});
  }
 },
 previewPhoto(event){
  const photos=this.data.recap?.photos||[];
  const current=photos[Number(event.currentTarget.dataset.index)];
  if(current)wx.previewImage({current,urls:photos});
 }
});
