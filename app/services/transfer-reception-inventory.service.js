'use strict';

const {
  applyDerivedStockEffect,
  applyExplicitEffect,
} = require('./inventory-posting.service');
const { ValuedKardexService } = require('./valued-kardex.service');
const { exactAdd, exactSubtract, exactCompare } = require('../helpers/number-formatter');

const valuedKardex = new ValuedKardexService();
const receptionSourceId = (transfer) => transfer.reception_attempt_key && !String(transfer.reception_attempt_key).startsWith('legacy-')
  ? `${transfer.id}:R:${transfer.reception_attempt_key}`
  : transfer.id;

const incrementStock = async ({ productId, sucursalId, storageId, quantity, transaction, valuation = null }) => {
  const result = await applyDerivedStockEffect({ productId, sucursalId, storageId, quantity, transaction });
  if (valuation) await valuedKardex.recordMovement({
    sourceType: 'TRANSFER_RECEIVED', sourceId: valuation?.sourceId, id_product: productId, id_sucursal: sucursalId, id_storage: storageId,
    direction: 'INPUT', quantity, unitCost: valuation.unitCost, transaction, ...valuation,
  });
  return result.stock;
};

const createMovement = async ({ type, date, details, quantity, cost, productId, userId, sucursalId, storageId, registryNumber, sourceId, sourceDetailId, effectType, transaction }) => {
  const result = await applyExplicitEffect({
    direction: type, date, details, quantity, cost, productId, actorUserId: userId,
    sucursalId, storageId, registryNumber, sourceType: 'TRANSFER_RECEPTION', sourceId,
    sourceDetailId, effectType, idempotencyKey: `TRANSFER_RECEPTION:${sourceId}:${sourceDetailId || productId}:${effectType}`,
    transaction,
  });
  await valuedKardex.recordMovement({
    sourceType: 'TRANSFER_RECEIVED', sourceId, sourceDetailId, effectType,
    id_product: productId, id_sucursal: sucursalId, id_storage: storageId, id_user: userId,
    direction: type, quantity, unitCost: cost, movementDate: date,
    allowUnvalued: type === 'INPUT' && (cost === null || cost === undefined), transaction,
  });
  return result.movement;
};

// Los efectos físicos son idénticos con o sin revisión. Solo el controlador crea notas.
const applyAcceptedReceipt = async (args) => {
  const { detail, quantityReceived } = args;
  const direction = exactCompare(quantityReceived, detail.quantity);
  if (direction > 0) return [(await applyBlockedExcessReceipt(args)).excessMovement];
  if (direction < 0) {
    const result = await applyBlockedShortageReceipt({ ...args, shortageDetails: [{ detail, quantityReceived }] });
    return [result.shortageMovement];
  }
  await applyPhysicallyReceivedReceipt(args);
  return [];
};

const applyPhysicallyReceivedReceipt = async ({ transfer, detail, quantityReceived, userId, transaction }) => {
  if (exactCompare(quantityReceived, 0) <= 0) return null;
  const location = { sucursalId: transfer.id_sucursal_received, storageId: transfer.id_storage_received };
  return incrementStock({
    productId: detail.id_product,
    ...location,
    quantity: quantityReceived,
    transaction,
    valuation: {
      sourceId: receptionSourceId(transfer),
      sourceDetailId: detail.id,
      effectType: 'BASE_RECEIPT',
      id_user: userId,
      unitCost: detail.cost,
      movementDate: transfer.date_received,
    },
  });
};

const applyBlockedShortageReceipt = async ({ transfer, shortageDetails, mermaProduct, userId, transaction }) => {
  if (!mermaProduct) {
    throw Object.assign(new Error('Debe seleccionar un producto activo de la categoría de diferencias.'), { statusCode: 422 });
  }
  const location = { sucursalId: transfer.id_sucursal_received, storageId: transfer.id_storage_received };

  for (const { detail, quantityReceived } of shortageDetails) {
    await applyPhysicallyReceivedReceipt({ transfer, detail, quantityReceived, userId, transaction });
  }

  const totalShortage = shortageDetails.reduce((sum, { detail, quantityReceived }) => (
    exactAdd(sum, exactSubtract(detail.quantity, quantityReceived))
  ), 0);

  const shortageMovement = await createMovement({
    type: 'INPUT',
    date: transfer.date_received,
    details: `MERMA TRASPASO #${transfer.cod}`,
    quantity: totalShortage,
    cost: null,
    productId: mermaProduct.id,
    userId,
    ...location,
    registryNumber: transfer.registry_number,
    sourceId: receptionSourceId(transfer),
    sourceDetailId: shortageDetails.map(({ detail }) => detail.id).sort((a, b) => a - b).join(','),
    effectType: 'SHORTAGE',
    transaction,
  });

  return { shortageMovement, totalShortage };
};

const applyBlockedExcessReceipt = async ({ transfer, detail, quantityReceived, userId, transaction }) => {
  const location = { sucursalId: transfer.id_sucursal_received, storageId: transfer.id_storage_received };
  const sent = detail.quantity;
  const excess = exactSubtract(quantityReceived, sent);

  await applyPhysicallyReceivedReceipt({ transfer, detail, quantityReceived: sent, userId, transaction });

  let excessMovement = null;
  if (exactCompare(excess, 0) > 0) {
    excessMovement = await createMovement({
      type: 'INPUT',
      date: transfer.date_received,
      details: `EXCEDENTE TRASPASO #${transfer.cod}`,
      quantity: excess,
      cost: detail.cost,
      productId: detail.id_product,
      userId,
      ...location,
      registryNumber: transfer.registry_number,
      sourceId: receptionSourceId(transfer),
      sourceDetailId: detail.id,
      effectType: 'SURPLUS',
      transaction,
    });
  }

  return { excessMovement, excess };
};

module.exports = {
  applyAcceptedReceipt,
  applyPhysicallyReceivedReceipt,
  applyBlockedShortageReceipt,
  applyBlockedExcessReceipt,
  incrementStock,
};
