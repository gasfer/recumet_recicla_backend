'use strict';

const categories = [
  ['OPERACION_PLANTA', 'Materiales, consumibles y operación diaria de limpieza, clasificación y empaque.'],
  ['TRANSPORTE_LOGISTICA', 'Fletes, transporte propio o tercerizado, combustible y logística local, nacional y de exportación.'],
  ['MANTENIMIENTO_INFRAESTRUCTURA', 'Mantenimiento de planta, equipos, vehículos, maquinaria e instalaciones.'],
  ['REPUESTOS_VEHICULOS', 'Repuestos, neumáticos y reparaciones para vehículos de la empresa.'],
  ['REPUESTOS_MAQUINARIA', 'Repuestos y reparaciones para maquinaria de producción y carga.'],
  ['LUBRICANTES', 'Combustibles, aceites y lubricantes para flota y maquinaria.'],
  ['PERSONAL_Y_CARGAS', 'Alimentación, viáticos, personal eventual y cargas laborales.'],
  ['SERVICIOS_BASICOS', 'Electricidad, agua, internet y telefonía de la operación.'],
  ['SERV_TECNICOS', 'Servicios técnicos, calibración, aduana y exportación.'],
  ['GASTOS_ADMIN', 'Papelería, suministros, software y gastos administrativos.'],
  ['IMPUESTOS_TASAS', 'Impuestos nacionales, tasas municipales, aduana, licencias y permisos.'],
  ['OTROS_GASTOS', 'Gastos que no correspondan a otra clasificación.'],
  ['COMPRA_MAQUINARIA', 'Compra de maquinaria de proceso, limpieza, trituración y empaque.'],
  ['COMPRA_VEHICULO', 'Compra de camiones, camionetas y otros vehículos propios.'],
  ['EQUIPOS_CARGA', 'Montacargas, grúas, equipos de izaje y manipulación de cargas.'],
  ['HERRAMIENTAS', 'Herramientas industriales y equipos de taller.'],
  ['INFRAESTRUCTURA', 'Construcción, adecuación e instalaciones de planta.'],
  ['TECNOLOGIA_COMUNICACIONES', 'Computación, comunicaciones y equipos tecnológicos.'],
  ['MUEBLES_EQUIPOS', 'Mobiliario y equipos de oficina o planta.'],
];

module.exports = {
  async up(queryInterface) {
    const values = categories.flatMap(([name, description]) => ['CHICA', 'MAYOR'].map(cashboxType =>
      `('${name}', '${description.replace(/'/g, "''")}', TRUE, '${cashboxType}', NOW(), NOW())`));
    await queryInterface.sequelize.query(`
      INSERT INTO cj_categoria_gasto (name, description, is_active, cashbox_type, "createdAt", "updatedAt")
      VALUES ${values.join(',\n')}
      ON CONFLICT (name, cashbox_type) DO NOTHING;
    `);
  },

  async down(queryInterface) {
    const names = categories.map(([name]) => `'${name}'`).join(', ');
    await queryInterface.sequelize.query(`
      DELETE FROM cj_categoria_gasto
      WHERE name IN (${names})
        AND NOT EXISTS (SELECT 1 FROM cj_gastos WHERE cj_gastos.id_categoria = cj_categoria_gasto.id);
    `);
  },
};
