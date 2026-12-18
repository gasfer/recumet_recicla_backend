const { Router } = require('express');
const { validarJWT } = require('../middlewares/validators/validar-jwt');
const toUpperCaseConvert = require('../middlewares/touppercase-convert');
const { getTransfersPaginate, newTransfer, deleteTransfer, receivedTransfer, getTransferFindOne, cancelReception } = require('../controllers/transfers.controller');
const { getValidateCreate, validateIdTransferPending, getValidateReceived, validateIdTransfer, validateReceptionCancellation } = require('../middlewares/validators/transfers');
const { printTransferVoucher, printTransferReceptionVoucher, generatePdfReports, generateExcelReports } = require('../controllers/reports/transfers.controller');
const { PRODUCT_ACCESS_CONTEXTS } = require('../constants/product-category-access');
const { authorizeProductCategoryAccess, detailProductIds } = require('../middlewares/authorize-product-category-access');
const { authorizeTransferCancellation } = require('../middlewares/authorize-transfer-cancellation');

const { authorizeModulePermission } = require('../middlewares/authorize-module-permission');
const { restrictReportBranches } = require('../middlewares/authorize-report-branch-scope');
const { receptionDifferences } = require('../controllers/reports/transfers.controller');
const { toleranceSettings } = require('../services/transfer-reception-tolerance.service');
const router = Router();

router.get('/differences', validarJWT, authorizeModulePermission('REPORTE MERMAS RECEPCION', 'reports'),
    restrictReportBranches, receptionDifferences);
router.route('/tolerances').all(validarJWT).get(toleranceSettings).put(toleranceSettings);


/**
 * @swagger
 * tags:
 *   name: Transfers
 *   description: Gestión de transferencias
 */

/**
 * @swagger
 * /transfers:
 *   get:
 *     summary: Obtener transferencias paginadas
 *     tags: [Transfers]
 *     responses:
 *       200:
 *         description: Lista de transferencias
 */
router.get('/', [
    validarJWT,
], getTransfersPaginate);

/**
 * @swagger
 * /transfers/find/{id_transfer}:
 *   get:
 *     summary: Obtener transferencia por ID
 *     tags: [Transfers]
 *     parameters:
 *       - in: path
 *         name: id_transfer
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Detalle de transferencia
 */
router.get('/find/:id_transfer', [
    validarJWT,
], getTransferFindOne);

/**
 * @swagger
 * /transfers:
 *   post:
 *     summary: Crear nueva transferencia
 *     tags: [Transfers]
 *     responses:
 *       201:
 *         description: Transferencia creada
 */
router.post('/', [
    validarJWT,
    toUpperCaseConvert,
    getValidateCreate,
    authorizeProductCategoryAccess({ context: PRODUCT_ACCESS_CONTEXTS.TRANSFERS, action: 'create', extractProductIds: detailProductIds('transfer_details') })
], newTransfer);

/**
 * @swagger
 * /transfers/received:
 *   put:
 *     summary: Recibir transferencia
 *     tags: [Transfers]
 *     responses:
 *       200:
 *         description: Transferencia recibida
 */
router.put('/received', [
    validarJWT,
    toUpperCaseConvert,
    authorizeModulePermission('RECEPCIONES', 'create'),
    getValidateReceived
], receivedTransfer);

/**
 * @swagger
 * /transfers/destroy/{id_transfer}:
 *   delete:
 *     summary: Eliminar transferencia
 *     tags: [Transfers]
 *     parameters:
 *       - in: path
 *         name: id_transfer
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Transferencia eliminada
 */
router.delete('/destroy/:id_transfer', [
    validarJWT,
    authorizeTransferCancellation,
    validateIdTransferPending
], deleteTransfer)

/**
 * @swagger
 * /transfers/reception/{id_transfer}/cancel:
 *   post:
 *     summary: Anular administrativamente una recepción
 *     tags: [Transfers]
 *     parameters:
 *       - in: path
 *         name: id_transfer
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Recepción anulada
 */
router.post('/reception/:id_transfer/cancel', [
    validarJWT,
    authorizeTransferCancellation,
    validateReceptionCancellation
], cancelReception)

//** REPORTS */
/**
 * @swagger
 * /transfers/pdf/voucher/{id_transfer}:
 *   get:
 *     summary: Imprimir voucher de transferencia
 *     tags: [Transfers]
 *     parameters:
 *       - in: path
 *         name: id_transfer
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Voucher PDF generado
 */
router.get('/pdf/voucher/:id_transfer', [
    validarJWT,
    validateIdTransfer,
], printTransferVoucher);

/**
 * /transfers/pdf/reception-voucher/{id_transfer}:
 *   get:
 *     summary: Imprimir guía de recepción de transferencia
 *     tags: [Transfers]
 */
router.get('/pdf/reception-voucher/:id_transfer', [
    validarJWT,
    validateIdTransfer,
], printTransferReceptionVoucher);

/**
 * @swagger
 * /transfers/pdf:
 *   get:
 *     summary: Generar reporte PDF de transferencias
 *     tags: [Transfers]
 *     responses:
 *       200:
 *         description: Reporte PDF generado
 */
router.get('/pdf', [
    validarJWT,
], generatePdfReports);

/**
 * @swagger
 * /transfers/excel:
 *   get:
 *     summary: Generar reporte Excel de transferencias
 *     tags: [Transfers]
 *     responses:
 *       200:
 *         description: Reporte Excel generado
 */
router.get('/excel', [
    validarJWT,
], generateExcelReports);

module.exports = router;
