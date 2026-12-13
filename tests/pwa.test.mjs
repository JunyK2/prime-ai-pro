import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('manifest usa os ícones oficiais nas resoluções corretas', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Prime AI Pro');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#000000');
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    const bytes = await readFile(path.join(root, icon.src.replace(/^\.\//, '')));
    assert.equal(bytes.readUInt32BE(16), Number(icon.sizes.split('x')[0]));
    assert.equal(bytes.readUInt32BE(20), Number(icon.sizes.split('x')[1]));
  }
});

test('Service Worker precache lista somente arquivos existentes', async () => {
  const sw = await readFile(path.join(root, 'sw.js'), 'utf8');
  const source = sw.match(/const CORE_ASSETS = \[([\s\S]*?)\];/)?.[1];
  assert.ok(source, 'CORE_ASSETS precisa existir');
  const assets = [...source.matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.ok(assets.length >= 15);
  for (const asset of assets) await stat(path.join(root, asset.replace(/^\.\//, '')));
});

test('Prompt Mestre começa vazio e está em arquivo separado', async () => {
  const promptPath = path.join(root, 'src/data/master-prompt.txt');
  assert.equal((await stat(promptPath)).size, 0);
});
