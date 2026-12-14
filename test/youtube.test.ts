// Super Chat amounts as YouTube writes them, turned into the number alerts compare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moneyValue } from '../src/youtube.ts';

const AMOUNTS: [string, number | undefined][] = [
  // The last dot or comma is a decimal point only when 1 or 2 digits follow it.
  ['¥1,000', 1000],
  ['₩10,000', 10000],
  ['CLP 1,500', 1500],
  ['€1.000,50', 1000.5],
  ['Rp 50.000', 50000],
  ['$5.00', 5],
  ['CA$100.00', 100],
  ['$1,234.50', 1234.5],
  ['¥500', 500],
  ['5,00 €', 5],
  ['$1,234,567.89', 1234567.89],
  ['₹1,00,000.00', 100000],
  ['€1,5', 1.5],
  ['$0.99', 0.99],
  // Spaces between thousands: plain, no-break and narrow no-break.
  ['1 234,50 €', 1234.5],
  ['1 234,50 €', 1234.5],
  ['1 234,50 €', 1234.5],
  // Dots that belong to the currency, not the number.
  ['Rs.50', 50],
  ['Rs. 1,000.00', 1000],
  ['50,00 Kč.', 50],
  // No number at all.
  ['', undefined],
  ['free', undefined],
  ['...', undefined],
];

for (const [text, expected] of AMOUNTS) {
  test(`moneyValue(${JSON.stringify(text)}) is ${expected}`, () => {
    assert.equal(moneyValue(text), expected);
  });
}
