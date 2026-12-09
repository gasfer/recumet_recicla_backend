'use strict';

const { Op } = require('sequelize');

const TRANSFER_MERMA_CATEGORY_ID = 22;
const TRANSFER_MERMA_CATEGORY_NAMES = Object.freeze([
  'MERMAS',
  'MERMAS (DIFERENCIA DE BALANZAS)',
]);

const transferMermaCategoryWhere = () => ({
  status: true,
  [Op.or]: [
    { id: TRANSFER_MERMA_CATEGORY_ID },
    { name: { [Op.in]: TRANSFER_MERMA_CATEGORY_NAMES } },
  ],
});

const isTransferMermaCategory = (category) => {
  if (!category || category.status === false) return false;
  return Number(category.id) === TRANSFER_MERMA_CATEGORY_ID
    || TRANSFER_MERMA_CATEGORY_NAMES.includes(String(category.name || '').trim().toUpperCase());
};

module.exports = {
  TRANSFER_MERMA_CATEGORY_ID,
  TRANSFER_MERMA_CATEGORY_NAMES,
  transferMermaCategoryWhere,
  isTransferMermaCategory,
};
