'use strict';
const {
  Model
} = require('sequelize');
const { formattedDecimalSetter, formattedDecimalQuantitySetter } = require('../helpers/number-formatter');
module.exports = (sequelize, DataTypes) => {
  class DetailsTransfers extends Model {
    static associate(models) {
      DetailsTransfers.belongsTo(models.Transfers,{as: 'transfers', foreignKey:'id_transfer'});
      DetailsTransfers.belongsTo(models.Product,{as: 'product', foreignKey:'id_product'});
      DetailsTransfers.hasMany(models.TransferReviewNoteDetail,{as: 'reviewNoteDetails', foreignKey:'id_detail_transfer'});
      DetailsTransfers.hasMany(models.TransferHistoricalDifferenceCompletion,{as: 'historicalDifferenceCompletions', foreignKey:'id_detail_transfer'});
    }
  }
  DetailsTransfers.init({
    quantity: {
      type: DataTypes.DECIMAL,
      set(value) {
        this.setDataValue('quantity', formattedDecimalQuantitySetter(value));
      }
    },
    quantity_received: {
      type: DataTypes.DECIMAL,
      set(value) {
        this.setDataValue('quantity_received', value !== null && value !== undefined ? formattedDecimalQuantitySetter(value) : null);
      }
    },
    accounting_status: {
      type: DataTypes.STRING,
      defaultValue: 'CONTABILIZADO',
    },
    receipt_rule: DataTypes.JSONB,
    tolerance_decision: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    receipt_difference_percentage: {
      type: DataTypes.DECIMAL,
      allowNull: true,
      set(value) {
        this.setDataValue('receipt_difference_percentage', value !== null && value !== undefined ? formattedDecimalQuantitySetter(value) : null);
      },
    },
    accounting_applied_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    cost: {
      type: DataTypes.DECIMAL,
      set(value) {
        this.setDataValue('cost', formattedDecimalSetter(value));
      }
    },
    total: {
      type: DataTypes.DECIMAL,
      set(value) {
        this.setDataValue('total', formattedDecimalSetter(value));
      }
    },
    id_transfer: DataTypes.INTEGER,
    id_product: DataTypes.INTEGER,
    status: DataTypes.BOOLEAN,
    observation: DataTypes.STRING,
  }, {
    sequelize,
    modelName: 'DetailsTransfers',
    tableName: 'details_transfers'
  });
  return DetailsTransfers;
};
