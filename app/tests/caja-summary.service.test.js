'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cashCategoryContribution } = require('../services/caja-summary.service');

test('las reversiones descuentan ventas, compras y pagos de sus subtotales originales', () => {
  assert.equal(cashCategoryContribution('sale', 'IN', 125, false), 125);
  assert.equal(cashCategoryContribution('sale', 'IN', 125, true), -125);
  assert.equal(cashCategoryContribution('expense', 'OUT', 80, false), 80);
  assert.equal(cashCategoryContribution('expense', 'OUT', 80, true), -80);
  assert.equal(cashCategoryContribution('expense', 'IN', 80, true), 80);
});
