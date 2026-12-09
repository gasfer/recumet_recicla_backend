'use strict';

const { Op } = require('sequelize');
const { User, Sucursal, assignPermission, assignSucursales } = require('../database/config');

const CASH_PERMISSION_MODULES = ['CAJA', 'CAJA_CHICA', 'CAJA CHICA', 'CAJACHICA'];

const isCashPermission = permission => {
  const module = String(permission?.module || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
  return ['CAJA', 'CAJACHICA'].includes(module)
    && permission?.status !== false
    && Boolean(permission?.create);
};

const assertNoCajaOperatorAssignedToBranches = async ({
  userId,
  userRole,
  branchIds,
  willOperateCaja,
  transaction,
}) => {
  const uniqueBranchIds = [...new Set((branchIds || []).map(Number).filter(Number.isFinite))];
  if (!uniqueBranchIds.length || !willOperateCaja || userRole === 'ADMINISTRADOR') return;

  await Sucursal.findAll({
    where: { id: { [Op.in]: uniqueBranchIds } },
    attributes: ['id'],
    order: [['id', 'ASC']],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  const [permissionRows, roleRows, branchAssignments, branches] = await Promise.all([
    assignPermission.findAll({
      where: { module: { [Op.in]: CASH_PERMISSION_MODULES }, status: true, create: true },
      attributes: ['id_user'], transaction,
    }),
    User.findAll({
      where: { role: 'LIQUIDACION_CAJA', status: true },
      attributes: ['id'], transaction,
    }),
    assignSucursales.findAll({
      where: {
        id_sucursal: { [Op.in]: uniqueBranchIds },
        id_user: { [Op.ne]: userId },
        status: true,
      },
      attributes: ['id_user', 'id_sucursal'], transaction,
    }),
    Sucursal.findAll({ where: { id: { [Op.in]: uniqueBranchIds } }, attributes: ['id', 'name'], transaction }),
  ]);

  const cajaUserIds = new Set([
    ...permissionRows.map(row => Number(row.id_user)),
    ...roleRows.map(row => Number(row.id)),
  ]);
  const conflict = branchAssignments.find(assignment => cajaUserIds.has(Number(assignment.id_user)));
  if (!conflict) return;

  const branchName = branches.find(branch => Number(branch.id) === Number(conflict.id_sucursal))?.name || `#${conflict.id_sucursal}`;
  const error = new Error(`La sucursal ${branchName} ya tiene asignado un usuario para operar Caja. Retira esa asignación antes de asignar otro.`);
  error.statusCode = 409;
  error.code = 'CASHBOX_OPERATOR_ALREADY_ASSIGNED';
  throw error;
};

const hasCajaOperatorAccess = async (user, transaction) => {
  if (user?.role === 'ADMINISTRADOR' || user?.role === 'LIQUIDACION_CAJA') return true;
  const permission = await assignPermission.findOne({
    where: { id_user: user.id, module: { [Op.in]: CASH_PERMISSION_MODULES }, status: true, create: true },
    attributes: ['id'], transaction,
  });
  return Boolean(permission);
};

module.exports = { assertNoCajaOperatorAssignedToBranches, hasCajaOperatorAccess, isCashPermission };
