'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('provider_edit_locks', {
      provider_id: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false, references: { model: 'providers', key: 'id' }, onDelete: 'CASCADE' },
      user_id: { type: Sequelize.INTEGER, allowNull: false },
      user_name: { type: Sequelize.STRING(180), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });
    await queryInterface.addIndex('provider_edit_locks', ['expires_at']);
  },
  async down(queryInterface) { await queryInterface.dropTable('provider_edit_locks'); },
};
