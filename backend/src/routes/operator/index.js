const router = require('express').Router();
const { verifyToken } = require('../../middleware/auth');
const { requireRole } = require('../../middleware/roleGuard');

router.use(verifyToken, requireRole('operator'));

router.use(require('./profile'));
router.use(require('./stats'));
router.use(require('./packages'));
router.use(require('./departures'));
router.use(require('./bookings'));

module.exports = router;
