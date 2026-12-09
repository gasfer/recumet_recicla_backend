const { response, request } = require('express');
const { Provider, Sector, TypesProvider, DetailsInput, ViewProviderTotals, sequelize } = require('../database/config');
const paginate = require('../helpers/paginate');
const { Op, QueryTypes } = require('sequelize');
const providerService = require('../services/provider.service');
const providerFrequencyService = require('../services/provider-frequency.service');
const { PROVIDER_TYPE_CODES } = require('../constants/provider-commercial.constants');

const resolveGoogleMapsLink = async (req = request, res = response) => {
    try {
        const rawUrl = String(req.query.url || '').trim();
        const parsed = new URL(rawUrl);
        const allowedHosts = ['maps.app.goo.gl', 'goo.gl', 'www.google.com', 'google.com', 'maps.google.com'];
        if (!allowedHosts.includes(parsed.hostname.toLowerCase())) {
            return res.status(400).json({ ok: false, errors: [{ msg: 'Solo se permiten enlaces de Google Maps.' }] });
        }
        const abort = new AbortController();
        const timeout = setTimeout(() => abort.abort(), 8000);
        const result = await fetch(parsed.toString(), { redirect: 'follow', signal: abort.signal, headers: { 'User-Agent': 'Mozilla/5.0 RECUMET/1.0' } });
        clearTimeout(timeout);
        const finalUrl = result.url;
        const coordinateMatch = finalUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/)
          || finalUrl.match(/!3d(-?\d+(?:\.\d+)?).*?!4d(-?\d+(?:\.\d+)?)/);
        if (!coordinateMatch) return res.status(422).json({ ok: false, finalUrl, errors: [{ msg: 'Google Maps no entregó coordenadas para este enlace.' }] });
        return res.json({ ok: true, finalUrl, latitude: Number(coordinateMatch[1]), longitude: Number(coordinateMatch[2]) });
    } catch (error) {
        return res.status(422).json({ ok: false, errors: [{ msg: 'No se pudo resolver el enlace corto de Google Maps.' }] });
    }
};

