// Copies the shared catalog and the municipality boundary into the API package,
// because only the api/ folder is deployed to Azure.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, '..', 'src', 'data');
mkdirSync(out, { recursive: true });
copyFileSync(join(root, 'shared', 'catalog.json'), join(out, 'catalog.json'));
copyFileSync(join(root, 'web', 'public', 'data', 'obshtina.geojson'), join(out, 'obshtina.geojson'));
console.log('shared data copied to', out);
