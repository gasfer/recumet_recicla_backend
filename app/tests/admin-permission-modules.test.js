'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ADMIN_PERMISSION_MODULES,
  isAdminPermissionModule,
} = require('../constants/admin-permission-modules');

test('el catálogo de permisos del administrador no tiene módulos duplicados', () => {
  assert.equal(new Set(ADMIN_PERMISSION_MODULES).size, ADMIN_PERMISSION_MODULES.length);
});

test('acepta códigos conocidos y rechaza etiquetas o códigos inventados', () => {
  assert.equal(isAdminPermissionModule('TRANSFER_REVIEW'), true);
  assert.equal(isAdminPermissionModule('COMPRAS'), true);
  assert.equal(isAdminPermissionModule('Revisión de traslados'), false);
  assert.equal(isAdminPermissionModule('SUPERADMIN'), false);
  assert.equal(isAdminPermissionModule(null), false);
});
