import vision from '@google-cloud/vision';
import dotenv from 'dotenv';

dotenv.config();

const client = new vision.ImageAnnotatorClient();

async function run() {
  const [result] = await client.textDetection('test-images/IMG_0205.jpg');
  const fullText = result.textAnnotations[0]?.description || 'No text detected';
  console.log(fullText);
}

run();