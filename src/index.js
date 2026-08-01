import express from 'express';
import dotenv from 'dotenv';
import authRoutes from './routes/auth.js';
import { requireAuth } from './middleware/auth.js';
import menuItemsRoutes from './routes/menuItems.js';
import ordersRoutes from './routes/orders.js';

dotenv.config();

const app = express();
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.use('/api/auth', authRoutes);
app.use('/api/menu-items', menuItemsRoutes);
app.use('/api/orders', ordersRoutes);

app.get('/api/whoami', requireAuth, (req, res) => {
  res.json({ restaurantId: req.restaurantId });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

