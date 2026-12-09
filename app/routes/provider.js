const { Router } = require('express');
const { Op, QueryTypes } = require('sequelize');
const db = require('../database/config');
const { validarJWT } = require('../middlewares/validators/validar-jwt');
const toUpperCaseConvert = require('../middlewares/touppercase-convert');
const { getProviderPaginate, newProvider, updateProvider, acquireProviderEditLock, releaseProviderEditLock, activeInactiveProvider, getAllSectorProvider, newSectorProvider, deleteSectorProvider, getProviderByProductPaginate, getAllTypesProvider, getProviderAutocomplete, getPurchaseProviderAutocomplete, preRegisterProvider, checkDuplicateProvider, getProviderCommercialDetails, commercialValidationProvider, saveProviderDetail, deleteProviderDetail, resolveGoogleMapsLink, getProviderFrequencyAnalysis } = require('../controllers/provider.controller');
const { getValidateCreate, getValidatePreRegister, getValidateUpdate, validateDelete, getValidateCreateSector, validateDeleteSector } = require('../middlewares/validators/provider');
const { generateExcelProviders } = require('../controllers/reports/providers.controller');

const router = Router();
const expressfileUpload = require('express-fileupload');
const { uploadCertificate } = require('../controllers/provider-certificate.controller');
const { authorizeProviderAccess } = require('../middlewares/authorize-provider-access');
const { authorizeCommercialProviderClassification } = require('../middlewares/authorize-commercial-provider-classification');
const { authorizeModulePermission } = require('../middlewares/authorize-module-permission');
const management = require('../controllers/provider-management.controller');
const drafts = require('../controllers/provider-draft.controller');
const { getProviderPurchases } = require('../controllers/provider-purchase-history.controller');
const draftPermission = (req, res, next) => authorizeProviderAccess(req.params.key === 'new' || req.params.key?.endsWith('-newbranch') ? 'create' : 'update')(req, res, next);
const preventConflictingProviderEdit = async (req, res, next) => {
    try {
        const locks = await db.sequelize.query(
            'SELECT user_name FROM provider_edit_locks WHERE provider_id = :providerId AND expires_at > NOW() AND user_id <> :userId',
            { replacements: { providerId: Number(req.params.id), userId: Number(req.userAuth?.id) }, type: QueryTypes.SELECT },
        );
        if (locks.length) return res.status(409).json({ ok: false, errors: [{ msg: `Proveedor en edición por ${locks[0].user_name}.` }] });
        return next();
    } catch (error) {
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo verificar el bloqueo de edición del proveedor.' }] });
    }
};
router.get('/drafts/:key', [validarJWT, draftPermission], drafts.read);
router.put('/drafts/:key', [validarJWT, draftPermission], drafts.save);
router.delete('/drafts/:key', [validarJWT, draftPermission], drafts.remove);
const { validateSheet, createRegistrationHtmlPdf } = require('../services/provider-registration-pdf');

router.post('/registration-sheet', [validarJWT, authorizeProviderAccess('view')], async (req, res) => {
    if (!validateSheet(req.body)) return res.status(400).json({ ok: false, msg: 'La ficha de registro no es válida.' });
    try {
        const companyId = Number(req.decimalPolicy?.companyId);
        const [company, selectedBranch, headquarters] = await Promise.all([
            db.Company.findOne({ where: { id: companyId, status: true }, attributes: ['nit', 'cellphone', 'email'], raw: true }),
            Number.isInteger(Number(req.body.id_sucursal)) && Number(req.body.id_sucursal) > 0
                ? db.Sucursal.findOne({ where: { id: Number(req.body.id_sucursal), id_company: companyId, status: true }, attributes: ['name', 'city', 'cellphone', 'email'], raw: true })
                : Promise.resolve(null),
            db.Sucursal.findOne({
                where: { id_company: companyId, status: true, name: { [Op.iLike]: '%CASA MATRIZ%' } },
                attributes: ['name', 'city', 'cellphone', 'email'], raw: true,
            }),
        ]);
        const branch = selectedBranch || headquarters || await db.Sucursal.findOne({
            where: { id_company: companyId, status: true }, attributes: ['name', 'city', 'cellphone', 'email'], order: [['id', 'ASC']], raw: true,
        });
        const companyHeader = {
            branchName: branch?.name || 'CASA MATRIZ', city: branch?.city,
            nit: company?.nit, phone: branch?.cellphone || company?.cellphone,
            email: branch?.email || company?.email,
        };
        const pdf = await createRegistrationHtmlPdf({ ...req.body, company: companyHeader });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline; filename="ficha-proveedor.pdf"');
        res.setHeader('Cache-Control', 'no-store, private');
        return res.send(pdf);
    } catch (error) {
        console.error('No se pudo generar la ficha PDF:', error.message);
        const isTimeout = /tiempo.*agotado|timeout/i.test(String(error.message || ''));
        return res.status(500).json({
            ok: false,
            msg: isTimeout
                ? 'El servicio PDF agotó el tiempo al preparar la ficha. Revise la conexión del servidor y vuelva a intentar.'
                : 'Falló el generador de PDF al preparar la ficha. Código de diagnóstico: PDF_RENDER_FAILED.',
        });
    }
});


