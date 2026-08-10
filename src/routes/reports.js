import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

async function getRevenueByPaymentMethod(whereClause) {
  const orders = await prisma.order.findMany({
    where: whereClause,
    select: { paymentMethod: true, total: true },
  });

  const byMethod = {};
  for (const order of orders) {
    const method = order.paymentMethod || 'unknown';
    byMethod[method] = (byMethod[method] || 0) + Number(order.total);
  }

  return byMethod;
}

async function getRevenueByDay(whereClause) {
  const orders = await prisma.order.findMany({
    where: whereClause,
    select: { paidAt: true, total: true },
  });

  const byDay = {};
  for (const order of orders) {
    const day = order.paidAt.toISOString().split('T')[0];
    byDay[day] = (byDay[day] || 0) + Number(order.total);
  }

  return Object.entries(byDay)
    .map(([date, revenue]) => ({ date, revenue }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function getTopItems(restaurantId, start, end) {
  const orderItems = await prisma.orderItem.findMany({
    where: {
      order: {
        restaurantId,
        status: { in: ['paid', 'closed'] },
        paidAt: { gte: start, lte: end },
      },
    },
    select: { nameSnapshot: true, priceSnapshot: true, quantity: true },
  });

  const byItem = {};
  for (const item of orderItems) {
    if (!byItem[item.nameSnapshot]) {
      byItem[item.nameSnapshot] = { name: item.nameSnapshot, quantity: 0, revenue: 0 };
    }
    byItem[item.nameSnapshot].quantity += item.quantity;
    byItem[item.nameSnapshot].revenue += Number(item.priceSnapshot) * item.quantity;
  }

  return Object.values(byItem)
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);
}

router.get('/', async (req, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'startDate and endDate are required' });
  }

  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T23:59:59.999`);

  const whereClause = {
    restaurantId: req.restaurantId,
    status: { in: ['paid', 'closed'] },
    paidAt: { gte: start, lte: end },
  };

  const orders = await prisma.order.findMany({ where: whereClause });

  const totalSales = orders.reduce((sum, o) => sum + Number(o.total), 0);
  const orderCount = orders.length;
  const avgOrderValue = orderCount > 0 ? totalSales / orderCount : 0;

  const revenueByDay = await getRevenueByDay(whereClause);
  const topItems = await getTopItems(req.restaurantId, start, end);
  const revenueByPaymentMethod = await getRevenueByPaymentMethod(whereClause);

  res.json({
    totalSales,
    orderCount,
    avgOrderValue,
    revenueByDay,
    topItems,
    revenueByPaymentMethod,
  });
});

router.get('/export', async (req, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'startDate and endDate are required' });
  }

  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T23:59:59.999`);

  const orders = await prisma.order.findMany({
    where: {
      restaurantId: req.restaurantId,
      status: { in: ['paid', 'closed'] },
      paidAt: { gte: start, lte: end },
    },
    orderBy: { paidAt: 'asc' },
  });

  const header = 'Order Number,Date,Payment Method,Subtotal,Tax,Discount,Tip,Total\n';
  const rows = orders.map((o) => {
    const date = o.paidAt.toISOString().split('T')[0];
    return [
      o.orderNumber,
      date,
      o.paymentMethod,
      Number(o.subtotal).toFixed(2),
      Number(o.taxAmount).toFixed(2),
      Number(o.discountAmount).toFixed(2),
      Number(o.tipAmount).toFixed(2),
      Number(o.total).toFixed(2),
    ].join(',');
  });

  const csv = header + rows.join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="sales-${startDate}-to-${endDate}.csv"`);
  res.send(csv);
});

router.post('/close-day', async (req, res) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);

  const todaysPaidOrders = await prisma.order.findMany({
    where: {
      restaurantId: req.restaurantId,
      status: 'paid',
      paidAt: { gte: startOfToday, lte: endOfToday },
    },
  });

  let closing = null;

  if (todaysPaidOrders.length > 0) {
    let cashTotal = 0, cardTotal = 0, onlineTotal = 0, tipTotal = 0, taxTotal = 0;

    for (const order of todaysPaidOrders) {
      const total = Number(order.total);
      if (order.origin === 'online') {
        onlineTotal += total;
      } else if (order.paymentMethod === 'cash') {
        cashTotal += total;
      } else if (order.paymentMethod === 'card') {
        cardTotal += total;
      }
      tipTotal += Number(order.tipAmount);
      taxTotal += Number(order.taxAmount);
    }

    closing = await prisma.dailyClosing.create({
      data: {
        date: startOfToday,
        cashTotal,
        cardTotal,
        onlineTotal,
        tipTotal,
        taxTotal,
        orderCount: todaysPaidOrders.length,
        restaurantId: req.restaurantId,
      },
    });

    const paidOrderIds = todaysPaidOrders.map((o) => o.id);
    await prisma.order.updateMany({
      where: { id: { in: paidOrderIds } },
      data: { status: 'closed' },
    });
  }

  const todaysVoidedOrders = await prisma.order.findMany({
    where: {
      restaurantId: req.restaurantId,
      status: 'voided',
      createdAt: { gte: startOfToday, lte: endOfToday },
    },
  });

  for (const order of todaysVoidedOrders) {
    await prisma.voidedOrderRecord.create({
      data: {
        orderNumber: order.orderNumber,
        subtotal: order.subtotal,
        restaurantId: req.restaurantId,
      },
    });
  }

  const voidedOrderIds = todaysVoidedOrders.map((o) => o.id);
  if (voidedOrderIds.length > 0) {
    await prisma.order.deleteMany({ where: { id: { in: voidedOrderIds } } });
  }

  const deletedOpen = await prisma.order.deleteMany({
    where: {
      restaurantId: req.restaurantId,
      status: { in: ['open', 'sentToKitchen', 'localPending', 'paymentFailed'] },
      createdAt: { lte: endOfToday },
    },
  });

  res.json({
    closing,
    voidedArchived: todaysVoidedOrders.length,
    openOrdersDeleted: deletedOpen.count,
  });
});

router.get('/voided-history', async (req, res) => {
  const records = await prisma.voidedOrderRecord.findMany({
    where: { restaurantId: req.restaurantId },
    orderBy: { voidedAt: 'desc' },
  });

  res.json({ records });
});

router.get('/orders', async (req, res) => {
  const { date, status } = req.query;

  if (!date || !['paid', 'voided'].includes(status)) {
    return res.status(400).json({ error: 'date and status ("paid" or "voided") are required' });
  }

  const start = new Date(`${date}T00:00:00`);
  const end = new Date(`${date}T23:59:59.999`);

  let orders;

  if (status === 'paid') {
    orders = await prisma.order.findMany({
      where: {
        restaurantId: req.restaurantId,
        status: { in: ['paid', 'closed'] },
        paidAt: { gte: start, lte: end },
      },
      include: { items: true, payments: true },
      orderBy: { paidAt: 'desc' },
    });
  } else {
    orders = await prisma.order.findMany({
      where: {
        restaurantId: req.restaurantId,
        status: 'voided',
        updatedAt: { gte: start, lte: end },
      },
      include: { items: true, payments: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  res.json({ orders });
});

export default router;