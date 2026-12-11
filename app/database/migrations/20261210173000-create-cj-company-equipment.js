'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('cj_equipos_empresa', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
      name: { allowNull: false, type: Sequelize.STRING(140) },
      asset_type: { allowNull: false, type: Sequelize.STRING(24) },
      code: { allowNull: true, type: Sequelize.STRING(80) },
      description: { allowNull: true, type: Sequelize.TEXT },
      is_active: { allowNull: false, defaultValue: true, type: Sequelize.BOOLEAN },
      created_by: { allowNull: true, type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' },
      createdAt: { allowNull: false, type: Sequelize.DATE },
      updatedAt: { allowNull: false, type: Sequelize.DATE },
    });
    await queryInterface.addIndex('cj_equipos_empresa', ['asset_type', 'name'], { name: 'idx_cj_equipos_empresa_type_name' });
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX uq_cj_equipos_empresa_type_name_code
      ON cj_equipos_empresa (asset_type, lower(name), COALESCE(lower(code), ''));
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE cj_equipos_empresa
      ADD CONSTRAINT ck_cj_equipos_empresa_asset_type
      CHECK (asset_type IN ('VEHICULO', 'MAQUINARIA', 'MONTACARGAS', 'HERRAMIENTA'));
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS uq_cj_equipos_empresa_type_name_code;');
    await queryInterface.dropTable('cj_equipos_empresa');
  },
};
