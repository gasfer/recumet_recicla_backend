'use strict';

const isCashPermission = permission => {
  const module = String(permission?.module || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
  return ['CAJA', 'CAJACHICA', 'CAJAMAYOR'].includes(module)
    && permission?.status !== false
    && Boolean(permission?.create);
};

module.exports = { isCashPermission };
