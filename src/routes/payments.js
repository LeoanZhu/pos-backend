import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { stripe } from '../stripe.js';
import { randomUUID } from 'crypto';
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

const router = Router();

router.use(requireAuth);

router.post('/:orderId/cash', async (req, res) => {
  const { orderId } = req.params;
  const { amountReceived } = req.body;

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  if (!canTransition(order.status, 'paid')) {
    return res.status(400).json({ error: `Cannot pay an order with status "${order.status}"` });
  }

  const total = Number(order.total);

  if (Number(amountReceived) < total) {
    return res.status(400).json({ error: 'Amount received is less than the total due' });
  }

  const changeGiven = Number(amountReceived) - total;

  const payment = await prisma.payment.create({
    data: {
      orderId,
      method: 'cash',
      amount: total,
      amountReceived,
      changeGiven,
    },
  });

  const updatedOrder = await prisma.order.update({
    where: { id: orderId },
    data: { status: 'paid', paymentMethod: 'cash', paidAt: new Date() },
    include: { items: true },
  });

  emitOrderUpdate(updatedOrder.restaurantId, updatedOrder);
  res.status(201).json({ payment, order: updatedOrder });
});

router.post('/:orderId/card', async (req, res) => {
  const { orderId } = req.params;
  const { paymentMethodId, idempotencyKey } = req.body;

  if (!idempotencyKey) {
    return res.status(400).json({ error: 'idempotencyKey is required' });
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  const existingPayment = await prisma.payment.findUnique({ where: { idempotencyKey } });

  if (existingPayment && existingPayment.stripeStatus === 'succeeded') {
    const fullOrder = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    return res.status(200).json({ payment: existingPayment, order: fullOrder, retried: true });
  }

  if (!existingPayment && !canTransition(order.status, 'paid')) {
    return res.status(400).json({ error: `Cannot pay an order with status "${order.status}"` });
  }

  const total = Number(order.total);

  const payment = existingPayment
    ? existingPayment
    : await prisma.payment.create({
        data: {
          orderId,
          method: 'card',
          amount: total,
          idempotencyKey,
          paymentMethodId,
          stripeStatus: 'pending',
        },
      });

  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: Math.round(total * 100),
        currency: 'usd',
        payment_method: paymentMethodId,
        confirm: true,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
      },
      { idempotencyKey }
    );

    const updatedPayment = await prisma.payment.update({
      where: { id: payment.id },
      data: { stripeChargeId: intent.id, stripeStatus: intent.status },
    });

    const updatedOrder = await prisma.order.update({
      where: { id: orderId },
      data: { status: 'paid', paymentMethod: 'card', paidAt: new Date() },
      include: { items: true },
    });

    emitOrderUpdate(updatedOrder.restaurantId, updatedOrder);
    res.status(201).json({ payment: updatedPayment, order: updatedOrder });
  } catch (err) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { stripeStatus: 'failed' },
    });

    res.status(402).json({ error: 'Card payment failed', details: err.message, idempotencyKey });
  }
});

router.get('/:orderId/verify', async (req, res) => {
  const { orderId } = req.params;
  const { idempotencyKey } = req.body;

  if (!idempotencyKey) {
    return res.status(400).json({ error: 'idempotencyKey is required' });
  }

  const payment = await prisma.payment.findUnique({ where: { idempotencyKey } });

  if (!payment) {
    return res.status(404).json({ error: 'No payment attempt found for this idempotencyKey' });
  }

  if (payment.stripeStatus === 'succeeded') {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    return res.json({ payment, order, verified: true });
  }

  const intent = await stripe.paymentIntents.create(
    {
      amount: Math.round(Number(payment.amount) * 100),
      currency: 'usd',
      payment_method: payment.paymentMethodId,
      confirm: true,
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    },
    { idempotencyKey }
  );

  const updatedPayment = await prisma.payment.update({
    where: { id: payment.id },
    data: { stripeChargeId: intent.id, stripeStatus: intent.status },
  });

  let order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
  if (intent.status === 'succeeded') {
    order = await prisma.order.update({
      where: { id: orderId },
      data: { status: 'paid', paymentMethod: 'card', paidAt: new Date() },
      include: { items: true },
    });
  }

  res.json({ payment: updatedPayment, order, verified: true });
});

router.post('/:orderId/refund', async (req, res) => {
  const { orderId } = req.params;
  const { refundIdempotencyKey } = req.body;

  if (!refundIdempotencyKey) {
    return res.status(400).json({ error: 'refundIdempotencyKey is required' });
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  const existingRefund = await prisma.payment.findUnique({ where: { refundIdempotencyKey } });

  if (existingRefund && existingRefund.refundedAt) {
    return res.status(200).json({ payment: existingRefund, order, retried: true });
  }

  if (!canTransition(order.status, 'refunded')) {
    return res.status(400).json({ error: `Cannot refund an order with status "${order.status}"` });
  }

  const payment = await prisma.payment.findFirst({
    where: {
      orderId,
      OR: [
        { method: 'cash' },
        { method: 'card', stripeStatus: 'succeeded' },
      ],
    },
  });

  if (!payment) {
    return res.status(404).json({ error: 'No successful payment found for this order' });
  }

  let updatedPayment;

  if (payment.method === 'cash') {
    updatedPayment = await prisma.payment.update({
      where: { id: payment.id },
      data: { refundIdempotencyKey, refundedAt: new Date() },
    });
  } else {
    const refund = await stripe.refunds.create(
      { payment_intent: payment.stripeChargeId },
      { idempotencyKey: refundIdempotencyKey }
    );

    updatedPayment = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        refundIdempotencyKey,
        refundStripeId: refund.id,
        refundedAt: new Date(),
      },
    });
  }

  const updatedOrder = await prisma.order.update({
    where: { id: orderId },
    data: { status: 'refunded' },
    include: { items: true },
  });

  emitOrderUpdate(updatedOrder.restaurantId, updatedOrder);
  res.json({ payment: updatedPayment, order: updatedOrder });
});

export default router;