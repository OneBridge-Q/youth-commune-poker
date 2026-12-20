function bookingEnd(date, time) {
 if (time !== '24:00') return date + ' ' + time;
 const nextDay = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
 return nextDay + ' 00:00';
}

function createNotifications(cloud, collection, findMember, env = process.env) {
 const templateId = (env.VENUE_BOOKING_TEMPLATE_ID || '').trim();
 const venueField = (env.VENUE_BOOKING_VENUE_FIELD || '').trim();
 const timeField = (env.VENUE_BOOKING_TIME_FIELD || '').trim();
 const customerField = (env.VENUE_BOOKING_CUSTOMER_FIELD || '').trim();
 const phoneField = (env.VENUE_BOOKING_PHONE_FIELD || '').trim();
 const locationField = (env.VENUE_BOOKING_LOCATION_FIELD || '').trim();
 const location = Array.from((env.VENUE_BOOKING_LOCATION || '').trim()).slice(0, 20).join('');
 const endField = (env.VENUE_BOOKING_END_TIME_FIELD || '').trim();
 const fields = [venueField, timeField, customerField, phoneField, locationField, endField].filter(Boolean);
 const configured = /^[\w-]+$/.test(templateId) && /^thing\d+$/.test(venueField) &&
  /^(time|date)\d+$/.test(timeField) && (!customerField || /^thing\d+$/.test(customerField)) &&
  (!phoneField || /^phone_number\d+$/.test(phoneField)) &&
  (!locationField || (/^thing\d+$/.test(locationField) && !!location)) &&
  (!endField || /^(time|date)\d+$/.test(endField)) &&
  new Set(fields).size === fields.length;

 async function send(db, order) {
  if (!configured || (phoneField && !order.contactPhone)) return;
  const pageSize = 50;
  for (let offset = 0; ; offset += pageSize) {
   const { data: recipients } = await db.collection(collection).where({ kind: 'booking_subscription', templateId })
    .orderBy('_id', 'asc').skip(offset).limit(pageSize).get();
   const results = await Promise.allSettled(recipients.map(async recipient => {
    const member = await findMember(db, recipient.openid);
    if (!member || member._id !== recipient.memberId || !['admin', 'superadmin'].includes(member.role) || (member.status && member.status !== 'active') ||
     member.isTest === true || member.accountClosureRequestedAt) return;
    const data = {
     [venueField]: { value: Array.from(order.venueTitle).slice(0, 20).join('') },
     [timeField]: { value: order.date + ' ' + order.start }
    };
    if (customerField) data[customerField] = { value: Array.from(order.nickname).slice(0, 20).join('') };
    if (phoneField) data[phoneField] = { value: order.contactPhone };
    if (locationField) data[locationField] = { value: location };
    if (endField) data[endField] = { value: bookingEnd(order.date, order.end) };
    await cloud.openapi.subscribeMessage.send({
     touser: recipient.openid, templateId, data,
     page: 'pages/venue-orders/index?manage=1&date=' + order.date
    });
   }));
   for (const result of results) {
    if (result.status === 'rejected') {
     console.warn('[venueBooking:notify]', result.reason?.errCode || result.reason?.code || 'SEND_FAILED');
    }
   }
   if (recipients.length < pageSize) return;
  }
 }

 return { templateId: configured ? templateId : '', send };
}

module.exports = { createNotifications };
