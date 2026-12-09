'use strict';

const parseBranchIds = value => {
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap(item => String(item ?? '').split(','))
    .map(item => item.trim())
    .filter(Boolean)
    .map(item => /^\d+$/.test(item) ? Number(item) : NaN);
};

const errorResponse = (res, status, message) => res.status(status).json({
  ok: false,
  errors: [{ msg: message }],
});

/** Limit report query filters to the current user's active branch assignments. */
const restrictReportBranches = (req, res, next) => {
  const role = req.userAuth?.role;
  if (['ADMINISTRADOR', 'DESARROLLADOR'].includes(role)) return next();

  const assignedIds = [...new Set((req.userAuth?.assign_sucursales || [])
    .filter(assignment => assignment?.status !== false)
    .map(assignment => Number(assignment?.id_sucursal))
    .filter(id => Number.isInteger(id) && id > 0))];
  if (!assignedIds.length) return errorResponse(res, 403, 'No tienes sucursales asignadas para consultar este reporte.');

  const query = req.query || {};
  const requestedValues = [query.id_sucursal, query.id_sucursales]
    .filter(value => value !== undefined && value !== null && value !== '');
  let selectedIds = requestedValues.flatMap(parseBranchIds);
  if (selectedIds.some(id => !Number.isInteger(id) || id <= 0)) {
    return errorResponse(res, 400, 'El filtro de sucursal no es válido.');
  }
  if (selectedIds.some(id => !assignedIds.includes(id))) {
    return errorResponse(res, 403, 'No tienes permiso para exportar información de una sucursal no asignada.');
  }
  if (!selectedIds.length) selectedIds = assignedIds;
  selectedIds = [...new Set(selectedIds)];

  // Both single- and multi-branch report controllers consume these fields.
  req.query = { ...query, id_sucursal: selectedIds, id_sucursales: selectedIds };
  return next();
};

/** Check a voucher's owning branch before the report controller loads its details. */
const authorizeReportRecordBranch = (model, paramName) => async (req, res, next) => {
  if (['ADMINISTRADOR', 'DESARROLLADOR'].includes(req.userAuth?.role)) return next();
  const id = Number(req.params?.[paramName]);
  if (!Number.isInteger(id) || id <= 0) return errorResponse(res, 400, 'El identificador del comprobante no es válido.');

  try {
    const record = await model.findByPk(id, { attributes: ['id', 'id_sucursal'] });
    if (!record) return errorResponse(res, 404, 'No se encontró el comprobante solicitado.');
    const branchId = Number(record.id_sucursal);
    const assigned = (req.userAuth?.assign_sucursales || []).some(assignment => (
      assignment?.status !== false && Number(assignment?.id_sucursal) === branchId
    ));
    if (!assigned) return errorResponse(res, 403, 'No tienes permiso para exportar comprobantes de una sucursal no asignada.');
    return next();
  } catch (error) {
    return errorResponse(res, 500, 'No se pudo validar el acceso al comprobante.');
  }
};

module.exports = { restrictReportBranches, authorizeReportRecordBranch };
