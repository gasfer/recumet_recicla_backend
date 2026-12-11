'use strict';

const mapPermissionAssignmentError = error => {
  const databaseError = error?.original || error?.parent || error;
  const databaseCode = databaseError?.code || error?.code;
  const schemaObject = `${databaseError?.table || ''} ${databaseError?.column || ''} ${databaseError?.message || ''}`;

  if (
    (databaseCode === '42703' && /allowed_category_types/i.test(schemaObject))
    || (databaseCode === '42P01' && /assign_permissions/i.test(schemaObject))
  ) {
    return {
      status: 503,
      code: 'PERMISSION_SCHEMA_OUTDATED',
      message: 'La estructura de permisos de la base de datos está desactualizada. Aplique las migraciones pendientes y vuelva a intentar.',
    };
  }

  if (
    databaseCode === '23505'
    && databaseError?.constraint === 'assign_permissions_user_module_unique'
  ) {
    return {
      status: 409,
      code: 'PERMISSION_ASSIGNMENT_CONFLICT',
      message: 'El permiso de este módulo cambió al mismo tiempo. Actualice la lista de usuarios e intente nuevamente.',
    };
  }

  if (error?.statusCode) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
    };
  }

  return {
    status: 500,
    code: undefined,
    message: 'Ocurrió un imprevisto interno al asignar permisos. Revise el registro del servidor.',
  };
};

const getSafePermissionAssignmentLog = error => {
  const databaseError = error?.original || error?.parent || error;
  return {
    name: error?.name,
    code: databaseError?.code || error?.code,
    table: databaseError?.table,
    column: databaseError?.column,
    constraint: databaseError?.constraint,
  };
};

module.exports = { mapPermissionAssignmentError, getSafePermissionAssignmentLog };
