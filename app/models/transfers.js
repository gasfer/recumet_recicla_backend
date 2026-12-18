'use strict';
const {
  Model
} = require('sequelize');
const { formattedDecimalSetter } = require('../helpers/number-formatter');
module.exports = (sequelize, DataTypes) => {
  class Transfers extends Model {
    static associate(models) {
      Transfers.belongsTo(models.Sucursal,{as: 'sucursal_send', foreignKey:'id_sucursal_send'});
      Transfers.belongsTo(models.Sucursal,{as: 'sucursal_received', foreignKey:'id_sucursal_received'});
      Transfers.belongsTo(models.Storage, {as: 'storage_send',  foreignKey:'id_storage_send'});
      Transfers.belongsTo(models.Storage, {as: 'storage_received',  foreignKey:'id_storage_received'});
      Transfers.belongsTo(models.User,    {as: 'user_send',     foreignKey:'id_user_send'});
      Transfers.belongsTo(models.User,    {as: 'user_received',     foreignKey:'id_user_received'});
      Transfers.belongsTo(models.User,    {as: 'sendWeighingUser', foreignKey:'id_user_send_weighed'});
      Transfers.belongsTo(models.User,    {as: 'receivedWeighingUser', foreignKey:'id_user_received_weighed'});
      Transfers.hasMany(models.DetailsTransfers,{as: 'detailsTransfers', foreignKey:'id_transfer'});
      Transfers.hasMany(models.TransferReviewNote,{as: 'reviewNotes', foreignKey:'id_transfer'});
      Transfers.hasMany(models.TransferHistoricalDifferenceCompletion,{as: 'historicalDifferenceCompletions', foreignKey:'id_transfer'});
      Transfers.belongsTo(models.Scale,{as: 'scale', foreignKey:'id_scales'});
    }
  }
  Transfers.init({
    cod: DataTypes.STRING,
    date_send: DataTypes.DATE,
    date_received: DataTypes.DATE,
    weighing: DataTypes.JSONB,
    reception_attempt_key: DataTypes.STRING,
    observations_send: DataTypes.TEXT,
    observations_received: DataTypes.TEXT,
    total: {
      type: DataTypes.DECIMAL,
      set(value) {
        this.setDataValue('total', formattedDecimalSetter(value));
      }
    },
    id_sucursal_send: DataTypes.INTEGER,
    id_storage_send: DataTypes.INTEGER,
    id_sucursal_received: DataTypes.INTEGER,
    id_storage_received: DataTypes.INTEGER,
    id_user_send: DataTypes.INTEGER,
    id_user_received: DataTypes.INTEGER,
    send_responsible: DataTypes.STRING(160),
    send_weighing_responsible: DataTypes.STRING(160),
    transport_responsible: DataTypes.STRING(160),
    received_responsible: DataTypes.STRING(160),
    received_weighing_responsible: DataTypes.STRING(160),
    id_user_send_weighed: DataTypes.INTEGER,
    id_user_received_weighed: DataTypes.INTEGER,
    status: DataTypes.STRING,

    type_registry: DataTypes.STRING,
    registry_number: DataTypes.STRING,
    id_scales: DataTypes.INTEGER,
  }, {
    sequelize,
    modelName: 'Transfers',
    tableName: 'transfers',
  });
  return Transfers;
};
