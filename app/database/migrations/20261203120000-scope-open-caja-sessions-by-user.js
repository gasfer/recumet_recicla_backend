'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS uq_caja_smalls_one_open_per_branch_type;
      DROP INDEX IF EXISTS uq_caja_smalls_one_open_per_branch;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_smalls_one_open_per_user_branch_type
        ON caja_smalls (id_sucursal, id_user, cashbox_type)
        WHERE session_state = 'OPEN' AND id_user IS NOT NULL;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM caja_smalls
          WHERE session_state = 'OPEN'
          GROUP BY id_sucursal, cashbox_type
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION 'No se puede revertir: hay varias sesiones abiertas por sucursal y tipo.';
        END IF;
      END $$;
      DROP INDEX IF EXISTS uq_caja_smalls_one_open_per_user_branch_type;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_smalls_one_open_per_branch_type
        ON caja_smalls (id_sucursal, cashbox_type) WHERE session_state = 'OPEN';
    `);
  },
};
