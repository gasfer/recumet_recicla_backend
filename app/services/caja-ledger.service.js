'use strict';
const { CajaSmall, CjCaja, CjAccount, CjAccountAssignment, CjSessionBalance, CjLedger, DetailsCajaSmall, History } = require('../database/config');
const { Op } = require('sequelize');
const { assertSessionCurrent } = require('./cashbox-session-policy.service');

const money = value => Number(Number(value || 0).toFixed(4));

async function postOperationalMovement({ branchId, userId, userRole, direction, amount, paymentType, bankId, cashboxAccountId, description, sourceType, sourceId, transaction, idempotencyKey, cashboxType }) {
  const value = money(amount);
  if (value < 0) {
    const error = new Error('El importe de un movimiento financiero no puede ser negativo.');
    error.statusCode = 422; throw error;
  }
  if (cashboxType == null || !['CHICA', 'MAYOR'].includes(String(cashboxType).trim().toUpperCase())) {
    const error = new Error('Selecciona Caja Chica o Caja Mayor para este movimiento.');
    error.statusCode = 422; throw error;
  }
  const requestedType = String(cashboxType).trim().toUpperCase();
  if (userRole !== 'ADMINISTRADOR' && requestedType === 'MAYOR') {
    const error = new Error('Solo un administrador puede contabilizar movimientos en Caja Mayor.');
    error.statusCode = 403; throw error;
  }
  const requiredSession = await CajaSmall.findOne({
    where: { id_sucursal: branchId, id_user: userId, cashbox_type: requestedType, session_state: 'OPEN' },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!requiredSession) {
    const error = new Error(`Debes abrir tu sesi\u00f3n de Caja ${requestedType} en esta sucursal antes de registrar la operaci\u00f3n. No se guard\u00f3 la transacci\u00f3n.`);
    error.statusCode = 422; throw error;
  }
  assertSessionCurrent(requiredSession);
  // Credit operations with no immediate payment still require an explicit
  // open session, but they do not create a zero-value cash ledger movement.
  if (!(value > 0)) return null;
  const method = paymentType || 'EFECTIVO';
  const wantedType = /^(EFECTIVO|CASH)$/i.test(method) ? 'CASH' : /QR/i.test(method) ? 'QR' : 'BANK';
  if (wantedType === 'BANK' && !bankId) {
    const error = new Error('Selecciona el banco asociado al pago para contabilizarlo en Caja.');
    error.statusCode = 422; throw error;
  }
  // Sales, purchases and their debt installments do not store a source currency
  // today; those documents are denominated in BOB. Never reinterpret their
  // amount as USD merely because the user selected a USD cashbox account.
  const requiresBob = ['INPUT', 'OUTPUT', 'SUPPLIER_PAYMENT', 'RECEIVABLE_PAYMENT'].includes(String(sourceType || '').toUpperCase());
  const currencyConstraint = requiresBob ? { currency: 'BOB' } : {};
  const accountWhere = wantedType === 'CASH'
    ? { type: 'CASH', ...currencyConstraint }
    : wantedType === 'QR'
      ? { type: 'QR', ...currencyConstraint, ...(bankId ? { id_bank: bankId } : {}) }
      : { type: 'BANK', ...currencyConstraint, id_bank: bankId };
  const branchAccounts = wantedType === 'CASH' ? [] : await CjAccount.findAll({
    where: { ...accountWhere, is_active: true },
    include: [{ model: CjAccountAssignment, as: 'assignments', where: { is_active: true }, required: true,
      include: [{ model: CjCaja, as: 'caja', where: { id_sucursal: branchId }, attributes: ['id', 'cashbox_type'], required: true }] }],
    transaction,
  });
  if (wantedType !== 'CASH' && !branchAccounts.length) {
    const error = new Error(`No hay una cuenta ${wantedType === 'QR' ? 'QR' : 'bancaria'} activa asignada a esta sucursal para registrar el pago. Configura la cuenta y vuelve a intentar; la operación no se guardará en caja.`);
    error.statusCode = 422; throw error;
  }
  if (userRole !== 'ADMINISTRADOR' && branchAccounts.length && !branchAccounts.some(account => account.assignments.some(assignment => assignment.caja?.cashbox_type === 'CHICA'))) {
    const error = new Error('Solo un administrador puede contabilizar movimientos en Caja Mayor.');
    error.statusCode = 403; throw error;
  }
  const selectedType = requestedType;
  const session = requiredSession;
  if (!session) {
    const error = new Error('Debe existir una sesión de Caja abierta en la sucursal para registrar el efecto financiero.');
    error.statusCode = 422; throw error;
  }
  const cajaId = session.id_caja;
  const matchedAccounts = await CjAccount.findAll({
    where: { ...accountWhere, ...(cashboxAccountId ? { id: Number(cashboxAccountId) } : {}), is_active: true },
    include: [{ model: CjAccountAssignment, as: 'assignments', where: { id_caja: cajaId, is_active: true }, attributes: [] }],
    transaction, lock: transaction.LOCK.UPDATE, order: [['id', 'ASC']],
  });
  if (!matchedAccounts.length) {
    const error = new Error(requiresBob
      ? `No existe una cuenta ${wantedType === 'CASH' ? 'de efectivo' : 'bancaria/QR'} en BOB asignada para este pago. Los documentos de compra/venta y sus deudas se registran en Bs.`
      : `No existe una cuenta ${wantedType === 'CASH' ? 'de efectivo' : 'bancaria/QR'} activa y asignada para este medio de pago.`);
    error.statusCode = 422; throw error;
  }
  if (matchedAccounts.length > 1) {
    const error = new Error('El medio de pago coincide con varias cuentas. Configura la selección explícita de cuenta antes de registrar la operación.');
    error.statusCode = 422; throw error;
  }
  const account = matchedAccounts[0];
  const sessionOpening = await CjSessionBalance.findOne({ where: { id_caja_small: session.id, id_cuenta: account.id }, transaction });
  if (!sessionOpening) {
    const error = new Error(`La cuenta ${account.name} no forma parte de la sesión de Caja ${selectedType}.`);
    error.statusCode = 422; throw error;
  }
  const key = (idempotencyKey || `${sourceType}-${sourceId}-${direction}`).slice(0, 160);
  const duplicate = await CjLedger.findOne({ where: { idempotency_key: key }, transaction });
  if (duplicate) {
    const samePosting = Number(duplicate.id_caja_small) === Number(session.id)
      && Number(duplicate.id_cuenta) === Number(account.id)
      && duplicate.direction === direction
      && duplicate.source_type === sourceType
      && String(duplicate.source_id) === String(sourceId);
    if (samePosting) return duplicate;
    const error = new Error('La clave de idempotencia ya fue utilizada por otro movimiento de Caja.');
    error.statusCode = 409; throw error;
  }
  if (direction === 'OUT') {
    const ledger = await CjLedger.findAll({ where: { id_caja_small: session.id, id_cuenta: account.id }, attributes: ['direction', 'amount'], transaction });
    const available = money(Number(sessionOpening.opening_amount || 0) + ledger.reduce((sum, row) => sum + (row.direction === 'IN' ? 1 : -1) * Number(row.amount), 0));
    if (value > available) {
      const error = new Error(`Saldo insuficiente en ${account.name}. Disponible: ${available.toFixed(2)} ${account.currency}.`);
      error.statusCode = 422; throw error;
    }
  }
  const movement = await DetailsCajaSmall.create({ id_caja_small: session.id, id_cuenta: account.id, id_user: userId,
    date: new Date(), type: direction === 'IN' ? 'INGRESO' : 'GASTO', type_payment: paymentType || 'EFECTIVO', id_bank: account.id_bank || null,
    monto: value, description, status: true, source_type: sourceType, source_id: String(sourceId), idempotency_key: key }, { transaction });
  return CjLedger.create({ id_caja_small: session.id, id_cuenta: account.id, id_detail_caja_small: movement.id, direction, amount: value,
    currency: account.currency, source_type: sourceType, source_id: String(sourceId), idempotency_key: key, id_user: userId, posted_at: new Date() }, { transaction });
}

/**
 * Reverses financial effects without mutating the source movement or a closed
 * session. If the source session is closed, the compensating movement is
 * posted to the currently open session of the same cashbox type and account.
 */
async function reverseOperationalMovements({ references = [], legacyMovementIds = [], userId, reason, transaction }) {
  const originalsById = new Map();
  for (const reference of references) {
    if (!reference?.sourceType || reference.sourceId === undefined || reference.sourceId === null) continue;
    const rows = await CjLedger.findAll({
      where: { source_type: reference.sourceType, source_id: String(reference.sourceId), reversal_of: null },
      transaction,
      lock: transaction?.LOCK?.UPDATE,
      order: [['id', 'ASC']],
    });
    for (const row of rows) originalsById.set(Number(row.id), row);
  }
  const detailIds = [...new Set((legacyMovementIds || []).map(Number).filter(id => Number.isInteger(id) && id > 0))];
  if (detailIds.length) {
    const rows = await CjLedger.findAll({
      where: { id_detail_caja_small: { [Op.in]: detailIds }, reversal_of: null },
      transaction,
      lock: transaction?.LOCK?.UPDATE,
      order: [['id', 'ASC']],
    });
    for (const row of rows) originalsById.set(Number(row.id), row);
  }

  const reversed = [];
  for (const original of originalsById.values()) {
    const alreadyReversed = await CjLedger.findOne({ where: { reversal_of: original.id }, transaction, lock: transaction?.LOCK?.UPDATE });
    if (alreadyReversed) continue;

    const sourceSession = await CajaSmall.findByPk(original.id_caja_small, { transaction, lock: transaction?.LOCK?.UPDATE });
    if (!sourceSession) throw Object.assign(new Error(`No se encontró la sesión de Caja del movimiento #${original.id}.`), { statusCode: 409 });
    let targetSession = sourceSession;
    if (sourceSession.session_state !== 'OPEN' || Number(sourceSession.id_user) !== Number(userId)) {
      targetSession = await CajaSmall.findOne({
        where: { id_sucursal: sourceSession.id_sucursal, id_user: userId, cashbox_type: sourceSession.cashbox_type, session_state: 'OPEN' },
        transaction,
        lock: transaction?.LOCK?.UPDATE,
      });
      if (!targetSession) {
        throw Object.assign(new Error(`Abra Caja ${sourceSession.cashbox_type} en esta sucursal para registrar el ajuste. El cierre anterior se conservará intacto.`), { statusCode: 422 });
      }
    }

    assertSessionCurrent(targetSession);
    const account = await CjAccount.findByPk(original.id_cuenta, { transaction, lock: transaction?.LOCK?.UPDATE });
    const opening = await CjSessionBalance.findOne({ where: { id_caja_small: targetSession.id, id_cuenta: original.id_cuenta }, transaction, lock: transaction?.LOCK?.UPDATE });
    if (!account || !opening || !account.is_active) {
      throw Object.assign(new Error(`La cuenta original ya no está activa o asignada a la sesión abierta. No se puede ajustar el movimiento #${original.id}.`), { statusCode: 422 });
    }

    const direction = original.direction === 'IN' ? 'OUT' : 'IN';
    const amount = money(original.amount);
    if (direction === 'OUT') {
      const entries = await CjLedger.findAll({ where: { id_caja_small: targetSession.id, id_cuenta: original.id_cuenta }, attributes: ['direction', 'amount'], transaction, lock: transaction?.LOCK?.UPDATE });
      const available = money(Number(opening.opening_amount || 0) + entries.reduce((sum, row) => sum + (row.direction === 'IN' ? 1 : -1) * Number(row.amount), 0));
      if (amount > available) {
        throw Object.assign(new Error(`No se puede revertir el movimiento #${original.id}: saldo insuficiente en ${account.name}. Disponible: ${available.toFixed(2)} ${account.currency}.`), { statusCode: 422 });
      }
    }

    const idempotencyKey = `REVERSAL-${original.id}`;
    const movement = await DetailsCajaSmall.create({
      id_caja_small: targetSession.id,
      id_cuenta: account.id,
      id_user: userId,
      date: new Date(),
      type: direction === 'IN' ? 'INGRESO' : 'GASTO',
      type_payment: account.type === 'CASH' ? 'EFECTIVO' : account.type,
      id_bank: account.id_bank || null,
      monto: amount,
      description: `REVERSIÓN MOVIMIENTO #${original.id}: ${String(reason || 'Anulación o corrección').trim()}`,
      status: true,
      source_type: 'REVERSAL',
      source_id: String(original.id),
      idempotency_key: idempotencyKey,
    }, { transaction });
    const reversal = await CjLedger.create({
      id_caja_small: targetSession.id,
      id_cuenta: account.id,
      id_detail_caja_small: movement.id,
      direction,
      amount,
      currency: original.currency || account.currency,
      source_type: 'REVERSAL',
      source_id: String(original.id),
      idempotency_key: idempotencyKey,
      id_user: userId,
      posted_at: new Date(),
      reversal_of: original.id,
      reason: String(reason || '').trim() || null,
    }, { transaction });
    await History.create({
      id_user: userId,
      id_sucursal: targetSession.id_sucursal,
      description: `Reversión de movimiento de caja #${original.id}. Motivo: ${String(reason || 'Anulación o corrección').trim()}. Sesión destino #${targetSession.id}.`,
      type: 'CAJA',
      module: 'CAJA',
      action: 'reverse',
      id_reference: reversal.id,
      status: true,
    }, { transaction });
    reversed.push(reversal);
  }
  return reversed;
}

module.exports = { postOperationalMovement, reverseOperationalMovements };
