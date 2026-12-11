'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const configPath = require.resolve('../database/config');
const validatorPath = require.resolve('../middlewares/validators/assign_permission');
const originalConfig = require.cache[configPath];

require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: { User: { findByPk: async id => ({ id }) } },
};
delete require.cache[validatorPath];
const { validateAssignPermission } = require('../middlewares/validators/assign_permission');

const validPermission = overrides => ({
  id_user: 1,
  module: 'COMPRAS',
  view: true,
  create: false,
  update: false,
  delete: false,
  reports: false,
  status: true,
  ...overrides,
});

const validate = async permissions => {
  const req = { body: { permissions }, params: {}, query: {}, headers: {} };
  let response;
  let nextCalled = false;
  const res = {
    status: status => ({ json: body => { response = { status, body }; } }),
  };

  for (const middleware of validateAssignPermission[0]) {
    await middleware(req, res, () => {});
  }
  await validateAssignPermission[1](req, res, () => { nextCalled = true; });
  return { response, nextCalled };
};

test('acepta códigos de módulo del catálogo, incluido el estado inactivo', async () => {
  const result = await validate([validPermission({ status: false })]);

  assert.equal(result.nextCalled, true);
  assert.equal(result.response, undefined);
});

test('rechaza etiquetas visibles o códigos de módulo desconocidos', async () => {
  const result = await validate([validPermission({ module: 'Revisión de traslados' })]);

  assert.equal(result.nextCalled, false);
  assert.equal(result.response.status, 422);
  assert.match(result.response.body.errors[0].msg, /catálogo de permisos/i);
});

test.after(() => {
  if (originalConfig) require.cache[configPath] = originalConfig;
  else delete require.cache[configPath];
  delete require.cache[validatorPath];
});