const getProviderPaginate = async (req = request, res = response) => {
    try {
        let {query, page, limit, type, status, orderNew , id_type_provider, estado_registro} = req.query;
        let isSearchPos = type === 'pos' ? true : false;   
        let optionsDb = {
            order: [orderNew],
            where: { 
                [Op.and]: [
                    { status },
                    id_type_provider ? {id_type_provider}: {},
                    estado_registro ? { estado_registro } : {}
                ]
            },
            include: [ { association: 'category'},{ association: 'sector'}, { association: 'type'}]
        };
        if(isSearchPos) type = null;
        if(isSearchPos) optionsDb.where[Op.or] = [
            { full_names: { [Op.iLike]: `%${query}%`}},
            { number_document: { [Op.iLike]: `%${query}%`}},
            { name_contact: { [Op.iLike]: `%${query}%`}},
        ];
        let providers = await paginate(ViewProviderTotals, page, limit, type, query, optionsDb);
        const ids = providers.data.map(provider => Number(provider.id)).filter(Number.isInteger);
        if (ids.length) {
            const locks = await sequelize.query(
                'SELECT provider_id, user_name FROM provider_edit_locks WHERE provider_id IN (:ids) AND expires_at > NOW()',
                { replacements: { ids }, type: QueryTypes.SELECT },
            );
            const byProvider = new Map(locks.map(lock => [Number(lock.provider_id), lock.user_name]));
            providers.data.forEach(provider => {
                provider.setDataValue('editing_user', byProvider.get(Number(provider.id)) || null);
            });
        }
        return res.status(200).json({
            ok: true,
            providers
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const getProviderByProductPaginate = async (req = request, res = response) => {
    try {
        let {query, page, limit, type, orderNew,id_sucursal, id_product} = req.query;
        let optionsDb = {
            order: [orderNew],
            where: {id_product},
            attributes: {exclude:['status','createdAt','updatedAt']},
            include: [ 
                { 
                    association: 'input', 
                    attributes: ['cod','date_voucher','status'],
                    where: {
                        [Op.and]: [
                            id_sucursal   ? { id_sucursal   } : {},
                            { status: 'ACTIVE' },
                        ]
                    },
                    include: {association:'provider', attributes: ['full_names','status'],}
                },
            ]
        };
        let detailsInput = await paginate(DetailsInput, page, limit, type, query, optionsDb); 
        return res.status(200).json({
            ok: true,
            detailsInput
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const newProvider = async (req = request, res = response ) => {
    try {
        const provider = await providerService.createProfile(req.body, req.userAuth);
        return res.status(201).json({
            ok: true,
            provider
        });
    } catch (error) {
        const status = error.statusCode || 500;
        if (status === 500) console.error(error);
        return res.status(status).json({
          ok: false,
          errors: [{ msg: status === 500 ? 'Ocurrió un imprevisto interno | hable con soporte' : error.message, ...(error.field ? { field: error.field } : {}) }],
        });
    }
}

const updateProvider = async (req = request, res = response) => {
    try {
        const { id } = req.params;
        const lockRows = await sequelize.query(
            'SELECT user_id, user_name FROM provider_edit_locks WHERE provider_id = :providerId AND expires_at > NOW()',
            { replacements: { providerId: Number(id) }, type: QueryTypes.SELECT },
        );
        const activeLock = lockRows[0];
        if (activeLock && Number(activeLock.user_id) !== Number(req.userAuth?.id)) {
            return res.status(409).json({ ok: false, errors: [{ msg: `Proveedor en edición por ${activeLock.user_name}.` }] });
        }
        const provider = await providerService.updateProfile(id, req.body, req.userAuth);
        if (activeLock) await sequelize.query('DELETE FROM provider_edit_locks WHERE provider_id = :providerId AND user_id = :userId', {
            replacements: { providerId: Number(id), userId: Number(req.userAuth?.id) },
        });
        return res.status(200).json({
            ok: true,
            msg: 'Proveedor modificado exitosamente',
            provider,
        });   
    } catch (error) {
        const status = error.statusCode || (error.message.includes('no existe') ? 404 : 500);
        if (status === 500) console.log(error);
        return res.status(status).json({
          ok: false,
          errors: [{ msg: status === 500 ? 'Ocurrió un imprevisto interno | hable con soporte' : error.message, ...(error.field ? { field: error.field } : {}) }],
        });
    }
}

const activeInactiveProvider = async (req = request, res = response) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const provider = await Provider.findByPk(id);
        await provider.update({status});
        return res.status(201).json({
            ok: true,
            msg: status ? 'Proveedor activo exitosamente' : 'Proveedor inactivo exitosamente'
        });   
    } catch (error) {
        console.log(error);
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}


const getAllSectorProvider = async (req = request, res = response) => {
    try {
        const { query, page, limit, type,orderNew } = req.query;
        const optionsDb = {
            order: [orderNew],
            where: { status: true },
        };
        let sectors = await paginate(Sector, page, limit, type, query, optionsDb); 
        return res.status(200).json({
            ok: true,
            sectors
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const newSectorProvider = async (req = request, res = response ) => {
    try {
        const body = req.body;
        const sector = await Sector.create(body);
        return res.status(201).json({
            ok: true,
            sector
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const deleteSectorProvider = async (req = request, res = response ) => {
    try {
        const { id } = req.params;
        const sector = await Sector.findByPk(id);
        await sector.update({status:false});
        return res.status(201).json({
            ok: true,
            msg: 'Sector eliminado exitosamente'
        });   
    } catch (error) {
        console.log(error);
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const getAllTypesProvider = async (req = request, res = response) => {
    try {
        const typesProvider = await TypesProvider.findAll({
            where: { status: true, code: { [Op.in]: PROVIDER_TYPE_CODES } },
            order: [['code', 'ASC']],
        });
        return res.status(200).json({
            ok: true,
            typesProvider
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const getProviderAutocomplete = async (req = request, res = response) => {
    try {
        const { query = '' } = req.query;
        const providers = await providerService.findAutocompleteProviders(String(query).slice(0, 150));
        return res.status(200).json({
            ok: true,
            providers
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte` }],
        });
    }
}

const getPurchaseProviderAutocomplete = async (req = request, res = response) => {
    try {
        const { query = '', id_sucursal } = req.query;
        const providers = await providerService.findAvailableProvidersForPurchase(
            String(query).slice(0, 150), id_sucursal, req.userAuth,
        );
        return res.status(200).json({ ok: true, providers });
    } catch (error) {
        const status = error.statusCode || 500;
        if (status === 500) console.error('No fue posible buscar proveedores habilitados para compras:', error.message);
        return res.status(status).json({
            ok: false,
            errors: [{ msg: status === 500 ? 'No fue posible buscar proveedores para la compra' : error.message }],
        });
    }
}

const preRegisterProvider = async (req = request, res = response) => {
    try {
        const provider = await providerService.preRegisterProvider(req.body, req.body.id_sucursal, req.userAuth);
        return res.status(201).json({ ok: true, provider });
    } catch (error) {
        console.log(error);
        return res.status(error.statusCode || 500).json({
            ok: false,
            ...(error.duplicateProvider ? { provider: error.duplicateProvider } : {}),
            errors: [{ msg: error.statusCode ? error.message : 'No fue posible crear el pre-registro del proveedor' }],
        });
    }
};

const acquireProviderEditLock = async (req = request, res = response) => {
    try {
        const providerId = Number(req.params.id);
        const userId = Number(req.userAuth?.id);
        const userName = String(req.userAuth?.full_names || req.userAuth?.username || req.userAuth?.email || `Usuario ${userId}`).slice(0, 180);
        if (!Number.isInteger(providerId) || providerId <= 0 || !Number.isInteger(userId) || userId <= 0) {
            return res.status(400).json({ ok: false, errors: [{ msg: 'No se pudo identificar el proveedor o el usuario.' }] });
        }
        const provider = await Provider.findByPk(providerId, { attributes: ['id', 'estado_registro'] });
        if (!provider) return res.status(404).json({ ok: false, errors: [{ msg: 'No se encontró el proveedor.' }] });
        if (provider.estado_registro !== 'PENDIENTE') {
            return res.status(409).json({ ok: false, errors: [{ msg: 'Este proveedor ya no está pendiente de validación.' }] });
        }
        const rows = await sequelize.query(`
            INSERT INTO provider_edit_locks (provider_id, user_id, user_name, expires_at, created_at, updated_at)
            VALUES (:providerId, :userId, :userName, NOW() + INTERVAL '30 minutes', NOW(), NOW())
            ON CONFLICT (provider_id) DO UPDATE SET
                user_id = EXCLUDED.user_id, user_name = EXCLUDED.user_name,
                expires_at = EXCLUDED.expires_at, updated_at = NOW()
            WHERE provider_edit_locks.expires_at <= NOW() OR provider_edit_locks.user_id = EXCLUDED.user_id
            RETURNING provider_id, user_id, user_name, expires_at
        `, { replacements: { providerId, userId, userName }, type: QueryTypes.SELECT });
        if (!rows.length) {
            const current = await sequelize.query('SELECT user_name, expires_at FROM provider_edit_locks WHERE provider_id = :providerId', {
                replacements: { providerId }, type: QueryTypes.SELECT,
            });
            return res.status(409).json({ ok: false, lock: current[0], errors: [{ msg: `En edición por ${current[0]?.user_name || 'otro usuario'}.` }] });
        }
        return res.json({ ok: true, lock: rows[0] });
    } catch (error) {
        console.error('No se pudo reservar la edición del proveedor:', error.message);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo reservar la edición del proveedor.' }] });
    }
};

const releaseProviderEditLock = async (req = request, res = response) => {
    try {
        await sequelize.query('DELETE FROM provider_edit_locks WHERE provider_id = :providerId AND user_id = :userId', {
            replacements: { providerId: Number(req.params.id), userId: Number(req.userAuth?.id) },
        });
        return res.json({ ok: true });
    } catch (error) {
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo liberar la edición del proveedor.' }] });
    }
};

const checkDuplicateProvider = async (req = request, res = response) => {
    try {
        const matches = await providerService.findIdentityDuplicates({
            full_names: req.query.full_names,
            commercial_name: req.query.commercial_name,
            number_document: req.query.number_document,
            cellphone: req.query.cellphone,
            exclude_provider_id: req.query.exclude_provider_id,
            exclude_company_id: req.query.exclude_company_id,
        });
        const provider = matches.duplicate;
        return res.status(200).json({ ok: true, exists: Boolean(provider), matches, ...(provider ? { provider } : {}) });
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No fue posible verificar duplicados' }] });
    }
};

const getProviderCommercialDetails = async (req = request, res = response) => {
    try {
        const provider = await providerService.getProviderDetails(req.params.id);
        if (!provider) return res.status(404).json({ ok: false, errors: [{ msg: 'El proveedor no existe' }] });
        return res.status(200).json({ ok: true, provider });
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No fue posible obtener la ficha comercial' }] });
    }
};

const commercialValidationProvider = async (req = request, res = response) => {
    try {
        const provider = await providerService.validateCommercial(req.params.id, req.body, req.userAuth);
        return res.status(200).json({ ok: true, provider, msg: 'Proveedor validado comercialmente' });
    } catch (error) {
        const status = error.statusCode || (error.message.includes('clasificación') || error.message.includes('no existe') || error.message.includes('Faltan datos') ? 400 : 500);
        if (status === 500) console.log(error);
        return res.status(status).json({ ok: false, errors: [{ msg: error.message || 'No fue posible validar al proveedor' }] });
    }
};

const saveProviderDetail = (kind) => async (req = request, res = response) => {
    try {
        const detail = await providerService.saveDetail(req.params.id, kind, req.body, req.params.detailId);
        return res.status(req.params.detailId ? 200 : 201).json({ ok: true, detail });
    } catch (error) {
        const status = error.message.includes('no existe') || error.message.includes('no válido') ? 400 : 500;
        if (status === 500) console.log(error);
        return res.status(status).json({ ok: false, errors: [{ msg: error.message || 'No fue posible guardar el detalle' }] });
    }
};

const deleteProviderDetail = (kind) => async (req = request, res = response) => {
    try {
        await providerService.deleteDetail(req.params.id, kind, req.params.detailId);
        return res.status(200).json({ ok: true, msg: 'Detalle eliminado correctamente' });
    } catch (error) {
        const status = error.message.includes('no existe') || error.message.includes('no válido') ? 400 : 500;
        if (status === 500) console.log(error);
        return res.status(status).json({ ok: false, errors: [{ msg: error.message || 'No fue posible eliminar el detalle' }] });
    }
};

const getProviderFrequencyAnalysis = async (req = request, res = response) => {
    try {
        const providerId = req.params.id;
        const { id_product, id_sucursal } = req.query;
        const analysis = await providerFrequencyService.calculateFrequency(providerId, id_product, id_sucursal);
        return res.status(200).json({
            ok: true,
            analysis: {
                ...analysis,
                has_sufficient_history: analysis.hasSufficientHistory,
                total_deliveries: analysis.totalDeliveries,
                window_days: analysis.windowDays,
                average_days: analysis.averageDays,
                frequency: analysis.frequencyCode,
                frequency_mode: analysis.hasSufficientHistory ? 'automatic' : 'manual',
                last_delivery_date: analysis.lastDeliveryDate,
                next_estimated_date: analysis.nextEstimatedDate,
                first_delivery_date: analysis.firstDeliveryDate,
                total_purchases: analysis.totalPurchases,
                elapsed_days: analysis.elapsedDays,
                total_kg: analysis.totalKg,
                estimated_volume: analysis.estimatedVolume,
                recommended_contact_date: analysis.recommendedContactDate,
                overdue_days: analysis.overdueDays,
            }
        });
    } catch (error) {
        console.log(error);
        return res.status(error.statusCode || 500).json({
            ok: false,
            errors: [{ msg: 'Error al calcular la frecuencia inteligente del proveedor.' }]
        });
    }
};

module.exports = {
    getProviderPaginate,
    newProvider,
    updateProvider,
    acquireProviderEditLock,
    releaseProviderEditLock,
    activeInactiveProvider,
    getAllSectorProvider,
    newSectorProvider,
    deleteSectorProvider,
    getProviderByProductPaginate,
    getAllTypesProvider,
    getProviderAutocomplete,
    getPurchaseProviderAutocomplete,
    preRegisterProvider,
    checkDuplicateProvider,
    getProviderCommercialDetails,
    commercialValidationProvider,
    saveProviderDetail,
    deleteProviderDetail,
    resolveGoogleMapsLink,
    getProviderFrequencyAnalysis
};
