'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('transfers', 'send_responsible', { type: Sequelize.STRING(160), allowNull: true });
    await queryInterface.addColumn('transfers', 'send_weighing_responsible', { type: Sequelize.STRING(160), allowNull: true });
    await queryInterface.addColumn('transfers', 'received_responsible', { type: Sequelize.STRING(160), allowNull: true });
    await queryInterface.addColumn('transfers', 'received_weighing_responsible', { type: Sequelize.STRING(160), allowNull: true });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('transfers', 'received_weighing_responsible');
    await queryInterface.removeColumn('transfers', 'received_responsible');
    await queryInterface.removeColumn('transfers', 'send_weighing_responsible');
    await queryInterface.removeColumn('transfers', 'send_responsible');
  },
};
