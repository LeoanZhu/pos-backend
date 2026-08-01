import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.post('/', async (req, res) => {
  const { name, price, category } = req.body;

  const menuItem = await prisma.menuItem.create({
    data: {
      name,
      price,
      category,
      restaurantId: req.restaurantId,
    },
  });

  res.status(201).json({ menuItem });
});

router.get('/', async (req, res) => {
  const menuItems = await prisma.menuItem.findMany({
    where: { restaurantId: req.restaurantId },
  });

  res.json({ menuItems });
});

export default router;