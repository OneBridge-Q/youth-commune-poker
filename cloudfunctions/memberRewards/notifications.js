'use strict';

const rewardLabels = {
 chips: ['筹码', '枚'],
 ticket: ['门票', '张'],
 rebuy: ['复活次数', '次']
};

function createNotifications(cloud, env = process.env) {
 const templateId = (env.REWARD_TEMPLATE_ID || '').trim();
 const rewardField = (env.REWARD_TEMPLATE_REWARD_FIELD || '').trim();
 const timeField = (env.REWARD_TEMPLATE_TIME_FIELD || '').trim();
 const state = env.REWARD_MINIPROGRAM_STATE || 'formal';
 const configured = /^[\w-]+$/.test(templateId) && /^thing\d+$/.test(rewardField) &&
  (!timeField || /^(time|date)\d+$/.test(timeField)) && ['developer', 'trial', 'formal'].includes(state);

 async function send(openid, type, quantity) {
  const [label, unit] = rewardLabels[type];
  const data = { [rewardField]: { value: label + ' ' + quantity + unit } };
  if (timeField) {
   const time = new Date(Date.now() + 28800000).toISOString().slice(0, 16).replace('T', ' ');
   data[timeField] = { value: time };
  }
  await cloud.openapi.subscribeMessage.send({
   touser: openid, templateId, data, miniprogramState: state, page: 'pages/rewards/index'
  });
 }

 return { templateId: configured ? templateId : '', send };
}

module.exports = { createNotifications };
