import { prisma } from '../db.js';
import { stripe } from '../stripe.js';

export async function handleStripeWebhook(req, res) {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const orderId = session.metadata.orderId;

    await prisma.order.update({
      where: { id: orderId },
      data: { status: 'paid', paymentMethod: 'card', paidAt: new Date() },
    });

    console.log(`Order ${orderId} marked as paid via webhook`);
  }

  res.json({ received: true });
}