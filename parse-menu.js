import vision from '@google-cloud/vision';
import dotenv from 'dotenv';

dotenv.config();

const client = new vision.ImageAnnotatorClient();

const PRICE_REGEX = /\$?\d{1,3}\.\d{2}/;

function looksLikeName(text) {
  return /[a-zA-Z]/.test(text);
}

function parseMenuText(fullText) {
  const lines = fullText.split('\n').map(l => l.trim()).filter(Boolean);
  const items = [];
  let pendingName = null;

  for (const line of lines) {
    const priceMatch = line.match(PRICE_REGEX);
    const textWithoutPrice = line.replace(PRICE_REGEX, '').trim();

    if (priceMatch && textWithoutPrice.length > 2 && looksLikeName(textWithoutPrice)) {
      // Name and price on the same line — the confident case
      items.push({ name: textWithoutPrice, price: priceMatch[0].replace('$', ''), confidence: 'high' });
      pendingName = null;
    } else if (priceMatch) {
      // Line is basically just a number — try to attach it to the name we were holding onto
      if (pendingName) {
        items.push({ name: pendingName, price: priceMatch[0].replace('$', ''), confidence: 'medium' });
        pendingName = null;
      } else {
        items.push({ name: null, price: priceMatch[0].replace('$', ''), confidence: 'low' });
      }
    } else if (line.length > 2) {
      // Looks like a name, no price yet — hold it and keep reading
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

function isJunkName(name) {
  if (!name) return false;
  const trimmed = name.trim();
  // Bare item number/code — an optional single letter, digits, optional letter suffix, optional period
  // Matches: "92.", "S 1.", "C 3.", "97a.", "60."
  if (/^[A-Za-z]?\s*\d+[a-z]?\.?$/.test(trimmed)) return true;
  // Too short to possibly be a real dish name
  if (trimmed.length <= 2) return true;
  return false;
}

function isJunk(item) {
  // Only drop when there's no price either — a bare number *with* a price
  // is still potentially salvageable, so leave those for the human reviewer
  return item.price === null && isJunkName(item.name);
}

async function run() {
  const [result] = await client.textDetection('test-images/IMG_0206.jpg');
  const fullText = result.textAnnotations[0]?.description || '';
  const items = parseMenuText(fullText).filter(item => !isJunk(item));
  console.log(JSON.stringify(items, null, 2));
  console.log(`\nTotal candidates: ${items.length}`);
}

run();