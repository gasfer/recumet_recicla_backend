'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database/config');
const { evaluateReceiptDetails, evaluateReceiptTolerance, resolveRule } = require('../services/transfer-reception-tolerance.service');

test('aplica mínimos, topes y porcentajes independientes sin redondear la decisión', () => {
  const rule = { shortage: 1, surplus: 0.5, minimum: 0.02, maximum: 10 };
  const result = (sent, received) => evaluateReceiptTolerance(sent, received, rule).decision;
  assert.equal(result(1, 0.98), 'ACEPTADO');
  assert.equal(result(0.01, 0), 'REQUIERE_CONCILIACION');
  assert.equal(result(100, 100.5), 'ACEPTADO');
  assert.equal(result(100, 100.5001), 'REQUIERE_CONCILIACION');
  assert.equal(result(20000, 19990), 'ACEPTADO');
  assert.equal(result(20000, 19989.9999), 'REQUIERE_CONCILIACION');
  const piece = resolveRule({ unit: { siglas: 'UND' } }, []);
  assert.equal(evaluateReceiptTolerance(1000, 999, piece).decision, 'REQUIERE_CONCILIACION');
});

test('el límite absoluto se aplica al acumulado por producto y sentido', () => {
  const rows = evaluateReceiptDetails([99, 99, 101].map(quantityReceived => ({
    detail: { id_product: 1, product: { id: 1 }, quantity: 100 }, quantityReceived,
  })), [{ id_product: 1, maximum: 1 }]);
  assert.deepEqual(rows.map(row => row.tolerance.decision), ['REQUIERE_CONCILIACION', 'REQUIERE_CONCILIACION', 'ACEPTADO']);
});

test('llegada y borrador no mueven stock, confirmación mixta registra una sola vez y revisa solo excepciones', async t => {
  const inventory = require('../services/transfer-reception-inventory.service');
  const review = require('../services/transfer-review-note.service');
  const movements = [];
  const notes = [];
  const history = [];
  const noop = async () => {};
  const transfer = {
    id: 10, status: 'PENDING', id_sucursal_received: 2, date_send: new Date(), save: noop,
    detailsTransfers: [1,2,3,4].map(id => ({
      id, id_product: id, product: { id, unit: { siglas: 'KG' } }, quantity: 100, save: noop,
    })),
  };
  t.mock.method(db.sequelize, 'transaction', async () => ({ LOCK: { UPDATE: 'UPDATE' }, commit: noop, rollback: noop }));
  t.mock.method(db.sequelize, 'query', async (sql, options) => {
    if (sql.startsWith('INSERT')) history.push(options.bind[2]);
    return [];
  });
  t.mock.method(db.Transfers, 'findOne', async () => transfer.status === 'PENDING' ? transfer : null);
  t.mock.method(db.Storage, 'findOne', async () => ({ id: 3 }));
  t.mock.method(db.Product, 'findOne', async () => ({ id: 99 }));
  t.mock.method(db.History, 'create', noop);
  t.mock.method(require('../services/stock-kardex-integrity.service'), 'verifyLocationsIntegrity', noop);
  t.mock.method(require('../services/automated-transfer-review-resolution.service'), 'completePendingTransfer', noop);
  t.mock.method(review, 'createTransferReviewNote', async note => notes.push(note));
  t.mock.method(inventory, 'applyAcceptedReceipt', async args => movements.push(args.detail.id));
  t.mock.method(inventory, 'applyBlockedExcessReceipt', async args => {
    movements.push(args.detail.id);
    return { excess: 5 };
  });
  t.mock.method(inventory, 'applyBlockedShortageReceipt', async args => {
    movements.push(...args.shortageDetails.map(item => item.detail.id));
    return {};
  });
  const { receivedTransfer } = require('../controllers/transfers.controller');
  const submit = async (action, weights, version, confirmed = true) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json() { return this.code; } };
    const body = { action, version, id_transfer: 10, id_storage_received: 3, id_merma_product: 99,
      received_responsible: 'Responsable', details: weights.map((quantity_received, i) =>
        ({ id_detail: i + 1, quantity_received, confirmed, observation: 'Pesaje verificado' })) };
    return receivedTransfer({ body, userAuth: { id: 1, role: 'ADMINISTRADOR' } }, res);
  };
  const weights = [99, 101, 105, 95];
  assert.equal(await submit('CONFIRM', weights), 409);
  assert.equal(await submit('ARRIVE', weights), 422);
  assert.equal(await submit('ARRIVE', [100,100,100,100]), 200);
  const old = transfer.weighing.version;
  assert.equal(await submit('DRAFT', weights, old), 200);
  const current = transfer.weighing.version;
  assert.equal(await submit('CONFIRM', weights, old), 409);
  assert.equal(await submit('CONFIRM', weights, current, false), 422);
  assert.deepEqual(movements, []);
  assert.equal(await submit('CONFIRM', weights, current), 201);
  assert.equal(await submit('CONFIRM', weights, current), 409);
  assert.deepEqual(history, ['ARRIVE','DRAFT','CONFIRM']);
  assert.deepEqual(movements, [1,2,3,4]);
  assert.deepEqual(notes.flatMap(note => note.details.map(row => row.id_detail_transfer)), [3,4]);
  assert.equal(transfer.detailsTransfers[0].receipt_rule.merma, 99);
});

test('resumen mensual incluye envíos exactos en el denominador y separa mermas y excedentes', async t => {
  const { receptionDifferences } = require('../controllers/reports/transfers.controller');
  const base = { fecha: '14/12/2026', codigo: 'UBC', producto: 'Aluminio', categoria: 'Metal', unidad: 'kg', enviado: '100' };
  t.mock.method(db.sequelize, 'query', async (sql, options) => {
    assert.equal(options.bind[0], 2);
    return [
      { ...base, tipo: 'MERMA', recibido: 99, cantidad: '1' },
      { ...base, tipo: 'EXCEDENTE', recibido: 102, cantidad: '2' },
      { ...base, tipo: 'EXCEDENTE', recibido: 100, cantidad: '0' },
    ];
  });
  const query = { from: '2026-12-01', to: '2026-12-31', id_sucursal: [2], summary: 'true' };
  const res = { json: data => data, type() {}, send: data => data };
  const { body } = await receptionDifferences({ query }, res);
  assert.deepEqual(body.map(row => row.slice(5)), [[300,'MERMA',1,0.3333],[300,'EXCEDENTE',2,0.6667]]);
  const buffer = await receptionDifferences({ query: { ...query, format: 'xlsx' } }, res);
  const book = new (require('exceljs').Workbook)();
  await book.xlsx.load(buffer);
  assert.equal(book.worksheets[0].getCell('H3').value, 2);
});
