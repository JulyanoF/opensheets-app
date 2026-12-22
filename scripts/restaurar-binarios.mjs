import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'scripts/binarios-manifest.json'), 'utf8'));
for (const { path, sha256 } of manifest) {
  const target = join(root, path);
  if (existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') === sha256) continue;
  const data = Buffer.from(readFileSync(target + '.b64', 'utf8'), 'base64');
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`sha256 divergente: ${path}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}
console.log(`binarios restaurados: ${manifest.length}`);
