import { Router } from 'express';
import { prisma } from '../db.js';
import { stripe } from '../stripe.js';
import rateLimit from 'express-rate-limit';

const router = Router();

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 10 : 1000,
  message: { error: 'Too many requests. Please try again later.' },
});
router.use(orderLimiter);

function isRestaurantOpen(openingHours) {
  if (!openingHours) return true;

  const now = new Date();
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const today = dayNames[now.getDay()];
  const todayHours = openingHours[today];

  if (!todayHours) return false;

  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const [openHour, openMin] = todayHours.open.split(':').map(Number);
  const [closeHour, closeMin] = todayHours.close.split(':').map(Number);
  const openMinutes = openHour * 60 + openMin;
  const closeMinutes = closeHour * 60 + closeMin;

  return currentMinutes >= openMinutes && currentMinutes <= closeMinutes;
}

router.get('/:slug/menu', async (req, res) => {
  const { slug } = req.params;

  const restaurant = await prisma.restaurant.findUnique({
    where: { slug },
  });

  if (!restaurant) {
    return res.status(404).json({ error: 'Restaurant not found' });
  }

  const menuItems = await prisma.menuItem.findMany({
    where: {
      restaurantId: restaurant.id,
      isAvailable: true,
    },
  });

  res.json({
    restaurant: { name: restaurant.name },
    menuItems,
  });
});

router.post('/:slug/orders', async (req, res) => {
  const { slug } = req.params;
  const { customerName, customerPhone, items } = req.body;

  const restaurant = await prisma.restaurant.findUnique({ where: { slug } });

  if (!restaurant) {
    return res.status(404).json({ error: 'Restaurant not found' });
  }

  if (!items || items.length === 0) {
    return res.status(400).json({ error: 'Order must contain at least one item' });
  }

  if (!isRestaurantOpen(restaurant.openingHours)) {
    return res.status(400).json({ error: 'The restaurant is currently closed. Please order during business hours.' });
  }

  const menuItemIds = items.map((i) => i.menuItemId);
  const menuItems = await prisma.menuItem.findMany({
    where: { id: { in: menuItemIds }, restaurantId: restaurant.id },
  });

  const subtotal = items.reduce((sum, orderedItem) => {
    const menuItem = menuItems.find((m) => m.id === orderedItem.menuItemId);
    return sum + Number(menuItem.price) * orderedItem.quantity;
  }, 0);

  const convenienceFee = 1.0;
  const taxAmount = subtotal * Number(restaurant.taxRate);
  const total = subtotal + taxAmount + convenienceFee;

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todaysOrderCount = await prisma.order.count({
    where: { restaurantId: restaurant.id, createdAt: { gte: startOfToday } },
  });

  const order = await prisma.order.create({
    data: {
      orderNumber: todaysOrderCount + 1,
      orderType: 'pickup',
      origin: 'online',
      customerName,
      customerPhone,
      subtotal,
      taxAmount,
      convenienceFee,
      total,
      restaurantId: restaurant.id,
      items: {
        create: items.map((orderedItem) => {
          const menuItem = menuItems.find((m) => m.id === orderedItem.menuItemId);
          return {
            menuItemId: menuItem.id,
            nameSnapshot: menuItem.name,
            nameLocalizedSnapshot: menuItem.nameLocalized,
            priceSnapshot: menuItem.price,
            quantity: orderedItem.quantity,
          };
        }),
      },
    },
  });

const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

    const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: [
        {
            price_data: {
            currency: 'usd',
            product_data: { name: `Order #${order.orderNumber} at ${restaurant.name}` },
            unit_amount: Math.round(total * 100),
            },
            quantity: 1,
        },
        ],
        mode: 'payment',
        success_url: `${frontendUrl}/order/${slug}/confirmation/${order.id}`,
        cancel_url: `${frontendUrl}/order/${slug}`,
        metadata: { orderId: order.id },
    });           

  res.json({ checkoutUrl: session.url });
});

router.get('/:slug/orders/:orderId/status', async (req, res) => {
  const { orderId } = req.params;

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { status: true, orderNumber: true },
  });

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  res.json({ status: order.status, orderNumber: order.orderNumber });
});

export async function cleanupAbandonedOrders() {
  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);

  const result = await prisma.order.updateMany({
    where: {
      origin: 'online',
      status: 'open',
      createdAt: { lt: thirtyMinutesAgo },
    },
    data: { status: 'voided' },
  });

  if (result.count > 0) {
    console.log(`Cleaned up ${result.count} abandoned online order(s)`);
  }

  return result.count;
}

export default router;