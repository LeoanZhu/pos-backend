import { Router } from 'express';
import bcrypt from 'bcrypt';
import { prisma } from '../db.js';
import jwt from 'jsonwebtoken';

function createToken(restaurantId) {
  return jwt.sign(
    { restaurantId },
    process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );
}

const router = Router();

router.post('/signup', async (req, res) => {
  const { name, ownerEmail, password } = req.body;

  const passwordHash = await bcrypt.hash(password, 10);

  const restaurant = await prisma.restaurant.create({
    data: {
      name,
      ownerEmail,
      passwordHash,
    },
  });

  const token = createToken(restaurant.id)

  res.status(201).json({ token, restaurant });
});

router.post('/signin', async (req, res) => {
  const { ownerEmail, password } = req.body;

  const restaurant = await prisma.restaurant.findUnique({
    where: { ownerEmail },
  });

  if (!restaurant) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const passwordMatches = await bcrypt.compare(password, restaurant.passwordHash);

  if (!passwordMatches) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = createToken(restaurant.id);

  res.json({ token, restaurant });
});

export default router;