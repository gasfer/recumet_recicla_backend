'use strict';

const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class UserSession extends Model {
    static associate(models) {
      UserSession.belongsTo(models.User, { as: 'user', foreignKey: 'id_user' });
    }
  }

  UserSession.init({
    id_user: DataTypes.INTEGER,
    session_id: DataTypes.UUID,
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    device_name: DataTypes.STRING,
    user_agent: DataTypes.TEXT,
    ip_address: DataTypes.STRING,
    id_sucursal: DataTypes.INTEGER,
    started_at: DataTypes.DATE,
    last_activity_at: DataTypes.DATE,
    ended_at: DataTypes.DATE,
    end_reason: DataTypes.STRING,
  }, {
    sequelize,
    modelName: 'UserSession',
    tableName: 'user_sessions',
  });

  return UserSession;
};
