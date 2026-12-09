const { Router } = require('express');
const { validarJWT } = require('../middlewares/validators/validar-jwt');
const toUpperCaseConvert = require('../middlewares/touppercase-convert');
const { getInputsPaginate, newInput, anularInput, previewAnularInput, updateInput, getInputFindOne, getOperationalDate, uploadFileVoucher } = require('../controllers/input.controller');
const { getValidateCreate, validateIdInput, getValidateUpdate } = require('../middlewares/validators/input');
const { generatePdfReports, generateExcelReports, generatePdfDetailsReports, generateExcelDetailsReports, printInputVoucher, generatePdfDetailsCPPReports } = require('../controllers/reports/input.controller');
const { getPurchaseReport, generatePurchaseReportExcel, generatePurchaseReportPdf, generatePurchaseReportDetailsPdf, generatePurchaseReportDetailsPdfCpp, generatePurchaseReportExcelDetails } = require('../controllers/purchase-report.controller');
const expressfileUpload = require('express-fileupload');
const { filesExist, filesValidateSize } = require('../middlewares/validators/validar-files');
const { PRODUCT_ACCESS_CONTEXTS } = require('../constants/product-category-access');
const { authorizeProductCategoryAccess, detailProductIds } = require('../middlewares/authorize-product-category-access');
const { authorizeModulePermission } = require('../middlewares/authorize-module-permission');
const { validatePurchaseCommandRequest } = require('../middlewares/validate-purchase-command');
const { restrictReportBranches, authorizeReportRecordBranch } = require('../middlewares/authorize-report-branch-scope');
const { Input } = require('../database/config');

const router = Router();
const { exportPurchaseProviderDetails } = require('../controllers/reports/purchase-provider-details.controller');
const { purchaseProviderCatalog } = require('../controllers/purchase-provider-catalog.controller');
router.get('/purchase-report/excel-branch-product-provider', [validarJWT, authorizeModulePermission('REPORTE COMPRAS', 'reports'), restrictReportBranches], exportPurchaseProviderDetails);
router.get('/purchase-report/provider-catalog', [validarJWT, authorizeModulePermission('REPORTE COMPRAS', 'reports')], purchaseProviderCatalog);

router.get('/operational-date', [validarJWT], getOperationalDate);


/**
 * @swagger
 * tags:
 *   name: Inputs
 *   description: Gestión de entradas de material
 */

/**
 * @swagger
 * /input:
 *   get:
 *     summary: Obtener entradas paginadas
 *     tags: [Inputs]
 *     responses:
 *       200:
 *         description: Lista de entradas
 */
router.get('/', [
    validarJWT,
], getInputsPaginate);

router.get('/purchase-report', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], getPurchaseReport);

/**
 * @swagger
 * /input/find/{id_input}:
 *   get:
 *     summary: Obtener entrada por ID
 *     tags: [Inputs]
 *     parameters:
 *       - in: path
 *         name: id_input
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Detalle de entrada
 */
router.get('/find/:id_input', [
    validarJWT,
], getInputFindOne);

/**
 * @swagger
 * /input:
 *   post:
 *     summary: Registrar nueva entrada
 *     tags: [Inputs]
 *     responses:
 *       201:
 *         description: Entrada registrada
 */
router.post('/', [
    validarJWT,
    authorizeModulePermission('COMPRAS', 'create'),
    toUpperCaseConvert,
    getValidateCreate,
    validatePurchaseCommandRequest,
    authorizeProductCategoryAccess({ context: PRODUCT_ACCESS_CONTEXTS.PURCHASES, action: 'create', extractProductIds: detailProductIds('input_details') })
], newInput);

/**
 * @swagger
 * /input/{id_input}:
 *   put:
 *     summary: Actualizar entrada
 *     tags: [Inputs]
 *     parameters:
 *       - in: path
 *         name: id_input
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Entrada actualizada
 */
router.put('/:id_input', [
    validarJWT,
    authorizeModulePermission('COMPRAS', 'update'),
    toUpperCaseConvert,
    getValidateUpdate,
    validatePurchaseCommandRequest,
    authorizeProductCategoryAccess({ context: PRODUCT_ACCESS_CONTEXTS.PURCHASES, action: 'update', extractProductIds: detailProductIds('input_details') }),
], updateInput);

router.put('/upload/voucher', [
    validarJWT,
    expressfileUpload(),
    filesExist,
    filesValidateSize
], uploadFileVoucher);

/**
 * @swagger
 * /input/anular/{id_input}:
 *   delete:
 *     summary: Anular entrada
 *     tags: [Inputs]
 *     parameters:
 *       - in: path
 *         name: id_input
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Entrada anulada
 */
router.get('/anular/:id_input/preview', [
    validarJWT,
    authorizeModulePermission('COMPRAS', 'delete'),
    validateIdInput
], previewAnularInput);

router.delete('/anular/:id_input', [
    validarJWT,
    authorizeModulePermission('COMPRAS', 'delete'),
    validateIdInput
], anularInput)

//** REPORTS */
/**
 * @swagger
 * /input/pdf/voucher/{id_input}:
 *   get:
 *     summary: Imprimir voucher de entrada
 *     tags: [Inputs]
 *     parameters:
 *       - in: path
 *         name: id_input
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Voucher PDF generado
 */
router.get('/pdf/voucher/:id_input', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    validateIdInput,
    authorizeReportRecordBranch(Input, 'id_input'),
], printInputVoucher);

/**
 * @swagger
 * /input/pdf:
 *   get:
 *     summary: Generar reporte PDF de entradas
 *     tags: [Inputs]
 *     responses:
 *       200:
 *         description: Reporte PDF generado
 */
router.get('/pdf', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePdfReports);

/**
 * @swagger
 * /input/pdf/details:
 *   get:
 *     summary: Generar reporte PDF detallado de entradas
 *     tags: [Inputs]
 *     responses:
 *       200:
 *         description: Reporte PDF detallado generado
 */
router.get('/pdf/details', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePdfDetailsReports);

/**
 * @swagger
 * /input/pdf/details/cpp:
 *   get:
 *     summary: Generar reporte PDF detallado CPP de entradas
 *     tags: [Inputs]
 *     responses:
 *       200:
 *         description: Reporte PDF detallado CPP generado
 */
router.get('/pdf/details/cpp', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePdfDetailsCPPReports);

/**
 * @swagger
 * /input/excel:
 *   get:
 *     summary: Generar reporte Excel de entradas
 *     tags: [Inputs]
 *     responses:
 *       200:
 *         description: Reporte Excel generado
 */
router.get('/excel', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generateExcelReports);

router.get('/purchase-report/excel', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePurchaseReportExcel);

router.get('/purchase-report/pdf', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePurchaseReportPdf);

router.get('/purchase-report/pdf/details', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePurchaseReportDetailsPdf);

router.get('/purchase-report/pdf/details/cpp', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePurchaseReportDetailsPdfCpp);

router.get('/purchase-report/excel/details', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePurchaseReportExcelDetails);

router.get('/purchase-report/excel/summary-by-product', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generatePurchaseReportExcelDetails);

/**
 * @swagger
 * /input/excel/details:
 *   get:
 *     summary: Generar reporte Excel detallado de entradas
 *     tags: [Inputs]
 *     responses:
 *       200:
 *         description: Reporte Excel detallado generado
 */
router.get('/excel/details', [
    validarJWT,
    authorizeModulePermission('REPORTE COMPRAS', 'reports'),
    restrictReportBranches,
], generateExcelDetailsReports);


module.exports = router;
