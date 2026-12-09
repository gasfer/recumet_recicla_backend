'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_bank_accounts', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
      id_user: {
        allowNull: false, type: Sequelize.INTEGER,
        references: { model: 'users', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE',
      },
      id_bank: {
        allowNull: false, type: Sequelize.INTEGER,
        references: { model: 'banks', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'RESTRICT',
      },
      account_number: { allowNull: false, type: Sequelize.STRING(64) },
      is_primary: { allowNull: false, type: Sequelize.BOOLEAN, defaultValue: false },
      status: { allowNull: false, type: Sequelize.BOOLEAN, defaultValue: true },
      createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.fn('NOW') },
      updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.fn('NOW') },
    });
    await queryInterface.addIndex('user_bank_accounts', ['id_user', 'id_bank', 'account_number'], {
      unique: true, name: 'uq_user_bank_account_number',
    });
    await queryInterface.addIndex('user_bank_accounts', ['id_user', 'status'], {
      name: 'ix_user_bank_accounts_user_status',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('user_bank_accounts');
  },
};
