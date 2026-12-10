import test from 'node:test';
import assert from 'node:assert/strict';
import { READER_SIZE, READER_WEIGHTS, clampNumber, readerVars, sizeToSave } from './readerType.ts';

test('nothing chosen means no overrides, so every theme keeps its own look', () => {
  assert.deepEqual(readerVars(null, null), {});
  assert.deepEqual(readerVars(undefined, undefined), {});
  assert.deepEqual(readerVars(1, null), {});
});

test('a chosen size and weight become the two CSS variables', () => {
  assert.deepEqual(readerVars(1.3, 700), { '--reader-scale': 1.3, '--reader-weight': 700 });
  assert.deepEqual(readerVars(1.3, null), { '--reader-scale': 1.3 });
  assert.deepEqual(readerVars(null, 200), { '--reader-weight': 200 });
});

test('a value from another device that is out of range or not a number cannot break the text', () => {
  assert.deepEqual(readerVars(99, 5000), { '--reader-scale': READER_SIZE.max, '--reader-weight': 900 });
  assert.deepEqual(readerVars(0.01, 1), { '--reader-scale': READER_SIZE.min, '--reader-weight': 100 });
  assert.deepEqual(readerVars('big', 'bold'), {});
  assert.deepEqual(readerVars(Number.NaN, Infinity), {});
});

test('choosing 100% goes back to the theme default instead of saving a number', () => {
  assert.equal(sizeToSave(1), null);
  assert.equal(sizeToSave(1.0004), null);
  assert.equal(sizeToSave(1.15), 1.15);
  assert.equal(sizeToSave(1.1500000001), 1.15);
  assert.equal(sizeToSave(null), null);
});

test('the size steps from the picker stay inside the range and land on whole percentages', () => {
  let v = 1;
  for (let i = 0; i < 40; i++) v = sizeToSave(v + READER_SIZE.step) ?? 1;
  assert.equal(v, READER_SIZE.max);
  v = 1;
  for (let i = 0; i < 40; i++) v = sizeToSave(v - READER_SIZE.step) ?? 1;
  assert.equal(v, READER_SIZE.min);
});

test('the weight choices run from thin to black, and the first one means the theme default', () => {
  assert.equal(READER_WEIGHTS[0].value, null);
  assert.deepEqual(READER_WEIGHTS.slice(1).map((w) => w.label), ['Thin', 'Light', 'Regular', 'Medium', 'Semibold', 'Bold', 'Black']);
  const values = READER_WEIGHTS.slice(1).map((w) => w.value as number);
  assert.deepEqual([...values].sort((a, b) => a - b), values);
  assert.equal(clampNumber(900, 100, 900), 900);
});
