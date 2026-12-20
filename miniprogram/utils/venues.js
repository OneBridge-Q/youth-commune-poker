function dateAt(days = 0) {
 return new Date(Date.now() + (8 + 24 * days) * 3600000).toISOString().slice(0, 10);
}

const defaultCovers = {
 guandan: '/assets/venues/guandan.jpg',
 boardgames: '/assets/venues/boardgames.jpg',
 tea: '/assets/venues/tea.jpg'
};

function withCover(venue) {
 return { ...venue, coverUrl: venue.coverUrl || defaultCovers[venue.id] || '' };
}

async function call(action, data) {
 if (data?.venueId === 'holdem') throw Error('VENUE_HIDDEN');
 const result = await wx.cloud.callFunction({ name: 'venueBooking', data: { ...data, action } });
 if (!result.result || (action === 'list' && !Array.isArray(result.result.venues))) throw Error('VENUE_RESPONSE_INVALID');
 const payload = result.result;
 if (payload.venues) payload.venues = payload.venues.filter(venue => venue.id !== 'holdem').map(withCover);
 if (payload.venue) payload.venue = withCover(payload.venue);
 return payload;
}

function message(error) {
 const detail = [error?.errCode, error?.code, error?.errMsg, error?.message].filter(Boolean).join(' ');
 if (/FUNCTION_NOT_(?:FOUND|EXIST)|function (?:not found|not exist|does not exist)|云函数不存在/i.test(detail)) {
  return '场地云函数尚未部署。请在公司云环境部署 venueBooking。';
 }
 if (/INVALID_ENV|ENV_NOT_FOUND|环境不存在|非法的 env/i.test(detail)) {
  return '场地云环境配置有误。请核对小程序连接的公司云环境。';
 }
 if (/-502005|collection (?:not exist|does not exist)|COLLECTION_NOT_(?:FOUND|EXIST)|集合不存在/i.test(detail)) {
  return '场地数据库尚未初始化。请在当前云环境创建 venue_bookings 集合。';
 }
 if (/VENUE_RESPONSE_INVALID|UNSUPPORTED_ACTION|Cannot find module/i.test(detail)) {
  return '场地云函数版本或依赖异常。请重新部署 venueBooking 并选择云端安装依赖。';
 }
 const messages = {
  REGISTER_REQUIRED: '请先注册成为Club成员，再预约场地。',
  CONTACT_PHONE_REQUIRED: '请填写有效联系电话。',
  FORBIDDEN: '当前账号没有操作权限。',
  VENUE_HIDDEN: '该场地已下架。',
  VENUE_UNAVAILABLE: '该场地暂未开放预约。',
  PRICE_CHANGED: '价格已更新，请重新确认后预约。',
  SLOT_UNAVAILABLE: '该时段已被预约或已开始，请重新选择。',
  INVALID_DATE_OR_VENUE: '请选择有效场地和日期。',
  INVALID_VENUE_TITLE: '请输入 1–40 字的场地名称。',
  INVALID_VENUE_CAPACITY: '同时可预约数量须为 1–100 的整数。',
  INVALID_SETTINGS: '请检查价格、时段及图片格式。',
  INVALID_SLOTS: '时段请按 19:00-21:00 填写，每行一个，时段不能重叠。',
  PRICE_AND_SLOTS_REQUIRED: '上架前请填写大于零的价格及至少一个可预约时段。',
  ORDER_CLOSED: '该预约的状态已变化，请刷新查看。'
 };
 return messages[Object.keys(messages).find(code => detail.includes(code))] || '场地服务暂不可用，请稍后重试。';
}

function price(cents) {
 return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

function orderView(order) {
 const status = { booked: '已预约 · 到店支付', paid: '已收款', cancelled: '已取消' };
 const future = Date.parse(order.date + 'T' + order.start + ':00+08:00') > Date.now();
 return { ...order, amount: price(order.priceCents), statusLabel: status[order.status],
  canCancel: future && order.status === 'booked' };
}

module.exports = { call, dateAt, message, price, orderView };
