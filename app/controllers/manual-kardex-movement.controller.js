'use strict';

const service = require('../services/manual-kardex-movement.service');

const createManualKardexMovement = async (req, res) => {
  try {
    const { idempotency_key, id_product, id_sucursal, id_storage, direction, quantity, reason, physical_quantity, expected_balance, observations } = req.body || {};
    if (physical_quantity == null || expected_balance == null) return res.status(422).json({ errors: [{ msg: 'Registre el saldo anterior y el conteo físico verificado.' }] });
    const assigned = (req.userAuth?.assign_sucursales || []).some(row => row.status !== false && Number(row.id_sucursal) === Number(id_sucursal));
    if (req.userAuth?.role !== 'ADMINISTRADOR' && !assigned) return res.status(403).json({ errors: [{ msg: 'No tiene acceso a esta sucursal.' }] });
    const granted = (req.userAuth?.assign_permission || []).some(row => row.module === 'MANUAL_KARDEX' && row.status !== false && row.create === true);
    const result = await service.registerManualMovement({
      actorRole: req.userAuth?.role, actorUserId: req.userAuth?.id, idempotencyKey: idempotency_key,
      idProduct: id_product, idSucursal: id_sucursal, idStorage: id_storage,
      direction, quantity, reason, authorized: granted, physicalQuantity: physical_quantity, expectedBalance: expected_balance, observations,
    });
    return res.status(result.repeated ? 200 : 201).json({ ok: true, ...result });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, errors: [{ msg: error.message || 'No se pudo registrar el movimiento manual.' }] });
  }
};

const getManualMovementBalance = async (req, res) => {
  try {
    const { Storage } = require('../database/config');
    const location = { productId: Number(req.query.id_product), sucursalId: Number(req.query.id_sucursal), storageId: Number(req.query.id_storage) };
    if (!Object.values(location).every(id => Number.isSafeInteger(id) && id > 0)) return res.sendStatus(422);
    if (req.userAuth.role !== 'ADMINISTRADOR' && !(req.userAuth.assign_sucursales || []).some(row => row.status !== false && Number(row.id_sucursal) === location.sucursalId)) return res.sendStatus(403);
    if (!await Storage.findOne({ where: { id: location.storageId, id_sucursal: location.sucursalId, status: true } })) return res.sendStatus(404);
    const balance = await require('../services/stock-kardex-integrity.service').getStockKardexIntegrity(location);
    return res.json(balance);
  } catch (_) { return res.status(500).json({ errors: [{ msg: 'No se pudo verificar el saldo.' }] }); }
};
module.exports = { createManualKardexMovement, getManualMovementBalance };
