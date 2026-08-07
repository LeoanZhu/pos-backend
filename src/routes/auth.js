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

function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-');
}

async function generateUniqueSlug(name) {
  const baseSlug = slugify(name);
  let slug = baseSlug;
  let suffix = 1;

  while (await prisma.restaurant.findUnique({ where: { slug } })) {
    slug = `${baseSlug}-${suffix}`;
    suffix++;
  }

  return slug;
}

const router = Router();

router.post('/signup', async (req, res) => {
  const { name, ownerEmail, password } = req.body;

  try {
    const passwordHash = await bcrypt.hash(password, 10);
    const slug = await generateUniqueSlug(name);
    const restaurant = await prisma.restaurant.create({
      data: {
        name,
        ownerEmail,
        passwordHash,
        slug,
      },
    });

    const token = createToken(restaurant.id);
    res.status(201).json({ token, restaurant });
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong creating your account' });
  }
});

router.post('/signin', async (req, res) => {
  const { ownerEmail, password } = req.body;

  if (!ownerEmail || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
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
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong signing in' });
  }
});

export default router;