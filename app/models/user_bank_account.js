'use strict';
const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class UserBankAccount extends Model {
    static associate(models) {
      UserBankAccount.belongsTo(models.User, { as: 'user', foreignKey: 'id_user' });
      UserBankAccount.belongsTo(models.Bank, { as: 'bank', foreignKey: 'id_bank' });
    }
  }

  UserBankAccount.init({
    id_user: DataTypes.INTEGER,
    id_bank: DataTypes.INTEGER,
    account_number: DataTypes.STRING,
    is_primary: DataTypes.BOOLEAN,
    status: DataTypes.BOOLEAN,
  }, {
    sequelize,
    modelName: 'UserBankAccount',
    tableName: 'user_bank_accounts',
  });

  return UserBankAccount;
};
