const PAGE='/pages/check-in/index';

function readToken(value){
 try{
  const token=decodeURIComponent(value||'');
  return /^[a-f0-9]{32}$/.test(token)?token:'';
 }catch(e){return '';}
}

function tokenFromScan(scan){
 for(const value of [scan.path,scan.result]){
  if(typeof value!=='string')continue;
  const [page,query]=value.split('?');
  if(!query||('/'+page.replace(/^\//,''))!==PAGE)continue;
  const scene=query.match(/(?:^|&)scene=([^&]+)/);
  const token=scene&&readToken(scene[1]);
  if(token)return token;
 }
 return '';
}

function scanStoreCode(onToken,onComplete){
 wx.scanCode({
  onlyFromCamera:true,
  scanType:['qrCode'],
  success(scan){
   const token=tokenFromScan(scan);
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

module.exports={PAGE,readToken,scanStoreCode};
