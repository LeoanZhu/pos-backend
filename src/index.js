import express from 'express';
import dotenv from 'dotenv';
import authRoutes from './routes/auth.js';
import { requireAuth } from './middleware/auth.js';
import menuItemsRoutes from './routes/menuItems.js';
import ordersRoutes from './routes/orders.js';
import menuScanRoutes from './routes/menuScan.js';
import paymentsRoutes from './routes/payments.js';
import cors from 'cors';
import restaurantRoutes from './routes/restaurant.js';
import reportsRoutes from './routes/reports.js';
import publicOrderRoutes from './routes/publicOrder.js';
import { handleStripeWebhook } from './routes/webhook.js';
import { createServer } from 'http';
import { initSocket } from './socket.js';
import { cleanupAbandonedOrders } from './routes/publicOrder.js';
import customersRouter from './routes/customers.js';

dotenv.config();
console.log('Webhook secret loaded?', process.env.STRIPE_WEBHOOK_SECRET ? 'YES' : 'NO - undefined');

const app = express();
app.use(cors());

app.post('/webhook/stripe', express.raw({ type: 'application/json' }), handleStripeWebhook);
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.use('/api/auth', authRoutes);
app.use('/api/menu-items', menuItemsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/menu-scan', menuScanRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/restaurant', restaurantRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/order', publicOrderRoutes);
app.use('/api/customers', customersRouter);

app.get('/api/whoami', requireAuth, (req, res) => {
  res.json({ restaurantId: req.restaurantId });
});

const httpServer = createServer(app);
initSocket(httpServer);

const PORT = process.env.PORT || 4000;
setInterval(cleanupAbandonedOrders, 5 * 60 * 1000);
httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});