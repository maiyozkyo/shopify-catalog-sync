import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retailPrice } from '../src/pricing.ts';

const rules = { markup: 2.2, rounding: 'ending-99' as const, minPriceCents: 499 };

test('ending-99 rounds up to the next .99', () => {
  assert.equal(retailPrice(12, rules), '26.99');   // 26.40 -> 26.99
  assert.equal(retailPrice(10, rules), '22.99');   // 22.00 -> 22.99
});
test('ending-99 keeps a price that already ends in .99', () => {
  assert.equal(retailPrice(10, { ...rules, markup: 2.999 }), '29.99');
});
test('ending-95 and nearest-half and none', () => {
  assert.equal(retailPrice(12, { ...rules, rounding: 'ending-95' }), '26.95');
  assert.equal(retailPrice(12, { ...rules, rounding: 'nearest-half' }), '26.50');
  assert.equal(retailPrice(12.1, { ...rules, rounding: 'none' }), '26.62');
});
test('minimum price floor applies', () => {
  assert.equal(retailPrice(0.5, rules), '4.99');
  assert.equal(retailPrice(0, rules), '4.99');
});
test('no floating point drift on awkward values', () => {
  assert.equal(retailPrice(8.15, { ...rules, markup: 3, rounding: 'none' }), '24.45');
  assert.equal(retailPrice(1.005, { ...rules, markup: 1, rounding: 'none', minPriceCents: 0 }), '1.01');
});
