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
  throw Error('STORE_QR_RESPONSE_INVALID');
 }
 const filePath=wx.env.USER_DATA_PATH+'/redcircle-store-checkin-'+result.day+'.png';
 try{wx.getFileSystemManager().writeFileSync(filePath,result.image,'base64');}
 catch(e){throw Error('STORE_QR_FILE_WRITE_FAILED');}
 return {day:result.day,filePath};
}

function storeCodeError(error){
 const detail=[error?.errCode,error?.errMsg,error?.message].filter(Boolean).join(' ');
 if(/FORBIDDEN|REGISTER_REQUIRED|MEMBER_NOT_ACTIVE|UNAUTHENTICATED/.test(detail)){
  return '请用已绑定门店的有效管理员账号生成签到码。';
 }
 if(/APP_ID_MISMATCH|INVALID_ENV|ENV_NOT_FOUND|非法的 env/.test(detail)){
  return '小程序与云环境不匹配，请检查公司云开发环境配置。';
 }
 if(/collection not exists|COLLECTION_NOT_(?:FOUND|EXIST)|-502005|集合不存在/i.test(detail)){
  return '签到数据库集合缺失，请在当前云环境检查 store_checkins。';
 }
 if(/STORE_QR_DEPENDENCY_UNAVAILABLE|Cannot find module ['"]qrcode/i.test(detail)){
  return '签到云函数缺少二维码依赖，请重新部署 activityAttendance 并选择云端安装依赖。';
 }
 if(/STORE_QR_RESPONSE_INVALID|UNSUPPORTED_ACTION|FUNCTION_NOT_(?:FOUND|EXIST)|function (?:not found|not exist)/i.test(detail)){
  return '请确认当前云环境已部署支持门店二维码的 activityAttendance 版本。';
 }
 if(/STORE_QR_FILE_WRITE_FAILED|STORE_QR_IMAGE_LOAD_FAILED/.test(detail)){
  return '签到码图片未能在当前设备打开，请刷新或重新进入小程序。';
 }
 if(/STORE_QR_RENDER_FAILED/.test(detail)){
  return '云端未能生成签到码图片，请查看 activityAttendance 云函数日志。';
 }
 return '签到码加载失败，请重试。若仍失败，请查看 activityAttendance 云函数日志。';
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

module.exports={PAGE,readToken,loadStoreCode,scanStoreCode,storeCodeError};
