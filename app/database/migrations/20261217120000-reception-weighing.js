'use strict';

module.exports = {
  async up({ sequelize }) {
    await sequelize.transaction(async transaction => {
      await sequelize.query(`
        ALTER TABLE transfers ADD COLUMN weighing jsonb;
        ALTER TABLE details_transfers ADD COLUMN receipt_rule jsonb;
        CREATE TABLE transfer_tolerance_rules (
          id serial PRIMARY KEY,
          id_product integer REFERENCES products(id),
          id_category integer REFERENCES categories(id),
          id_unit integer REFERENCES units(id),
          shortage numeric(8,4) NOT NULL CHECK (shortage BETWEEN 0 AND 100),
          surplus numeric(8,4) NOT NULL CHECK (surplus BETWEEN 0 AND 100),
          minimum numeric(18,6) NOT NULL DEFAULT 0 CHECK (minimum >= 0),
          maximum numeric(18,6) CHECK (maximum >= minimum),
          CHECK (id_category IS NULL OR id_product IS NULL),
          CHECK (id_unit IS NOT NULL OR (minimum = 0 AND maximum IS NULL))
        );
        CREATE UNIQUE INDEX transfer_rule_scope ON transfer_tolerance_rules
          (coalesce(id_product,0),coalesce(id_category,0),coalesce(id_unit,0));
        CREATE TABLE transfer_weighing_history (
          id bigserial PRIMARY KEY, id_transfer integer NOT NULL REFERENCES transfers(id),
          actor integer NOT NULL, action text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
          snapshot jsonb NOT NULL
        );
        CREATE INDEX weighing_by_transfer ON transfer_weighing_history(id_transfer,id);
        CREATE INDEX reception_month ON transfers(id_sucursal_received,date_received) WHERE status='RECEIVED';
      `, { transaction });
    });
  },
  async down({ sequelize }) {
    await sequelize.query(`
      DROP INDEX reception_month;
      DROP TABLE transfer_weighing_history, transfer_tolerance_rules;
      ALTER TABLE details_transfers DROP COLUMN receipt_rule;
      ALTER TABLE transfers DROP COLUMN weighing;
    `);
  },
};
