'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mapPermissionAssignmentError,
  getSafePermissionAssignmentLog,
} = require('../helpers/permission-assignment-error');

test('identifica cuando la migración de permisos no está aplicada', () => {
  const result = mapPermissionAssignmentError({
    original: {
      code: '42703',
      table: 'assign_permissions',
      column: 'allowed_category_types',
      message: 'column does not exist',
    },
  });

  assert.equal(result.status, 503);
  assert.equal(result.code, 'PERMISSION_SCHEMA_OUTDATED');
  assert.match(result.message, /migraciones pendientes/i);
  assert.doesNotMatch(result.message, /column does not exist/i);
});

test('convierte conflictos de unicidad en una respuesta recuperable', () => {
  const result = mapPermissionAssignmentError({
    parent: { code: '23505', constraint: 'assign_permissions_user_module_unique' },
  });

  assert.equal(result.status, 409);
  assert.equal(result.code, 'PERMISSION_ASSIGNMENT_CONFLICT');
});

test('el registro técnico no incluye SQL ni mensaje completo de base de datos', () => {
  const result = getSafePermissionAssignmentLog({
    name: 'SequelizeDatabaseError',
    original: {
      code: '42703',
      table: 'assign_permissions',
      column: 'allowed_category_types',
      sql: 'SELECT * FROM private_data',
      message: 'private database message',
    },
  });

  assert.deepEqual(result, {
    name: 'SequelizeDatabaseError',
    code: '42703',
    table: 'assign_permissions',
    column: 'allowed_category_types',
    constraint: undefined,
  });
});
