import test from 'node:test';
import assert from 'node:assert/strict';

process.env.OPENROUTER_API_KEY = 'test-key';
process.env.RENDER_MODEL = 'test/model';

const { buildEditPrompt, buildMoveRemovalPrompt } = await import('../src/openrouter.js');

test('edit prompt is short, target-specific and reference-aware', () => {
  const prompt = buildEditPrompt({
    roomType: 'Спальня',
    target: 'light',
    instruction: 'Заменить на латунный подвес',
    hasRef: true,
    refLabel: 'Подвес «Латунь»',
    refDimensions: '⌀45×30 см',
  });
  assert.match(prompt, /Change only the ceiling light/);
  assert.match(prompt, /Image 2/);
  assert.match(prompt, /dimensions ⌀45×30 см/);
  assert.match(prompt, /Keep everything else exactly as in Image 1/);
  assert.doesNotMatch(prompt, /MATERIAL PALETTE/);
  assert.doesNotMatch(prompt, /KEEP EXACTLY/);
});

test('edit prompt supports multiple references with per-reference instructions', () => {
  const prompt = buildEditPrompt({
    roomType: 'Гостиная',
    instruction: 'Сохранить общий свет',
    references: [
      { instruction: 'Заменить шторы', label: 'шторы.png' },
      { instruction: 'Заменить диван', label: 'диван.png', dimensions: '220×90 см' },
    ],
  });
  assert.match(prompt, /Image 2 — reference for this change: Заменить шторы/);
  assert.match(prompt, /Image 3 — reference for this change: Заменить диван/);
  assert.match(prompt, /1\. Заменить шторы/);
  assert.match(prompt, /2\. Заменить диван/);
  assert.match(prompt, /220×90 см/);
  assert.match(prompt, /Сохранить общий свет/);
  assert.match(prompt, /Keep everything else exactly as in Image 1/);
});

test('edit prompt preserves built-ins and room geometry', () => {
  const prompt = buildEditPrompt({ roomType: 'Спальня', target: 'light', instruction: 'replace pendant', hasRef: true });
  assert.match(prompt, /LOCKED INVARIANTS/);
  assert.match(prompt, /Built-in shelving/);
  assert.match(prompt, /Do not move objects/);
});

test('move removal prompt names the exact object region', () => {
  const prompt = buildMoveRemovalPrompt({
    roomType: 'Спальня',
    label: 'Шкаф',
    bbox: [0.12, 0.2, 0.3, 0.45],
    instruction: 'Перенести шкаф',
  });
  assert.match(prompt, /Шкаф/);
  assert.match(prompt, /\[0\.12, 0\.2, 0\.3, 0\.45\]/);
  assert.match(prompt, /Remove only the object inside this region/);
});

test('text-only edit prompt applies a single change without reference wording', () => {
  const prompt = buildEditPrompt({ roomType: 'Спальня', instruction: 'Поменять шторы на лён' });
  assert.match(prompt, /Apply only this change: Поменять шторы на лён/);
  assert.match(prompt, /Keep the rest of the room exactly as in Image 1/);
  assert.doesNotMatch(prompt, /requested element/);
  assert.doesNotMatch(prompt, /reference's/);
  assert.doesNotMatch(prompt, /from the described material/);
});
