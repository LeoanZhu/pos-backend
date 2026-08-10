import vision from '@google-cloud/vision';

function getVisionCredentials() {
  if (process.env.GOOGLE_CREDENTIALS_BASE64) {
    const decoded = Buffer.from(process.env.GOOGLE_CREDENTIALS_BASE64, 'base64').toString('utf-8');
    return JSON.parse(decoded);
  }
  return null;
}

const credentials = getVisionCredentials();

const client = credentials
  ? new vision.ImageAnnotatorClient({ credentials })
  : new vision.ImageAnnotatorClient();

const PRICE_REGEX = /\$?\d{1,3}\.\d{2}/;

function looksLikeName(text) {
  return /[a-zA-Z]/.test(text);
}

function isJunkName(name) {
  if (!name) return false;
  const trimmed = name.trim();
  if (/^[A-Za-z]?\s*\d+[a-z]?\.?$/.test(trimmed)) return true;
  if (trimmed.length <= 2) return true;
  return false;
}

function isJunk(item) {
  return item.price === null && isJunkName(item.name);
}

function parseMenuText(fullText) {
  const lines = fullText.split('\n').map(l => l.trim()).filter(Boolean);
  const items = [];
  let pendingName = null;

  for (const line of lines) {
    const priceMatch = line.match(PRICE_REGEX);
    const textWithoutPrice = line.replace(PRICE_REGEX, '').trim();

    if (priceMatch && textWithoutPrice.length > 2 && looksLikeName(textWithoutPrice)) {
      items.push({ name: textWithoutPrice, price: priceMatch[0].replace('$', ''), confidence: 'high' });
      pendingName = null;
    } else if (priceMatch) {
      if (pendingName) {
        items.push({ name: pendingName, price: priceMatch[0].replace('$', ''), confidence: 'medium' });
        pendingName = null;
      } else {
        items.push({ name: null, price: priceMatch[0].replace('$', ''), confidence: 'low' });
      }
    } else if (line.length > 2) {
      if (pendingName) {
        items.push({ name: pendingName, price: null, confidence: 'low' });
      }
      pendingName = line;
    }
  }

  if (pendingName) {
    items.push({ name: pendingName, price: null, confidence: 'low' });
  }

  return items;
}

export async function scanMenuImage(imageBuffer) {
  const [result] = await client.textDetection({ image: { content: imageBuffer } });
  const fullText = result.textAnnotations[0]?.description || '';
  const items = parseMenuText(fullText).filter(item => !isJunk(item));
  return { items, rawText: fullText };
}
