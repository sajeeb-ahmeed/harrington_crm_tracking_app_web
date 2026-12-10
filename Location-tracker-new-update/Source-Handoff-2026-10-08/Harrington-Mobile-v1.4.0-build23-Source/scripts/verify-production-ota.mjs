import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.argv[2];
if (!folder) throw new Error('Usage: node scripts/verify-production-ota.mjs <export-directory>');
const android = join(folder, '_expo/static/js/android');
const bundles = readdirSync(android).filter(name => name.endsWith('.hbc'));
if (!bundles.length) throw new Error('No Android Hermes bundle found.');
for (const name of bundles) {
  const bytes = readFileSync(join(android, name));
  if (!bytes.includes(Buffer.from('https://marketing.harrington.international'))) {
    throw new Error(`${name}: production API origin missing; do not publish.`);
  }
  for (const forbidden of ['http://10.0.2.2:3000', 'http://localhost:3000', 'http://127.0.0.1:3000', 'https://crm.harrington.com.co']) {
    if (bytes.includes(Buffer.from(forbidden))) throw new Error(`${name}: non-production API origin present; do not publish.`);
  }
}
console.log(`Production OTA origin verified in ${bundles.length} Android bundle(s).`);
