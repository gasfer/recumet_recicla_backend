'use strict';
module.exports = {
  async up({ sequelize }) {
    await sequelize.transaction(async transaction => {
      await sequelize.query(`INSERT INTO transfer_tolerance_rules (shortage,surplus,minimum)
        SELECT 1,1,0 WHERE NOT EXISTS (SELECT 1 FROM transfer_tolerance_rules WHERE id_product IS NULL AND id_category IS NULL AND id_unit IS NULL)
        ON CONFLICT DO NOTHING`, {transaction});
      await sequelize.query(`INSERT INTO assign_permissions (id_user,module,view,"create","update","delete",reports,status,"createdAt","updatedAt")
        SELECT DISTINCT p.id_user,'REPORTE MERMAS RECEPCION',true,false,false,false,true,true,NOW(),NOW()
        FROM assign_permissions p WHERE p.module='RECEPCIONES' AND p.status=true AND p.reports=true
          AND NOT EXISTS (SELECT 1 FROM assign_permissions existing WHERE existing.id_user=p.id_user AND existing.module='REPORTE MERMAS RECEPCION')`, {transaction});
    });
  },
  async down() { /* Conservar configuración y permisos operativos al revertir. */ },
};
