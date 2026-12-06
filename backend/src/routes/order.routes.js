import { Router } from 'express';
import {
  createOrder,
  listOrders,
  getOrder,
  cancelOrder,
  getOrderTracking
} from '../controllers/order.controller.js';
import { authenticateCustomer } from '../middleware/auth.middleware.js';

const router = Router();

// Customer order creation requires an authenticated session
router.post('/', authenticateCustomer, createOrder);

// Account-specific order management requires authenticated driver session
router.get('/', authenticateCustomer, listOrders);
router.get('/:id', authenticateCustomer, getOrder);
router.get('/:id/tracking', authenticateCustomer, getOrderTracking);
router.post('/:id/cancel', authenticateCustomer, cancelOrder);

export default router;
