const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { changeOrderStatus } = require('../services/orderLifecycle');

const router = express.Router();

router.use(requireAuth);

router.post('/:id/cancel', async (req, res) => {
  const orderId = Number(req.params.id);

  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    return res.status(400).json({ error: 'Invalid order ID' });
  }

  try {
    const data = await changeOrderStatus({
      orderId,
      newStatus: 'cancelled',
      actorUserId: req.user.id,
      customerUserId: req.user.id,
      note: req.body?.note || 'Cancelled by customer',
    });

    return res.json({ message: 'Order cancelled successfully', data });
  } catch (error) {
    return res.status(error.status || 500).json({
      error: error.status ? error.message : 'Unable to cancel order',
    });
  }
});

module.exports = router;
