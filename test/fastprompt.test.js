import test from 'node:test';
import assert from 'node:assert/strict';

const { buildFastPrompt, STYLES } = await import('../src/fastprompt.js');

test('contains TASK, ARCHITECTURE LOCK, STYLE, FINISHED INTERIOR, OUTPUT', () => {
  const prompt = buildFastPrompt({});
  assert.match(prompt, /TASK/);
  assert.match(prompt, /ARCHITECTURE LOCK/);
  assert.match(prompt, /STYLE/);
  assert.match(prompt, /FINISHED INTERIOR/);
  assert.match(prompt, /OUTPUT/);
});

test('uses style description when provided', () => {
  const prompt = buildFastPrompt({
    style: 'Скандинавский',
    styleDescription: 'airy white interior with pale oak and linen',
  });
  assert.match(prompt, /airy white interior with pale oak and linen/);
});

test('falls back to STYLES dictionary', () => {
  const prompt = buildFastPrompt({ style: 'Скандинавский' });
  assert.ok(prompt.includes(STYLES['Скандинавский']));
});

test('concept adds a distinct block after STYLE', () => {
  const options = { style: 'Скандинавский', styleDescription: 'airy white interior' };
  const withoutConcept = buildFastPrompt(options);
  const accent = buildFastPrompt({ ...options, concept: 'one dark volume, neutral surroundings' });
  const monochrome = buildFastPrompt({ ...options, concept: 'one color in several tones' });

  assert.notEqual(accent, monochrome);
  assert.notEqual(accent, withoutConcept);
  assert.match(accent, /STYLE\nairy white interior\n\nCONCEPT\nInterpret the style through this design concept: one dark volume, neutral surroundings\n\nROOM/);
  assert.doesNotMatch(withoutConcept, /\nCONCEPT\n/);
});

test('style reference adds its role after ARCHITECTURE LOCK', () => {
  const styleRef = 'IMAGE 2 — STYLE REFERENCE\nart reference: style cover — mood, palette, materials and light only; never copy objects, layout or composition';
  const withReference = buildFastPrompt({ styleRef });
  const withoutReference = buildFastPrompt({});

  assert.match(withReference, /If a design idea conflicts with the architecture, change the finish or decor instead\.\n\nIMAGE 2 — STYLE REFERENCE\nart reference: style cover — mood, palette, materials and light only; never copy objects, layout or composition\n\nSTYLE/);
  assert.doesNotMatch(withoutReference, /IMAGE 2 — STYLE REFERENCE/);
});

test('room fast line present', () => {
  const prompt = buildFastPrompt({ roomType: 'Спальня' });
  assert.match(prompt, /Bedroom: the bed is the focal point/);
});

test('keepFurniture=false allows full layout', () => {
  const prompt = buildFastPrompt({ keepFurniture: false });
  assert.match(prompt, /Furnish the room from scratch/);
  assert.doesNotMatch(prompt, /Keep the existing furniture/);
});

test('dimensions line only when provided', () => {
  const withDimensions = buildFastPrompt({
    dimensions: { width: 3.4, length: 4.2, height: 2.7 },
  });
  assert.match(withDimensions, /3\.4 × 4\.2 m/);

  const withoutDimensions = buildFastPrompt({});
  assert.doesNotMatch(withoutDimensions, /DIMENSIONS/);
});

test('prompt stays short', () => {
  const prompt = buildFastPrompt({
    style: 'Скандинавский',
    styleDescription: '',
    roomType: 'Спальня',
    keepFurniture: false,
    dimensions: { width: 3, length: 4, height: 2.7 },
  });
  assert.ok(prompt.length < 3000, `prompt length ${prompt.length}`);
});
