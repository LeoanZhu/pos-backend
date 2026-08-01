import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const ALLOWED_TRANSITIONS = {
  open: ['sentToKitchen', 'voided'],
  sentToKitchen: ['paid', 'voided'],
  paid: ['closed', 'refunded'],
  closed: [],
  voided: [],
  refunded: [],
  paymentFailed: ['voided'],
  localPending: ['open', 'sentToKitchen', 'paid', 'paymentFailed'],
};

function canTransition(from, to) {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

async function recalculateOrderTotals(orderId) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, restaurant: true },
  });

  const subtotal = order.items.reduce((sum, item) => {
    return sum + Number(item.priceSnapshot) * item.quantity;
  }, 0);

  const taxAmount = subtotal * Number(order.restaurant.taxRate);

  const total = subtotal - Number(order.discountAmount) + taxAmount;

  return prisma.order.update({
    where: { id: orderId },
    data: {
      subtotal,
      taxAmount,
      total,
    },
  });
}

const router = Router();

router.use(requireAuth);

router.post('/', async (req, res) => {
  const { tableNumber, partySize } = req.body;

  const order = await prisma.order.create({
    data: {
      tableNumber,
      partySize,
      restaurantId: req.restaurantId,
    },
  });

  res.status(201).json({ order });
});

router.post('/:orderId/items', async (req, res) => {
  const { orderId } = req.params;
  const { menuItemId, quantity } = req.body;

  const menuItem = await prisma.menuItem.findUnique({
    where: { id: menuItemId },
  });

  await prisma.orderItem.create({
    data: {
      orderId,
      menuItemId,
      nameSnapshot: menuItem.name,
      priceSnapshot: menuItem.price,
      quantity: quantity || 1,
    },
  });

  const order = await recalculateOrderTotals(orderId);

  res.status(201).json({ order });
});

router.get('/', async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { restaurantId: req.restaurantId },
    include: { items: true },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ orders });
});

router.delete('/:orderId/items/:itemId', async (req, res) => {
  const { orderId, itemId } = req.params;

  await prisma.orderItem.delete({
    where: { id: itemId },
  });

  const order = await recalculateOrderTotals(orderId);

  res.json({ order });
});

router.patch('/:orderId/cancel', async (req, res) => {
  const { orderId } = req.params;

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  if (!canTransition(order.status, 'voided')) {
    return res.status(400).json({ error: `Cannot cancel an order with status "${order.status}"` });
  }

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: { status: 'voided' },
  });

  res.json({ order: updated });
});

router.patch('/:orderId/status', async (req, res) => {
  const { orderId } = req.params;
  const { status } = req.body;

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  if (!canTransition(order.status, status)) {
    return res.status(400).json({ error: `Cannot transition from "${order.status}" to "${status}"` });
  }

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: { status },
  });

  res.json({ order: updated });
});

router.patch('/:orderId/discount', async (req, res) => {
  const { orderId } = req.params;
  const { discountType, discountValue } = req.body;

  if (!['amount', 'percent'].includes(discountType)) {
    return res.status(400).json({ error: 'discountType must be "amount" or "percent"' });
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  const subtotal = Number(order.subtotal);

  const discountAmount = discountType === 'percent'
    ? subtotal * (Number(discountValue) / 100)
    : Number(discountValue);

  await prisma.order.update({
    where: { id: orderId },
    data: { discountType, discountValue, discountAmount },
  });

  const updated = await recalculateOrderTotals(orderId);

  res.json({ order: updated });
});

export default router;