import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { emitOrderUpdate } from '../socket.js';

const ALLOWED_TRANSITIONS = {
  open: ['sentToKitchen', 'voided', 'paid'],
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

async function recalculateOrderTotals(orderId, clientSentAt) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, restaurant: true },
  });

  const subtotal = order.items.reduce((sum, item) => {
    return sum + Number(item.priceSnapshot) * item.quantity;
  }, 0);

  const taxAmount = subtotal * Number(order.restaurant.taxRate);

  const total = subtotal
    - Number(order.discountAmount)
    + taxAmount
    + Number(order.convenienceFee)
    + Number(order.tipAmount);

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: {
      subtotal,
      taxAmount,
      total,
    },
    include: { items: true },
  });

  emitOrderUpdate(updated.restaurantId, updated, clientSentAt);
  return updated;
}

const router = Router();

router.use(requireAuth);

router.post('/', async (req, res) => {
  const { orderType, tableNumber, partySize, customerName, customerPhone, pickupTime, specialRequest } = req.body;

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const todaysOrderCount = await prisma.order.count({
    where: {
      restaurantId: req.restaurantId,
      createdAt: { gte: startOfToday },
    },
  });

  const orderNumber = todaysOrderCount + 1;

  if (specialRequest && specialRequest.trim().split(/\s+/).length > 200) {
    return res.status(400).json({ error: 'specialRequest must be 200 words or fewer' });
  }

  if (orderType === 'dineIn' && !tableNumber) {
    return res.status(400).json({ error: 'tableNumber is required for dine-in orders' });
  }

  if (orderType === 'delivery' && !customerName) {
    return res.status(400).json({ error: 'customerName is required for delivery orders' });
  }

  const order = await prisma.order.create({
    data: {
      orderType,
      orderNumber,
      tableNumber: orderType === 'dineIn' ? tableNumber : null,
      partySize,
      customerName: orderType === 'pickup' || orderType === 'delivery' ? customerName : null,
      customerPhone: orderType === 'pickup' || orderType === 'delivery' ? customerPhone : null,
      pickupTime: orderType === 'pickup' ? pickupTime : null,
      specialRequest,
      restaurantId: req.restaurantId,
    },
    include: { items: true },
  });
    if (order.customerPhone) {
        await prisma.customer.upsert({
        where: { restaurantId_phone: { restaurantId: req.restaurantId, phone: order.customerPhone } },
        update: order.customerName ? { name: order.customerName } : {},
        create: { restaurantId: req.restaurantId, phone: order.customerPhone, name: order.customerName },
        });
    }
  res.status(201).json({ order });
});

router.post('/:orderId/items', async (req, res) => {
  const { orderId } = req.params;
  const { menuItemId, quantity, notes, selectedModifiers } = req.body;

  const menuItem = await prisma.menuItem.findUnique({
    where: { id: menuItemId },
  });

  await prisma.orderItem.create({
    data: {
      orderId,
      menuItemId,
      nameSnapshot: menuItem.name,
      nameLocalizedSnapshot: menuItem.nameLocalized,
      priceSnapshot: menuItem.price,
      quantity: quantity || 1,
      notes,
      selectedModifiers,
    },
  });

  const order = await recalculateOrderTotals(orderId);

  res.status(201).json({ order });
});

router.get('/', async (req, res) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const orders = await prisma.order.findMany({
    where: {
      restaurantId: req.restaurantId,
      createdAt: { gte: startOfToday },
    },
    include: { items: true },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ orders });
});

router.delete('/:orderId/items/:itemId', async (req, res) => {
  const { orderId, itemId } = req.params;

  const existingItem = await prisma.orderItem.findUnique({
    where: { id: itemId },
  });

  if (existingItem) {
    await prisma.orderItem.delete({
      where: { id: itemId },
    });
  }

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
    include: { items: true },
  });

  emitOrderUpdate(updated.restaurantId, updated);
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
    include: { items: true },
  });

  emitOrderUpdate(updated.restaurantId, updated);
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

  const baselineUpdatedAt = req.headers['x-baseline-updated-at'];
  if (baselineUpdatedAt && new Date(baselineUpdatedAt).getTime() !== order.updatedAt.getTime()) {
    return res.status(409).json({
      error: 'This order was modified elsewhere since you went offline',
      conflict: true,
      currentOrder: order,
    });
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

router.patch('/:orderId/tip', async (req, res) => {
  const { orderId } = req.params;
  const { tipAmount, clientSentAt } = req.body;

  if (tipAmount === undefined || Number(tipAmount) < 0) {
    return res.status(400).json({ error: 'A valid tipAmount is required' });
  }

  await prisma.order.update({
    where: { id: orderId },
    data: { tipAmount: Number(tipAmount) },
  });

  const updated = await recalculateOrderTotals(orderId, clientSentAt);

  res.json({ order: updated });
});


router.patch('/:orderId/internal-notes', async (req, res) => {
  const { orderId } = req.params;
  const { internalNotes } = req.body;

  const order = await prisma.order.update({
    where: { id: orderId },
    data: { internalNotes },
    include: { items: true },
  });

  res.json({ order });
});

router.get('/by-phone/:phone', async (req, res) => {
  const { phone } = req.params;

  const orders = await prisma.order.findMany({
    where: {
      restaurantId: req.restaurantId,
      customerPhone: phone,
    },
    include: { items: true },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ orders });
});

export default router;