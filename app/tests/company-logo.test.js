const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const db = require('../database/config');
const { uploadCompanyLogo } = require('../controllers/company.controller');
const { getReportLogoPath } = require('../helpers/report-logo');
const response = () => ({ status(code) { this.code = code; return this; }, json(body) { this.body = body; return body; } });
test('sube el campo logo al mismo archivo que usan los reportes', async t => {
  const updates = []; const moved = [];
  t.mock.method(db.Company, 'findByPk', async () => ({ id: 1, update: async data => updates.push(data) }));
  t.mock.method(db.History, 'create', async () => ({}));
  t.mock.method(fs, 'mkdirSync', () => undefined);
  const res = response();
  await uploadCompanyLogo({ params: { id: 1 }, files: { logo: { mimetype: 'image/png', data: Buffer.from([137,80,78,71,13,10,26,10]), mv: async target => moved.push(target) } } }, res);
  assert.equal(res.body.ok, true);
  assert.equal(moved[0], path.resolve(__dirname, '../../uploads/logo.png'));
  assert.deepEqual(updates, [{ logo: 'logo.png' }]);
  t.mock.method(fs, 'existsSync', file => file === moved[0]);
  assert.equal(getReportLogoPath(), moved[0]);
});
test('rechaza un archivo que declara PNG pero no tiene su firma', async t => {
  t.mock.method(db.Company, 'findByPk', async () => ({ id: 1 }));
  const res = response();
  await uploadCompanyLogo({ params: { id: 1 }, files: { logo: { mimetype: 'image/png', data: Buffer.from('invalid') } } }, res);
  assert.equal(res.code, 422);
});
