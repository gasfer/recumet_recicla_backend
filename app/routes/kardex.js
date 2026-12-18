const { Router } = require('express');
const { validarJWT } = require('../middlewares/validators/validar-jwt');
const { getKardexPaginate, getDailyKardexPaginate, getKardexFisicoPaginate, getTotalStockRecumet, getStockDiagnosticHandler } = require("../controllers/kardex.controller");
const { generatePdfReports, generateExcelReports, generatePdfReportsKardexFisico, generateExcelReportsKardexFisico, generatePdfReportsExistencia, generateExcelReportsExistencia } = require('../controllers/reports/kardex.controller');
const { generatePdfReportsTotalStock, generateExcelReportsTotalStock, generateExcelConsolidatedReportsTotalStock } = require('../controllers/reports/total-stock-recumet.controller');
const { authorizeStockReconciliation } = require('../middlewares/authorize-stock-reconciliation');
const { authorizeModulePermission } = require('../middlewares/authorize-module-permission');
const { restrictReportBranches } = require('../middlewares/authorize-report-branch-scope');
const { createManualKardexMovement, getManualMovementBalance } = require('../controllers/manual-kardex-movement.controller');

const router = Router();
router.get('/manual-movement/balance', [validarJWT, authorizeModulePermission('MANUAL_KARDEX', 'create')], getManualMovementBalance);
router.post('/manual-movement', [validarJWT, authorizeModulePermission('MANUAL_KARDEX', 'create')], createManualKardexMovement);
const { getStockProviderOptions } = require('../controllers/stock-provider-options.controller');
router.get('/total-stock-recumet/providers', [validarJWT], getStockProviderOptions);
const { exportPurchasesByBranch } = require('../controllers/reports/purchases-by-branch.controller');

router.get('/total-stock-recumet/excel-purchases-by-branch', [validarJWT, authorizeModulePermission('KARDEX', 'reports'), restrictReportBranches], exportPurchasesByBranch);


/**
 * @swagger
 * tags:
 *   name: Kardex
 *   description: Gestión de kardex de inventario
 */

router.get('/diagnostic', [
    validarJWT,
    authorizeStockReconciliation('read'),
], getStockDiagnosticHandler);


/**
 * @swagger
 * /kardex/total-stock-recumet:
 *   get:
 *     summary: Obtener el saldo total físico consolidado de materia prima y productos terminados agrupado por producto
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Lista consolidada de stock por producto
 */
router.get('/total-stock-recumet', [
    validarJWT,
], getTotalStockRecumet);

router.get('/total-stock-recumet/pdf', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generatePdfReportsTotalStock);

router.get('/total-stock-recumet/excel', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generateExcelReportsTotalStock);

router.get('/total-stock-recumet/excel-consolidated', [
    validarJWT,
    authorizeModulePermission('KARDEX', 'reports'),
    restrictReportBranches,
], generateExcelConsolidatedReportsTotalStock);

/**
 * @swagger
 * /kardex:
 *   get:
 *     summary: Obtener kardex paginado
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Lista de movimientos de kardex
 */
router.get('/', [
    validarJWT,
], getKardexPaginate);
router.get('/daily', [validarJWT], getDailyKardexPaginate);

