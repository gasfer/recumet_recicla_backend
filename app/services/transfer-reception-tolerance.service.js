'use strict';

const {
  ACCOUNTING_STATUSES,
  TOLERANCE_DECISIONS,
} = require('../constants/transfer-reception-accounting');
const { exactAdd, exactSubtract, exactCompare, exactAbs, exactMultiply, exactDivide } = require('../helpers/number-formatter');

// Los límites absolutos se expresan en la unidad del producto.
const resolveRule = (product, rules) => {
  const unit = product.unit?.siglas || product.unit?.name || '';
  const discrete = [unit, product.unit?.name].some(value =>
    /^(un|u|und|unid|unidad(?:es)?|pzas?|piezas?|pcs)\.?$/i.test(String(value || '').trim()));
  const priority = row => Number(Boolean(row.id_product)) * 4 + Number(Boolean(row.id_category)) * 2 + Number(Boolean(row.id_unit));
  const rule = [...rules].sort((a, b) => priority(b) - priority(a)).find(row =>
    (!row.id_product || row.id_product === product.id) &&
    (!row.id_category || row.id_category === product.id_category) &&
    (!row.id_unit || row.id_unit === product.id_unit));
  return { shortage: 1, surplus: 1, minimum: 0, maximum: null, ...rule,
    ...(discrete ? { shortage: 0, surplus: 0, minimum: 0, maximum: 0 } : {}),
    unit, discrete, category: product.id_category, categoryName: product.category?.name,
    code: product.cod, name: product.name };
};

const loadRules = async (sequelize, transaction) => sequelize.query(
  'SELECT * FROM transfer_tolerance_rules ORDER BY id_product NULLS LAST, id_category NULLS LAST, id_unit NULLS LAST',
  { type: 'SELECT', transaction });

const evaluateReceiptTolerance = (sentQuantity, receivedQuantity, rule = {}) => {
  const sent = exactAdd(sentQuantity, 0);
  const received = exactAdd(receivedQuantity, 0);
  if (exactCompare(sent, 0) === 0) {
    return {
      decision: TOLERANCE_DECISIONS.UNDETERMINED,
      accountingStatus: ACCOUNTING_STATUSES.ACCOUNTED,
      differencePercentage: null,
    };
  }

  const delta = exactSubtract(received, sent);
  const differencePercentage = Number(exactDivide(exactMultiply(delta, 100), sent, 4));
  const percent = exactCompare(delta, 0) < 0 ? rule.shortage : rule.surplus;
  // Comparar sin redondear el porcentaje mostrado en pantalla.
  let limit = exactMultiply(sent, percent ?? 1);
  const floor = exactMultiply(rule.minimum ?? 0, 100);
  if (exactCompare(limit, floor) < 0) limit = floor;
  if (rule.maximum != null && exactCompare(limit, exactMultiply(rule.maximum, 100)) > 0) {
    limit = exactMultiply(rule.maximum, 100);
  }
  const accepted = exactCompare(received, 0) > 0 && exactCompare(exactMultiply(exactAbs(delta), 100), limit) <= 0;
  return {
    decision: accepted ? TOLERANCE_DECISIONS.ACCEPTED : TOLERANCE_DECISIONS.REQUIRES_REVIEW,
    accountingStatus: ACCOUNTING_STATUSES.ACCOUNTED,
    differencePercentage,
    appliedPercentage: Number(percent ?? 1),
    allowedQuantity: Number(exactDivide(limit, 100, 4)),
    actualDifference: Number(delta),
  };
};

// No compensar faltantes con excedentes ni multiplicar el tope por líneas repetidas.
const evaluateReceiptDetails = (details, rules) => {
  const groups = new Map();
  const result = details.map(item => {
    const { detail, quantityReceived } = item;
    const rule = resolveRule(detail.product, rules);
    const row = { ...item, rule, tolerance: evaluateReceiptTolerance(detail.quantity, quantityReceived, rule) };
    const direction = exactCompare(quantityReceived, detail.quantity);
    if (direction) {
      const key = detail.id_product + ':' + direction;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return row;
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sent = group.reduce((sum, row) => exactAdd(sum, row.detail.quantity), 0);
    const received = group.reduce((sum, row) => exactAdd(sum, row.quantityReceived), 0);
    const total = evaluateReceiptTolerance(sent, received, group[0].rule);
    if (total.decision === TOLERANCE_DECISIONS.REQUIRES_REVIEW) {
      for (const row of group) row.tolerance.decision = total.decision;
    }
  }
  return result;
};

// Cada selección sigue siendo una regla individual; el lote se guarda atómicamente.
const normalizeToleranceScopes = body => {
  const scopes = body.scopes === undefined ? [body] : body.scopes;
  if (!Array.isArray(scopes) || !scopes.length || scopes.length > 10000) return null;
  const result = [];
  const seen = new Set();
  for (const scope of scopes) {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return null;
    const ids = [scope.id_product, scope.id_category, scope.id_unit].map(id => id ?? null);
    if (ids.some(id => id != null && (!Number.isSafeInteger(id) || id <= 0)) || (ids[0] && ids[1])) return null;
    const key = JSON.stringify(ids);
    if (seen.has(key)) return null;
    seen.add(key); result.push(ids);
  }
  return result;
};

const toleranceSettings = async (req, res) => {
  if (req.userAuth.role !== 'ADMINISTRADOR') return res.sendStatus(403);
  const { sequelize } = require('../database/config');
  try {
    if (req.method === 'PUT') {
      const { shortage, surplus, minimum, maximum, remove } = req.body;
      const scopes = normalizeToleranceScopes(req.body);
      if (!scopes || (!remove && (
          [shortage, surplus, minimum, maximum ?? 0].some(n => !Number.isFinite(n) || n < 0) ||
          shortage > 100 || surplus > 100 || (maximum != null && maximum < minimum) ||
          scopes.some(ids => ids[2] == null && (minimum !== 0 || maximum != null))))) return res.sendStatus(422);
      await sequelize.transaction(async transaction => {
        for (const ids of scopes) {
          await sequelize.query('DELETE FROM transfer_tolerance_rules WHERE id_product IS NOT DISTINCT FROM $1 AND id_category IS NOT DISTINCT FROM $2 AND id_unit IS NOT DISTINCT FROM $3',
            { bind: ids, transaction });
          if (!remove) await sequelize.query(
            'INSERT INTO transfer_tolerance_rules(id_product,id_category,id_unit,shortage,surplus,minimum,maximum) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            { bind: [...ids, shortage, surplus, minimum, maximum ?? null], transaction });
        }
      });
    }
    const select = sql => sequelize.query(sql, { type: 'SELECT' });
    const [rules, products, categories, units] = await Promise.all([
      loadRules(sequelize),
      select("SELECT id, concat(cod,' · ',name) AS name,id_unit,id_category FROM products WHERE status ORDER BY name"),
      select('SELECT id,name FROM categories WHERE status ORDER BY name'),
      select('SELECT id,name FROM units WHERE status ORDER BY name'),
    ]);
    return res.json({ rules, products, categories, units, supports_scope_batch: true });
  } catch (error) {
    return res.status(error.name === 'SequelizeDatabaseError' ? 422 : 500).json({ msg: 'Revise los límites, unidad y porcentajes.' });
  }
};

module.exports = { normalizeToleranceScopes, evaluateReceiptDetails, toleranceSettings, resolveRule, loadRules, ACCOUNTING_STATUSES, TOLERANCE_DECISIONS, evaluateReceiptTolerance };