router.get('/management/catalogs', [validarJWT, authorizeProviderAccess('view')], management.catalogs);
router.get('/management', [validarJWT, authorizeProviderAccess('view')], management.search);
router.post('/:id/edit-lock', [validarJWT, authorizeProviderAccess('update')], acquireProviderEditLock);
router.delete('/:id/edit-lock', [validarJWT, authorizeProviderAccess('update')], releaseProviderEditLock);
router.get('/:id/purchases', [validarJWT, authorizeProviderAccess('view')], getProviderPurchases);


/**
 * @swagger
 * tags:
 *   name: Providers
 *   description: Gestión de proveedores
 */

/**
 * @swagger
 * /provider:
 *   get:
 *     summary: Obtener proveedores paginados
 *     tags: [Providers]
 *     responses:
 *       200:
 *         description: Lista de proveedores
 */
router.get('/', [
    validarJWT,
    authorizeProviderAccess('view'),
], getProviderPaginate);

router.get('/autocomplete', [
    validarJWT,
], getProviderAutocomplete);

router.get('/purchase-autocomplete', [validarJWT], getPurchaseProviderAutocomplete);

router.get('/check-duplicate', [
    validarJWT,
], checkDuplicateProvider);

router.get('/resolve-map-link', [validarJWT], resolveGoogleMapsLink);

router.post('/pre-register', [
    validarJWT,
    authorizeProviderAccess('create'),
    toUpperCaseConvert,
    getValidatePreRegister,
], preRegisterProvider);

router.get('/:id/commercial-details', [
    validarJWT,
], getProviderCommercialDetails);

router.get('/:id/frequency-analysis', [
    validarJWT,
], getProviderFrequencyAnalysis);

router.post('/:id/certificate', [validarJWT, authorizeProviderAccess('update'), expressfileUpload({ limits: { fileSize: 8 * 1024 * 1024 }, abortOnLimit: true })], uploadCertificate);

router.put('/:id/commercial-validation', [
    validarJWT,
    authorizeProviderAccess('update'),
    preventConflictingProviderEdit,
    authorizeCommercialProviderClassification,
    toUpperCaseConvert,
], commercialValidationProvider);

for (const detail of ['branches', 'contacts', 'bank-accounts', 'materials']) {
    const kind = detail === 'bank-accounts' ? 'bankAccounts' : detail;
    router.post(`/:id/${detail}`, [validarJWT, authorizeProviderAccess('update'), preventConflictingProviderEdit, toUpperCaseConvert], saveProviderDetail(kind));
    router.put(`/:id/${detail}/:detailId`, [validarJWT, authorizeProviderAccess('update'), preventConflictingProviderEdit, toUpperCaseConvert], saveProviderDetail(kind));
    router.delete(`/:id/${detail}/:detailId`, [validarJWT, authorizeProviderAccess('update'), preventConflictingProviderEdit], deleteProviderDetail(kind));
}


/**
 * @swagger
 * /provider/product:
 *   get:
 *     summary: Obtener proveedores por producto
 *     tags: [Providers]
 *     responses:
 *       200:
 *         description: Lista de proveedores
 */
router.get('/product', [
    validarJWT,
], getProviderByProductPaginate);

/**
 * @swagger
 * /provider:
 *   post:
 *     summary: Crear nuevo proveedor
 *     tags: [Providers]
 *     responses:
 *       201:
 *         description: Proveedor creado
 */
router.post('/', [
    validarJWT,
    authorizeProviderAccess('create'),
    toUpperCaseConvert,
    getValidateCreate
], newProvider);

/**
 * @swagger
 * /provider/{id}:
 *   put:
 *     summary: Actualizar proveedor
 *     tags: [Providers]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Proveedor actualizado
 */
router.put('/:id', [
    validarJWT,
    authorizeProviderAccess('update'),
    preventConflictingProviderEdit,
    toUpperCaseConvert,
    getValidateUpdate
], updateProvider);

/**
 * @swagger
 * /provider/destroyAndActive/{id}:
 *   put:
 *     summary: Activar/Desactivar proveedor
 *     tags: [Providers]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Estado del proveedor actualizado
 */
router.put('/destroyAndActive/:id', [
    validarJWT,
    authorizeProviderAccess('delete'),
    validateDelete
], activeInactiveProvider);

/**
 * @swagger
 * /provider/sectors:
 *   get:
 *     summary: Obtener sectores de proveedores
 *     tags: [Providers]
 *     responses:
 *       200:
 *         description: Lista de sectores
 */
router.get('/sectors', [
    validarJWT,
], getAllSectorProvider);

/**
 * @swagger
 * /provider/sector:
 *   post:
 *     summary: Crear nuevo sector
 *     tags: [Providers]
 *     responses:
 *       201:
 *         description: Sector creado
 */
router.post('/sector', [
    validarJWT,
    toUpperCaseConvert,
    getValidateCreateSector
], newSectorProvider);

/**
 * @swagger
 * /provider/sector/destroy/{id}:
 *   delete:
 *     summary: Eliminar sector
 *     tags: [Providers]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Sector eliminado
 */
router.delete('/sector/destroy/:id', [
    validarJWT,
    validateDeleteSector
], deleteSectorProvider);

/**
 * @swagger
 * /provider/types:
 *   get:
 *     summary: Obtener tipos de proveedores
 *     tags: [Providers]
 *     responses:
 *       200:
 *         description: Lista de tipos
 */
router.get('/types', [
    validarJWT,
], getAllTypesProvider);

//reports
router.get('/excel', [
    validarJWT,
], generateExcelProviders);

module.exports = router;
