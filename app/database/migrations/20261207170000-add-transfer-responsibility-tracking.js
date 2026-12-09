'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable('transfers');
    if (!columns.transport_responsible) {
      await queryInterface.addColumn('transfers', 'transport_responsible', {
        type: Sequelize.STRING(160),
        allowNull: true,
      });
    }
    if (!columns.id_user_send_weighed) {
      await queryInterface.addColumn('transfers', 'id_user_send_weighed', {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      });
    }
    if (!columns.id_user_received_weighed) {
      await queryInterface.addColumn('transfers', 'id_user_received_weighed', {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      });
    }
    const indexes = await queryInterface.showIndex('transfers');
    if (!indexes.some((index) => index.name === 'transfers_send_weigher_idx')) {
      await queryInterface.addIndex('transfers', ['id_user_send_weighed'], { name: 'transfers_send_weigher_idx' });
    }
    if (!indexes.some((index) => index.name === 'transfers_received_weigher_idx')) {
      await queryInterface.addIndex('transfers', ['id_user_received_weighed'], { name: 'transfers_received_weigher_idx' });
    }
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('transfers', 'transfers_received_weigher_idx');
    await queryInterface.removeIndex('transfers', 'transfers_send_weigher_idx');
    await queryInterface.removeColumn('transfers', 'id_user_received_weighed');
    await queryInterface.removeColumn('transfers', 'id_user_send_weighed');
    await queryInterface.removeColumn('transfers', 'transport_responsible');
  },
};
