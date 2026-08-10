import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/by-phone/:phone', async (req, res) => {
  const { phone } = req.params;

  const customer = await prisma.customer.findUnique({
    where: { restaurantId_phone: { restaurantId: req.restaurantId, phone } },
  });

  const orders = await prisma.order.findMany({
    where: { restaurantId: req.restaurantId, customerPhone: phone },
    include: { items: true, payments: true },
    orderBy: { createdAt: 'desc' },
  });

  const totalSpent = orders
    .filter((o) => ['paid', 'closed'].includes(o.status))
    .reduce((sum, o) => sum + Number(o.total), 0);

  res.json({
    customer: customer || { phone, name: orders[0]?.customerName || null, notes: '' },
    orders,
    totalSpent,
  });
});

router.patch('/by-phone/:phone/notes', async (req, res) => {
  const { phone } = req.params;
  const { notes, name } = req.body;

  const customer = await prisma.customer.upsert({
    where: { restaurantId_phone: { restaurantId: req.restaurantId, phone } },
    update: { notes, ...(name ? { name } : {}) },
    create: { restaurantId: req.restaurantId, phone, name, notes },
  });

  res.json({ customer });
});

export default router;