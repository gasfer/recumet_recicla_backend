'use strict';
const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class CjCompanyEquipment extends Model {}
  CjCompanyEquipment.init({
    name: DataTypes.STRING,
    asset_type: DataTypes.STRING,
    code: DataTypes.STRING,
    description: DataTypes.TEXT,
    is_active: DataTypes.BOOLEAN,
    created_by: DataTypes.INTEGER,
  }, { sequelize, modelName: 'CjCompanyEquipment', tableName: 'cj_equipos_empresa' });
  return CjCompanyEquipment;
};