/**
 * @swagger
 * /kardex/fisico:
 *   get:
 *     summary: Obtener kardex físico paginado
 *     tags: [Kardex]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Número de página
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Cantidad de items por página
 *       - in: query
 *         name: category_ids
 *         schema:
 *           type: array
 *           items:
 *             type: integer
 *         style: form
 *         explode: true
 *         description: Lista de IDs de categorías (permite filtro múltiple)
 *       - in: query
 *         name: category_types
 *         schema:
 *           type: string
 *         description: Tipos de categoría (ej. RAW_MATERIAL, FINISHED_PRODUCT)
 *       - in: query
 *         name: field_sort
 *         schema:
 *           type: string
 *         description: Campo por el cual ordenar (ej. product.cod)
 *       - in: query
 *         name: order
 *         schema:
 *           type: string
 *           enum: [ASC, DESC]
 *         description: Orden ascendente o descendente
 *       - in: query
 *         name: type_kardex
 *         schema:
 *           type: string
 *         description: Tipo de kardex
 *       - in: query
 *         name: id_sucursal
 *         schema:
 *           type: integer
 *         description: ID de la sucursal
 *       - in: query
 *         name: id_storage
 *         schema:
 *           type: integer
 *         description: ID del almacén
 *       - in: query
 *         name: id_provider
 *         schema:
 *           type: integer
 *         description: ID del proveedor
 *       - in: query
 *         name: id_product
 *         schema:
 *           type: integer
 *         description: ID del producto
 *       - in: query
 *         name: filterBy
 *         schema:
 *           type: string
 *           enum: [RANGE, DAY, MONTH, YEAR]
 *         description: Tipo de filtro de fecha
 *       - in: query
 *         name: date1
 *         schema:
 *           type: string
 *           format: date
 *         description: Fecha inicio (DD-MM-YYYY)
 *       - in: query
 *         name: date2
 *         schema:
 *           type: string
 *           format: date
 *         description: Fecha fin (DD-MM-YYYY)
 *     responses:
 *       200:
 *         description: Lista de movimientos físicos
 */
router.get('/fisico', [
    validarJWT,
], getKardexFisicoPaginate);

//** REPORTS */
/**
 * @swagger
 * /kardex/pdf:
 *   get:
 *     summary: Generar reporte PDF de kardex
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Reporte PDF generado
 */
router.get('/pdf', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generatePdfReports);

/**
 * @swagger
 * /kardex/pdf/fisico:
 *   get:
 *     summary: Generar reporte PDF de kardex físico
 *     tags: [Kardex]
 *     parameters:
 *       - in: query
 *         name: filterBy
 *         schema:
 *           type: string
 *           enum: [RANGE, DAY, MONTH, YEAR]
 *         description: Tipo de filtro de fecha
 *       - in: query
 *         name: date1
 *         schema:
 *           type: string
 *           format: date
 *         description: Fecha inicio (DD-MM-YYYY)
 *       - in: query
 *         name: date2
 *         schema:
 *           type: string
 *           format: date
 *         description: Fecha fin (DD-MM-YYYY)
 *       - in: query
 *         name: category_ids
 *         schema:
 *           type: array
 *           items:
 *             type: integer
 *         style: form
 *         explode: true
 *         description: Lista de IDs de categorías
 *       - in: query
 *         name: category_types
 *         schema:
 *           type: string
 *         description: Tipos de categoría
 *     responses:
 *       200:
 *         description: Reporte PDF de kardex físico generado
 */
router.get('/pdf/fisico', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generatePdfReportsKardexFisico);

/**
 * @swagger
 * /kardex/pdf/existencia:
 *   get:
 *     summary: Generar reporte PDF de existencias
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Reporte PDF de existencias generado
 */
router.get('/pdf/existencia', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generatePdfReportsExistencia);

/**
 * @swagger
 * /kardex/excel:
 *   get:
 *     summary: Generar reporte Excel de kardex
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Reporte Excel generado
 */
router.get('/excel', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generateExcelReports);

/**
 * @swagger
 * /kardex/excel/fisico:
 *   get:
 *     summary: Generar reporte Excel de kardex físico
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Reporte Excel de kardex físico generado
 */
router.get('/excel/fisico', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generateExcelReportsKardexFisico);

/**
 * @swagger
 * /kardex/excel/existencia:
 *   get:
 *     summary: Generar reporte Excel de existencias
 *     tags: [Kardex]
 *     responses:
 *       200:
 *         description: Reporte Excel de existencias generado
 */
router.get('/excel/existencia', [
    validarJWT,
    authorizeModulePermission('REPORTE KARDEX', 'reports'),
    restrictReportBranches,
], generateExcelReportsExistencia);


module.exports = router;
