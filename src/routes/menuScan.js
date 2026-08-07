import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';
import { scanMenuImage } from '../services/ocr.js';

const upload = multer({ storage: multer.memoryStorage() });

const router = Router();

router.use(requireAuth);

router.post('/', upload.single('menuPhoto'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No image uploaded' });
  }

  const { items, rawText } = await scanMenuImage(req.file.buffer);

  res.json({ items, rawText });
});

export default router;