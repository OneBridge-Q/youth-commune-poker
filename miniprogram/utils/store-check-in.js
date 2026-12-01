const PAGE='/pages/check-in/index';

function readToken(value){
 try{
  const token=decodeURIComponent(value||'');
  return /^[a-f0-9]{32}$/.test(token)?token:'';
 }catch(e){return '';}
}

async function loadStoreCode(){
 const {result}=await wx.cloud.callFunction({name:'activityAttendance',data:{action:'storeCheckInCode'}});
 if(!result||result.format!=='png'||!result.image||!/^\d{4}-\d{2}-\d{2}$/.test(result.day)){
  throw Error('CODE_UNAVAILABLE');
 }
 const filePath=wx.env.USER_DATA_PATH+'/redcircle-store-checkin-'+result.day+'.png';
 wx.getFileSystemManager().writeFileSync(filePath,result.image,'base64');
 return {day:result.day,filePath};
}

function scanStoreCode(onToken,onComplete){
 wx.scanCode({
  onlyFromCamera:true,
  scanType:['qrCode'],
  success(scan){
   const match=String(scan.result||'').trim().match(/^redcircle:store-check-in:([a-f0-9]{32})$/);
   const token=match&&match[1];
   if(token)onToken(token);
   else wx.showToast({title:'请扫描红圈门店签到码',icon:'none'});
  },
  fail(error){
   if(!/cancel/i.test(error.errMsg||'')){
    wx.showToast({title:'无法扫码，请检查相机权限',icon:'none'});
   }
  },
  complete:onComplete
 });
}

module.exports={PAGE,readToken,loadStoreCode,scanStoreCode};
