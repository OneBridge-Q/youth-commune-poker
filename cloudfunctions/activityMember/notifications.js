const { createHash } = require('crypto');

function canSubscribe(member) {
 return !!member && ['admin', 'superadmin'].includes(member.role) &&
  (!member.status || member.status === 'active') && member.isTest !== true &&
  !member.accountClosureRequestedAt && (member.role === 'superadmin' || !!member.storeId);
}

function createSignupNotifications(cloud, db, findMember, env = process.env) {
 const templateId = (env.ACTIVITY_SIGNUP_TEMPLATE_ID || '').trim();
 const titleField = (env.ACTIVITY_SIGNUP_TITLE_FIELD || '').trim();
 const timeField = (env.ACTIVITY_SIGNUP_TIME_FIELD || '').trim();
 const memberField = (env.ACTIVITY_SIGNUP_MEMBER_FIELD || '').trim();
 const locationField = (env.ACTIVITY_SIGNUP_LOCATION_FIELD || '').trim();
 const phoneField = (env.ACTIVITY_SIGNUP_PHONE_FIELD || '').trim();
 const fields = [titleField, timeField, memberField, locationField, phoneField].filter(Boolean);
 const configured = /^[\w-]+$/.test(templateId) && /^thing\d+$/.test(titleField) &&
  /^(time|date)\d+$/.test(timeField) && (!memberField || /^(thing|name)\d+$/.test(memberField)) &&
  (!locationField || /^thing\d+$/.test(locationField)) &&
  (!phoneField || /^phone_number\d+$/.test(phoneField)) &&
  new Set(fields).size === fields.length;
 const label = (value, fallback) => Array.from(value || fallback).slice(0, 20).join('');

 async function settings(action, member, openid, requested) {
  if (!canSubscribe(member)) throw Error('FORBIDDEN');
  if (action === 'signupNotificationSettings') return { templateId: configured ? templateId : '' };
  if (!configured || requested !== templateId) throw Error('NOTIFICATION_NOT_CONFIGURED');
  const id = 'signup_sub_' + createHash('sha256').update(member._id).digest('hex');
  await db.collection('activity_signups').doc(id).set({
   data: { kind: 'signup_subscription', openid, adminId: member._id, templateId }
  });
  return { saved: true };
 }

 async function send(signup) {
  if (!configured || !signup.storeId || (phoneField && !signup.contactPhone)) return;
  const pageSize = 50;
  for (let offset = 0;; offset += pageSize) {
   const { data: rows } = await db.collection('activity_signups').where({ kind: 'signup_subscription', templateId })
    .orderBy('_id', 'asc').skip(offset).limit(pageSize).get();
   const results = await Promise.allSettled(rows.map(async row => {
    const admin = await findMember(db, row.openid);
    if (!canSubscribe(admin) || admin._id !== row.adminId ||
      (admin.role !== 'superadmin' && admin.storeId !== signup.storeId)) return;
    const data = {
     [titleField]: { value: label(signup.title, '红圈活动') },
     [timeField]: { value: signup.startDate + ' ' + signup.startTime }
    };
    if (memberField) {
     const value = memberField.startsWith('name')
      ? (String(signup.nickname || '').match(/[A-Za-z\u3400-\u9fff·]/g) || []).slice(0, 10).join('') || '报名成员'
      : label(signup.nickname, 'Club成员');
     data[memberField] = { value };
    }
    if (locationField) data[locationField] = { value: label(signup.location, '详见活动页面') };
    if (phoneField) data[phoneField] = { value: signup.contactPhone };
    await cloud.openapi.subscribeMessage.send({
     touser: row.openid, templateId, data,
     page: 'pages/admin-attendance/index?id=' + encodeURIComponent(signup.activityId)
    });
   }));
   for (const result of results) {
    if (result.status === 'rejected') console.warn('[activityMember:notify]', result.reason?.errCode || 'SEND_FAILED');
   }
   if (rows.length < pageSize) return;
  }
 }

 return { settings, send };
}

module.exports = { createSignupNotifications };
