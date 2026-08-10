import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.get('/', async (req, res) => {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: req.restaurantId },
  });

  const { passwordHash, ...safeRestaurant } = restaurant;
  res.json({ restaurant: safeRestaurant });
});

router.patch('/', async (req, res) => {
  const { name, address, taxRate, openingHours } = req.body;

  const restaurant = await prisma.restaurant.update({
    where: { id: req.restaurantId },
    data: { name, address, taxRate, openingHours },
  });

  const { passwordHash, ...safeRestaurant } = restaurant;
  res.json({ restaurant: safeRestaurant });
});

export default router;