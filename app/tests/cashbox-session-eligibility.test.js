'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isCashPermission } = require('../services/cashbox-operator-assignment.service');

test('detecta Caja Chica y Caja Mayor solo con permiso activo de creación', () => {
  assert.equal(isCashPermission({ module: 'CAJA', create: true, status: true }), true);
  assert.equal(isCashPermission({ module: 'CAJA_MAYOR', create: true, status: true }), true);
  assert.equal(isCashPermission({ module: 'CAJA', view: true, create: false, status: true }), false);
  assert.equal(isCashPermission({ module: 'CAJA', create: true, status: false }), false);
  assert.equal(isCashPermission({ module: 'VENTAS', create: true, status: true }), false);
});
