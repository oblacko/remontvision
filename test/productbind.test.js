import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { designProducts, canBindProduct, canReplaceWithProduct } = await import('../src/productpipeline.js');

const PRODUCT = {
  id: 1,
  slot: 'floor',
  category: 'floor',
  name: 'Инженерная доска «Светлый дуб»',
  brand: null,
  attrs: { цвет: 'светлый дуб', материал: 'инженерная доска' },
  dimensions: { text: '220×2200×14 мм' },
  has_ref: true,
};

test('design pass excludes hero products and keeps preserved furniture out of replacements', () => {
  const sofa = { ...PRODUCT, id: 2, category: 'sofa', name: 'Диван «Тест»', image_url: '/catalog/sofa.webp' };
  const light = { ...PRODUCT, id: 3, category: 'light', name: 'Свет «Тест»', image_url: '/catalog/light.webp' };
  const materials = designProducts([sofa, PRODUCT, light]);
  assert.deepEqual(materials.map(product => product.id), [PRODUCT.id]);
  assert.equal(canBindProduct(sofa, true), false);
  assert.equal(canBindProduct(light, true), true);
  assert.equal(canReplaceWithProduct(sofa, false), true);
});

test('catalog seed has unique keys and generated images', () => {
  const seedPath = path.join(process.cwd(), 'catalog', 'seed.json');
  const items = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  assert.ok(items.length >= 40);
  const keys = new Set();
  for (const item of items) {
    assert.ok(item.seed_key && item.image && item.image_prompt);
    assert.ok(!keys.has(item.seed_key), `duplicate seed_key ${item.seed_key}`);
    keys.add(item.seed_key);
    assert.ok(fs.existsSync(path.join(process.cwd(), 'public', 'catalog', item.image)), `missing ${item.image}`);
  }
});
