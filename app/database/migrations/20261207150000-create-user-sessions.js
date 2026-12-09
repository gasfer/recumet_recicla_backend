'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_sessions', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
      id_user: {
        allowNull: false, type: Sequelize.INTEGER,
        references: { model: 'users', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE',
      },
      session_id: { allowNull: false, type: Sequelize.UUID, unique: true },
      is_active: { allowNull: false, type: Sequelize.BOOLEAN, defaultValue: true },
      device_name: { type: Sequelize.STRING(160), allowNull: true },
      user_agent: { type: Sequelize.TEXT, allowNull: true },
      ip_address: { type: Sequelize.STRING(64), allowNull: true },
      id_sucursal: { type: Sequelize.INTEGER, allowNull: true },
      started_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.fn('NOW') },
      last_activity_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.fn('NOW') },
      ended_at: { type: Sequelize.DATE, allowNull: true },
      end_reason: { type: Sequelize.STRING(80), allowNull: true },
      createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.fn('NOW') },
      updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.fn('NOW') },
    });
    const existingIndexes = await queryInterface.showIndex('user_sessions');
    if (!existingIndexes.some((index) => index.name === 'ix_user_sessions_user_active')) {
      await queryInterface.addIndex('user_sessions', ['id_user', 'is_active'], { name: 'ix_user_sessions_user_active' });
    }
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_user_sessions_one_active_per_user
      ON user_sessions (id_user) WHERE is_active = TRUE;
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('user_sessions');
  },
};
