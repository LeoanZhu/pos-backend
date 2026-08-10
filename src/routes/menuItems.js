import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.post('/', async (req, res) => {
  const { name, nameLocalized, price, category, modifierGroups } = req.body;

  const menuItem = await prisma.menuItem.create({
    data: {
      name,
      nameLocalized,
      price,
      category,
      modifierGroups,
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

router.patch('/:id', async (req, res) => {
  const { id } = req.params;
  const { name, nameLocalized, price, category, isAvailable, modifierGroups } = req.body;

  const menuItem = await prisma.menuItem.update({
    where: { id },
    data: { name, nameLocalized, price, category, isAvailable, modifierGroups },
  });

  res.json({ menuItem });
});

router.post('/bulk', async (req, res) => {
  const { items } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }

  const valid = [];
  const skipped = [];

  for (const item of items) {
    if (!item.name || item.price === undefined || item.price === null) {
      skipped.push({ item, reason: 'missing name or price' });
    } else {
      valid.push(item);
    }
  }

  if (valid.length === 0) {
    return res.status(400).json({ error: 'No valid items to create', skipped });
  }

  const created = await prisma.$transaction(
    valid.map((item) =>
      prisma.menuItem.create({
        data: {
          name: item.name,
          nameLocalized: item.nameLocalized || null,
          price: item.price,
          category: item.category || null,
          modifierGroups: item.modifierGroups || null,
          restaurantId: req.restaurantId,
        },
      })
    )
  );

  res.status(201).json({ created, skippedCount: skipped.length, skipped });
});

router.delete('/:id', async (req, res) => {
  const { id } = req.params;

  const menuItem = await prisma.menuItem.findUnique({
    where: { id },
  });

  if (!menuItem || menuItem.restaurantId !== req.restaurantId) {
    return res.status(404).json({ error: 'Menu item not found' });
  }

  await prisma.menuItem.delete({ where: { id } });

  res.json({ success: true });
});

export default router;