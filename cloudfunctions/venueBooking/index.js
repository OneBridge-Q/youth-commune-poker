const cloud = require('wx-server-sdk');
const { findMember, APP_ID } = require('./memberLookup');
const { createService } = require('./service');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
exports.main = createService(cloud, findMember, APP_ID);
