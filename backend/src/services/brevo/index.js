/* Centralized Brevo Communication Infrastructure (Email + Transactional SMS). */

const brevoClient = require('./brevoClient');
const emailService = require('./emailService');
const smsService = require('./smsService');

module.exports = {
  ...brevoClient,
  ...emailService,
  ...smsService,
};
