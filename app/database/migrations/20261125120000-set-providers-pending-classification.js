'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.createTable('provider_validation_migration_backup', {
        provider_id: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false },
        id_type_provider: { type: Sequelize.INTEGER, allowNull: true },
        estado_registro: { type: Sequelize.STRING(20), allowNull: true },
      }, { transaction });
      await queryInterface.sequelize.query(`
        INSERT INTO provider_validation_migration_backup (provider_id, id_type_provider, estado_registro)
        SELECT id, id_type_provider, estado_registro FROM providers
      `, { transaction });

      const [types] = await queryInterface.sequelize.query(
        "SELECT id FROM types_provider WHERE code = 'F' AND status = TRUE ORDER BY id LIMIT 1",
        { transaction },
      );
      if (!types.length) throw new Error('No existe el tipo F activo en types_provider.');

      await queryInterface.sequelize.query(`
        UPDATE providers
        SET id_type_provider = :typeId,
            estado_registro = 'PENDIENTE',
            "updatedAt" = NOW()
      `, { replacements: { typeId: types[0].id }, transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.sequelize.query(`
        UPDATE providers p
        SET id_type_provider = b.id_type_provider,
            estado_registro = b.estado_registro,
            "updatedAt" = NOW()
        FROM provider_validation_migration_backup b
        WHERE p.id = b.provider_id
      `, { transaction });
      await queryInterface.dropTable('provider_validation_migration_backup', { transaction });
    });
  },
};
