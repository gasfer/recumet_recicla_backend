const { response, request } = require('express');
const { postOperationalMovement } = require('../services/caja-ledger.service');
const { AccountsPayable , AbonosAccountsPayable ,sequelize, History, AbonosAccountsPayableMultiple, ViewAbonosAccountPayableAll, Input, CjLedger, DetailsCajaSmall} = require('../database/config');
const paginate = require('../helpers/paginate');
const { whereDateForType } = require('../helpers/where_range');
const { Op } = require('sequelize');
const { getNumberDecimal } = require('../helpers/company');
const { decimalSubtract } = require('../helpers/number-formatter');
const { fileMoveAndRemoveOld } = require('../helpers/file-upload');
const notificationService = require('../services/notification.service');
const path = require('path');
const fs = require('fs');
const purchaseAudit = require('../services/purchase-audit.service');
const { reverseOperationalMovements } = require('../services/caja-ledger.service');

const payablePaymentCashReferences = async (payment, account, transaction) => {
    const references = [{ sourceType: 'SUPPLIER_PAYMENT', sourceId: payment.id }];
    const hasDedicatedPosting = await CjLedger.findOne({
        where: { source_type: 'SUPPLIER_PAYMENT', source_id: String(payment.id) },
        attributes: ['id'], transaction,
    });
    if (!hasDedicatedPosting) {
        const firstPayment = await AbonosAccountsPayable.findOne({
            where: { id_account_payable: account.id }, attributes: ['id'], order: [['id', 'ASC']], transaction,
        });
        if (Number(firstPayment?.id) === Number(payment.id)) references.push({ sourceType: 'INPUT', sourceId: account.id_input });
    }
    return references;
};


const getAccountsPayablePaginate = async (req = request, res = response) => {
    try {
        let {query, page, limit, type,status_account, id_provider, id_type_provider, id_sucursal,type_registry, filterBy, date1, date2,orderNew} = req.query;
        if (type === 'input.registry_number' && ['SINFICHA', 'SIN FICHA'].includes(String(query || '').toUpperCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim())) {
            type = 'input.type_registry'; query = 'SIN FICHA';
        }
        const whereDate = whereDateForType(filterBy,date1, date2, '"input"."date_voucher"');
        const where = {
            [Op.and]: [
                id_provider    ? { id_provider   } : {},
                id_sucursal   ? { id_sucursal   } : {},
                status_account ? { status_account   } : {},
                { status: true },  
            ]
        }
        const optionsDb = {
            order: [orderNew],
            where,
            include: [ 
                { association: 'sucursal',attributes: ['name'] },
                { association: 'provider', attributes: ['full_names'], ...(id_type_provider ? { required: true, include: [{ association: 'type', where: { id: id_type_provider }, attributes: [], required: true }] } : {})},
                { association: 'input',
                    where: { [Op.and]: [
                        type_registry ? { type_registry } : {},
                        { date_voucher: whereDate }
                    ]} ,
                    include:[  
                        { association: 'scale', attributes: ['name']},
                        { association: 'user', attributes: ['full_names','number_document']},
                    ]
                },
                // { association: 'abonosAccountsPayable', required:false,where: {status:true}, include:[  
                //     { association: 'user', attributes: ['full_names','number_document']},
                // ]},
            ]
        };
        let accountsPayable = await paginate(AccountsPayable, page, limit, type, query, optionsDb);
        const searchCondition = type && query ? {
            [!isNaN(query) ? Op.eq : Op.iLike]: !isNaN(query) ? `${query}` : `%${query}%`
        } : {};
        const providerSearch = type && query && type.startsWith('provider.') ? { [type.split('.')[1]]: searchCondition } : {};
        const inputSearch = type && query && type.startsWith('input.') ? { [type.split('.')[1]]: searchCondition } : {};
        const optionsSum = {
            where,  
            include: [{
                attributes: [],
                association: 'input',
                required: true,
                where: { [Op.and]: [
                    type_registry ? { type_registry } : {},
                    { date_voucher: whereDate },
                    inputSearch
                ]}
            }, ...((id_type_provider || Object.keys(providerSearch).length) ? [{
                association: 'provider', attributes: [], required: true,
                ...(Object.keys(providerSearch).length ? { where: providerSearch } : {}),
                ...(id_type_provider ? { include: [{ association: 'type', where: { id: id_type_provider }, attributes: [], required: true }] } : {})
            }] : [])],
        };
        const total_abonados = await AccountsPayable.sum('AccountsPayable.monto_abonado', optionsSum);
        const total_restante = await AccountsPayable.sum('AccountsPayable.monto_restante', optionsSum);
        const total_account = await AccountsPayable.sum('AccountsPayable.total',optionsSum );
        for (const accountPayable of accountsPayable.data) {
            accountPayable.dataValues.abonosAccountsPayable =  await AbonosAccountsPayable.findAll({
                where: { status: true, id_account_payable: accountPayable.id},
                include:[  
                    { association: 'user', attributes: ['full_names','number_document']},
                ]
            });
        } 
        accountsPayable.totals = {
            total_abonados,
            total_restante,
            total_account
        }
        return res.status(200).json({
            ok: true,
            accountsPayable
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const getAbonosAllPayablePaginate = async (req = request, res = response) => {
    try {
        const {query, page, limit, id_provider, id_sucursal, filterBy, date1, date2, orderNew} = req.query;
        let {type} = req.query;
        const whereDate = whereDateForType(filterBy,date1, date2, '"ViewAbonosAccountPayableAll"."date_abono"');
        const where = {
            [Op.and]: [
                id_sucursal   ? { id_sucursal   } : {},
                id_provider   ? { id_provider   } : {},
                { date_abono: whereDate },
                type == 'codes_input' ?   {codes_input: {
                    [Op.contains]: [query]
                  } }: {}
            ]
        }
        if( type == 'codes_input') type = null;
        const optionsDb = {
            order: [orderNew],
            where,
            include: [ 
                { association: 'sucursal',attributes: ['name'] },
                { association: 'user',attributes: ['full_names'] },
                { association: 'provider',attributes: ['full_names'] },
            ]
        };
        
        let accountsPayableAll = await paginate(ViewAbonosAccountPayableAll, page, limit, type, query, optionsDb);
        const total_abonados = await ViewAbonosAccountPayableAll.sum('ViewAbonosAccountPayableAll.monto_abono', {where});
        accountsPayableAll.totals = {
            total_abonados,
        }
        return res.status(200).json({
            ok: true,
            accountsPayableAll
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const newAbonoAccountPayable = async (req = request, res = response ) => {
    const t = await sequelize.transaction();
    try {
        const body = req.body;
        body.status = true;
        const { id_account_payable } = body;
        const idempotencyKey = req.get('Idempotency-Key') ? `payment:${req.get('Idempotency-Key')}:create:${id_account_payable}` : null;
        const repeatedPayment = await purchaseAudit.findEventByIdempotencyKey(idempotencyKey, t);
        if (repeatedPayment) {
            await t.rollback();
            return res.status(200).json({ ok: true, msg: 'El abono ya fue registrado.', id_abono_accounts_payable: repeatedPayment.id_abono_account_payable, repeated: true });
        }
        const accountsPayable = await AccountsPayable.findByPk(id_account_payable,{ transaction: t });
        const correlationId = purchaseAudit.createCorrelationId();
        const abonosAccountsPayable = await payAbonoAccount(accountsPayable,body,req.userAuth.id,false,t,correlationId,idempotencyKey,req.userAuth.role);
        if(abonosAccountsPayable.ok){
            await t.commit();
            return res.status(201).json({
                ok: true,
                msg: 'Abono agregado correctamente',
                ...abonosAccountsPayable
            });
        } else {
            await t.rollback();
            return res.status(422).json({
                ok: false,
                errors: [{ msg: abonosAccountsPayable.msg }],
            });
        }
    } catch (error) {
        await t.rollback();
        console.log('ERROR ABONO: ' + error);
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}


const deleteAbonoAccountPayable = async (req = request, res = response) => {
    const t = await sequelize.transaction();
    try {
        const { id_abono } = req.params;
        const idempotencyKey = req.get('Idempotency-Key') ? `payment:${req.get('Idempotency-Key')}:void` : null;
        const repeatedVoid = await purchaseAudit.findEventByIdempotencyKey(idempotencyKey, t);
        if (repeatedVoid) {
            await t.rollback();
            return res.status(200).json({ ok: true, msg: 'El abono ya fue anulado.', repeated: true });
        }
        const reason = String(req.body?.reason || req.query?.reason || '').trim();
        if (reason.length < 5) {
            await t.rollback();
            return res.status(422).json({ ok: false, errors: [{ msg: 'Indique un motivo de al menos 5 caracteres para anular el abono.' }] });
        }
        const abonoAccountsPayable = await AbonosAccountsPayable.findByPk(id_abono,{ transaction: t });
        if (!abonoAccountsPayable || abonoAccountsPayable.status === false) {
            await t.rollback();
            return res.status(404).json({ ok: false, errors: [{ msg: 'El abono activo no existe.' }] });
        }
        const paymentBefore = purchaseAudit.pick(abonoAccountsPayable, purchaseAudit.AUDITABLE_PAYMENT_FIELDS);
        await AbonosAccountsPayable.update({total_abonado:null,restante_credito:null},{ where: {id_account_payable:abonoAccountsPayable.id_account_payable},transaction: t })
        //cambio de estado del abono
        await abonoAccountsPayable.update({status:false, voided_by: req.userAuth.id, voided_at: new Date(), void_reason: reason},{ transaction: t });
        const abono_anulado = Number(abonoAccountsPayable.monto_abono);
        //Cuenta por pagar montos modificados y estado
        const accountsPayable = await AccountsPayable.findByPk(abonoAccountsPayable.id_account_payable, { include: [{association:'input', attributes:['cod']}], transaction: t });
        accountsPayable.status_account = 'PENDIENTE';
        const newMontoAbonado = Number(accountsPayable.monto_abonado) - abono_anulado
        accountsPayable.monto_abonado = newMontoAbonado;
        accountsPayable.monto_restante = Number(accountsPayable.total) - newMontoAbonado;
        await accountsPayable.save({transaction: t});
        const input = await Input.findByPk(accountsPayable.id_input, { transaction: t });
        const cashReferences = await payablePaymentCashReferences(abonoAccountsPayable, accountsPayable, t);
        const legacyCajaDetails = cashReferences.some((reference) => reference.sourceType === 'INPUT') && input
            ? await DetailsCajaSmall.findAll({ where: { description: { [Op.in]: [`COMPRA #${input.cod}`, `POR COMPRA #${input.cod}`] }, status: true }, transaction: t, lock: t.LOCK.UPDATE })
            : [];
        await reverseOperationalMovements({
            references: cashReferences,
            legacyMovementIds: legacyCajaDetails.map((movement) => movement.id),
            userId: req.userAuth.id,
            reason,
            transaction: t,
        });
        await purchaseAudit.createEvent({ transaction: t, correlationId: purchaseAudit.createCorrelationId(),
            idempotencyKey,
            input, actorUserId: req.userAuth.id, entityType: purchaseAudit.ENTITY_TYPES.PAYMENT,
            entityId: abonoAccountsPayable.id, accountId: accountsPayable.id, paymentId: abonoAccountsPayable.id,
            eventType: purchaseAudit.EVENT_TYPES.PAYMENT_VOIDED, reason,
            beforeData: paymentBefore, afterData: purchaseAudit.pick(abonoAccountsPayable, purchaseAudit.AUDITABLE_PAYMENT_FIELDS),
            changedFields: purchaseAudit.diff(paymentBefore, purchaseAudit.pick(abonoAccountsPayable, purchaseAudit.AUDITABLE_PAYMENT_FIELDS)) });
        /*Buscar si se hizo en pago multiple*/
        const abonosMultiple = await AbonosAccountsPayableMultiple.findOne({where: {
            [Op.and]: [
                { ids_abonos_payables: {[Op.contains]: [id_abono]}}
            ]
        },transaction: t})
        if(abonosMultiple) {
            let idsAbonosPayables = abonosMultiple.ids_abonos_payables;
            let ids_account_payables = abonosMultiple.ids_account_payables;
            let codes_input = abonosMultiple.codes_input;
            idsAbonosPayables       = idsAbonosPayables.filter(id => id !== Number(id_abono));
            ids_account_payables    = ids_account_payables.filter(id => id !== Number(accountsPayable.id));
            codes_input             = codes_input.filter(code => code !== accountsPayable.input.cod);
            abonosMultiple.ids_abonos_payables  = idsAbonosPayables;
            abonosMultiple.ids_account_payables = ids_account_payables;
            abonosMultiple.codes_input          = codes_input;
            abonosMultiple.monto_abono          = Number(abonosMultiple.monto_abono) - Number(abono_anulado);
            if (idsAbonosPayables.length === 0) {
                await abonosMultiple.destroy({ transaction: t });
            } else {
                await abonosMultiple.save({ transaction: t });
            }
        }
        /* Ingreso historico */
        await History.create({
            id_user: req.userAuth.id,
            description: `ANULO ABONO ${accountsPayable.description}`,
            type: 'ANULO ABONO',
            module: 'ACCOUNTS_PAYABLE',
            action: 'DELETE',
            id_sucursal: accountsPayable.id_sucursal,
            id_reference: abonoAccountsPayable.id,
            status: true
        }, { transaction: t }); 

        /* Notificación de Alerta Roja a Administradores */
        const userName = req.userAuth ? req.userAuth.full_names : 'Un usuario';
        const voucherCod = (accountsPayable && accountsPayable.cod) 
            ? `#${accountsPayable.cod}` 
            : ((accountsPayable && accountsPayable.input && accountsPayable.input.cod) ? `#${accountsPayable.input.cod}` : '');
        await notificationService.notifyAdmins({
            title: `🚨 ALERTA ROJA: Abono Anulado ${voucherCod}`,
            message: `El usuario ${userName} anuló un abono de Bs. ${abono_anulado} correspondiente al comprobante ${voucherCod || accountsPayable.description}.`,
            type: 'PAYABLE_ABONO_DELETE',
            level: 'DANGER',
            id_reference: abonoAccountsPayable.id
        }, t, req.userAuth ? req.userAuth.id : null);

        await t.commit();
        return res.status(201).json({
            ok: true,
            msg:'Abono anulado exitosamente'
        });   
    } catch (error) {
        await t.rollback();
        console.log('ERROR DELETE ABONO: ' + error);
        const status = error.statusCode || 500;
        return res.status(status).json({
          ok: false,
          errors: [{ msg: (status < 500 ? error.message : `Ocurrió un imprevisto interno | hable con soporte`)}],
        });
    }
}

const deleteAbonoMultipleAccountPayable = async (req = request, res = response) => {
    const t = await sequelize.transaction();
    try {
        const { id_abono_multiple } = req.params;
        const idempotencyBase = req.get('Idempotency-Key') ? `payment-multiple:${req.get('Idempotency-Key')}:void` : null;
        const reason = String(req.body?.reason || req.query?.reason || '').trim();
        if (reason.length < 5) {
            await t.rollback();
            return res.status(422).json({ ok: false, errors: [{ msg: 'Indique un motivo de al menos 5 caracteres para anular los abonos.' }] });
        }
        const correlationId = purchaseAudit.createCorrelationId();
        const abonosAccountsPayableMultiple = await AbonosAccountsPayableMultiple.findByPk(id_abono_multiple,{ transaction: t });
        if (!abonosAccountsPayableMultiple || abonosAccountsPayableMultiple.status === false) {
            await t.rollback();
            return res.status(404).json({ ok: false, errors: [{ msg: 'El pago múltiple activo no existe.' }] });
        }
        const repeatedVoid = await purchaseAudit.findEventByIdempotencyKey(idempotencyBase ? `${idempotencyBase}:payment:${abonosAccountsPayableMultiple.ids_abonos_payables?.[0]}` : null, t);
        if (repeatedVoid) {
            await t.rollback();
            return res.status(200).json({ ok: true, msg: 'Los abonos ya fueron anulados.', repeated: true });
        }
        const abonosFromPayMultiple =  await AbonosAccountsPayable.findAll({ where: {id: {[Op.in]: abonosAccountsPayableMultiple.ids_abonos_payables }}},{ transaction: t });
        for (const abono_old of abonosFromPayMultiple) {
            //dar de baja abono
            const paymentBefore = purchaseAudit.pick(abono_old, purchaseAudit.AUDITABLE_PAYMENT_FIELDS);
            await abono_old.update({status:false, voided_by: req.userAuth.id, voided_at: new Date(), void_reason: reason},{ transaction: t });
            const abono_anulado = Number(abono_old.monto_abono);
            const accountsPayable = await AccountsPayable.findByPk(abono_old.id_account_payable, { transaction: t });
            accountsPayable.status_account = 'PENDIENTE';
            const newMontoAbonado = Number(accountsPayable.monto_abonado) - abono_anulado
            accountsPayable.monto_abonado = newMontoAbonado;
            accountsPayable.monto_restante = Number(accountsPayable.total) - newMontoAbonado;
            await accountsPayable.save({transaction: t});
            const input = await Input.findByPk(accountsPayable.id_input, { transaction: t });
            const cashReferences = await payablePaymentCashReferences(abono_old, accountsPayable, t);
            const legacyCajaDetails = cashReferences.some((reference) => reference.sourceType === 'INPUT') && input
                ? await DetailsCajaSmall.findAll({ where: { description: { [Op.in]: [`COMPRA #${input.cod}`, `POR COMPRA #${input.cod}`] }, status: true }, transaction: t, lock: t.LOCK.UPDATE })
                : [];
            await reverseOperationalMovements({
                references: cashReferences,
                legacyMovementIds: legacyCajaDetails.map((movement) => movement.id),
                userId: req.userAuth.id,
                reason,
                transaction: t,
            });
            await purchaseAudit.createEvent({ transaction: t, correlationId,
                idempotencyKey: idempotencyBase ? `${idempotencyBase}:payment:${abono_old.id}` : null,
                input, actorUserId: req.userAuth.id,
                entityType: purchaseAudit.ENTITY_TYPES.PAYMENT, entityId: abono_old.id,
                accountId: accountsPayable.id, paymentId: abono_old.id,
                eventType: purchaseAudit.EVENT_TYPES.PAYMENT_VOIDED, reason,
                beforeData: paymentBefore, afterData: purchaseAudit.pick(abono_old, purchaseAudit.AUDITABLE_PAYMENT_FIELDS),
                changedFields: purchaseAudit.diff(paymentBefore, purchaseAudit.pick(abono_old, purchaseAudit.AUDITABLE_PAYMENT_FIELDS)) });
            await History.create({
                id_user: req.userAuth.id,
                description: `ANULO ABONO ${accountsPayable.description}`,
                type: 'ANULO ABONO',
                module: 'ACCOUNTS_PAYABLE',
                action: 'DELETE',
                id_sucursal: accountsPayable.id_sucursal,
                id_reference: abono_old.id,
                status: true
            }, { transaction: t }); 
        }

        /* Notificación de Alerta Roja a Administradores por Anulación Múltiple */
        const userName = req.userAuth ? req.userAuth.full_names : 'Un usuario';
        const totalAnulado = abonosAccountsPayableMultiple.monto_abono || 0;
        const codesStr = (abonosAccountsPayableMultiple.codes_input && abonosAccountsPayableMultiple.codes_input.length > 0)
            ? abonosAccountsPayableMultiple.codes_input.join(', ')
            : '';
        await notificationService.notifyAdmins({
            title: `🚨 ALERTA ROJA: Abono Múltiple Anulado`,
            message: `El usuario ${userName} anuló un abono múltiple de Bs. ${totalAnulado} correspondiente a los comprobantes: ${codesStr}.`,
            type: 'PAYABLE_ABONO_MULTIPLE_DELETE',
            level: 'DANGER',
            id_reference: abonosAccountsPayableMultiple.id
        }, t, req.userAuth ? req.userAuth.id : null);

        await abonosAccountsPayableMultiple.update({ status: false }, { transaction: t });
        await t.commit();
        return res.status(201).json({
            ok: true,
            msg:'Abonos anulados exitosamente'
        });   
    } catch (error) {
        await t.rollback();
        console.log('ERROR DELETE ABONO: ' + error);
        const status = error.statusCode || 500;
        return res.status(status).json({
          ok: false,
          errors: [{ msg: (status < 500 ? error.message : `Ocurrió un imprevisto interno | hable con soporte`)}],
        });
    }
}


const getAccountAllProvider = async (req = request, res = response) => {
    try {
        const {id_provider, id_sucursal, id_storage} = req.query;
        const assignedBranches = req.userAuth?.role === 'ADMINISTRADOR'
          ? null
          : (req.userAuth?.assign_sucursales || []).map(item => Number(item.id_sucursal));
        if (id_sucursal && assignedBranches && !assignedBranches.includes(Number(id_sucursal))) {
            return res.status(403).json({ ok: false, errors: [{ msg: 'No tiene acceso a la sucursal solicitada.' }] });
        }
        const where = {
            [Op.and]: [
                id_provider ? { id_provider } : {},
               { status: true },
               { monto_restante: { [Op.gt]: 0 } }
            ]
        }
        const inputWhere = {};
        if (id_sucursal) inputWhere.id_sucursal = Number(id_sucursal);
        if (id_storage) inputWhere.id_storage = Number(id_storage);
        let accountsPayable = await AccountsPayable.findAll({order: [['id', 'ASC']], where, include:[{
            attributes:['cod','date_voucher','type_registry','registry_number','id_sucursal','id_storage'],
            association:'input',
            where: inputWhere,
            required: Boolean(id_sucursal || id_storage),
            include:[{
                attributes:['id','quantity'],
                association:'detailsInput'
            }, { association: 'storage', attributes: ['id', 'name'], required: false }]
        }, { association: 'sucursal', attributes: ['id', 'name'], required: false }, {
            association: 'abonosAccountsPayable',
            required: false,
            include: [{ association: 'user', attributes: ['id', 'full_names'], required: false }]
        }]});
        const total_abonados = accountsPayable.reduce((sum, account) => sum + Number(account.monto_abonado || 0), 0);
        const total_restante = accountsPayable.reduce((sum, account) => sum + Number(account.monto_restante || 0), 0);
        const total_account = accountsPayable.reduce((sum, account) => sum + Number(account.total || 0), 0);
        let total_quantity = 0;
        for (const accountPayable of accountsPayable) {
            total_quantity += (accountPayable.input?.detailsInput || []).reduce((sum, detail) => sum + Number(detail.quantity), 0);
        }
        const totals = {
            total_abonados,
            total_restante,
            total_account,
            total_accounts:accountsPayable.length,
            total_quantity
        }
        return res.status(200).json({
            ok: true,
            accountsPayable: {
                totals,
                data: accountsPayable
            }
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}


const payAccountMultiple = async (req = request, res = response) => {
    const t = await sequelize.transaction();
    try {
        const correlationId = purchaseAudit.createCorrelationId();
        const { id_provider, monto_abono, date_abono, type_payment, comments, account_output, id_bank, id_sucursal, id_bank_origin, account_origin, number_transaction} = req.body;
        if (!monto_abono || isNaN(monto_abono) || !date_abono) {
            return res.status(422).json({
                ok: false,
                errors: [{ msg: 'El monto a abonar es inválido, o la fecha' }],
            });
        }
        const where = {
            [Op.and]: [
                id_provider ? { id_provider } : {},
               { status: true },
               { status_account: 'PENDIENTE'},
               { monto_restante: { [Op.gt]: 0 } }
            ]
        }
        const accountsPayable = await AccountsPayable.findAll({order: [['id', 'ASC']], 
            where ,
            include:[  
                { association: 'input', attributes: ['cod']},
            ],
            transaction: t}
        );
        const idempotencyBase = req.get('Idempotency-Key') ? `payment-multiple:${req.get('Idempotency-Key')}` : null;
        const repeatedPayment = accountsPayable.length ? await purchaseAudit.findEventByIdempotencyKey(idempotencyBase ? `${idempotencyBase}:account:${accountsPayable[0].id}` : null, t) : null;
        if (repeatedPayment) {
            await t.rollback();
            return res.status(200).json({ ok: true, msg: 'El pago múltiple ya fue registrado.', repeated: true });
        }
        const total_restante = await AccountsPayable.sum('AccountsPayable.monto_restante', {where, transaction: t});
        let remainingAmount = parseFloat(monto_abono);  // El monto por pagar
        // Si no hay cuentas por pagar
        if (!accountsPayable || accountsPayable.length === 0) {
            await t.rollback();
            return res.status(422).json({
                ok: false,
                errors: [{ msg: 'No se encontraron cuentas por pagar' }],
            });
        }
        //validar monto
        if(remainingAmount > total_restante) {
            await t.rollback();
            return res.status(422).json({
                ok: false,
                errors: [{ msg: 'El monto a abonar es mayor al monto total de la deuda' }],
            });
        }

        let ids_account_payables = [];
        let ids_abonos_payables = [];
        let codes_input = [];
        //  pagar las cuentas por pagar
        for (let account of accountsPayable) {
            if (remainingAmount <= 0) break;
            const montoRestante = parseFloat(account.monto_restante);
            let newAbono = 0;
            if (remainingAmount >= montoRestante) {
                newAbono = montoRestante;
                remainingAmount = remainingAmount - montoRestante;
            } else {
                newAbono = remainingAmount;
                remainingAmount = 0;
            }
            const body = req.body; //{monto_abono, date_abono, type_payment, comments, account_output, id_bank} = body;
            body.monto_abono =  newAbono;
            const abonosAccountsPayable = await payAbonoAccount(account,body,req.userAuth.id,true,t,correlationId,idempotencyBase ? `${idempotencyBase}:account:${account.id}` : null,req.userAuth.role);
            if(!abonosAccountsPayable.ok) {
                await t.rollback();
                return res.status(422).json({
                    ok: false,
                    errors: [{ msg: abonosAccountsPayable.msg }],
                });
            }
            ids_account_payables.push(abonosAccountsPayable.abonosAccountsPayable.id_account_payable);
            ids_abonos_payables.push(abonosAccountsPayable.abonosAccountsPayable.id);
            codes_input.push(account.input.cod);
        }
        let id_abono_accounts_payable = null;
        if(ids_account_payables.length > 0) { //A las cuentas que se realizo abono
            const abonosAccountsPayableMultiple = await AbonosAccountsPayableMultiple.create({
                ids_account_payables, ids_abonos_payables, date_abono, monto_abono, id_user: req.userAuth.id, status: true,
                type_payment,comments,account_output,id_bank,id_sucursal,id_provider,codes_input,
                id_bank_origin, account_origin, number_transaction
            },{ transaction: t });
            id_abono_accounts_payable = abonosAccountsPayableMultiple.id;
        }
        await t.commit();
        return res.status(200).json({
            ok: true,
            msg: 'Cuentas pagadas',
            id_abono_accounts_payable
        });
    } catch (error) {
        await t.rollback();
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}


const payAbonoAccount = async (account,body,userAuthId,from_pay_multiple,t,correlationId = purchaseAudit.createCorrelationId(),idempotencyKey = null,userRole = null) => {
    try {
        const  {monto_abono, date_abono, type_payment, comments, account_output, id_bank, id_bank_origin, account_origin, number_transaction} = body;
        const decimal = await getNumberDecimal();
        let total_account_monto = Number(account.monto_abonado) + Number(monto_abono);
        let new_total_restante = decimalSubtract(account.total, total_account_monto, decimal);
        
        if(new_total_restante < 0) {
            return  {ok: false, msg: `El monto abono es superior a la deuda`};
        }
        if(new_total_restante == 0){
            account.status_account = 'PAGADO';
        }
        account.monto_abonado = total_account_monto;
        account.monto_restante = new_total_restante;
        await account.save({transaction: t});

        const abonosAccountsPayable = await AbonosAccountsPayable.create({
            id_account_payable:account.id, date_abono, monto_abono, total_abonado: total_account_monto,
            restante_credito: new_total_restante, id_user: userAuthId,status: true,type_payment,comments,account_output,id_bank,from_pay_multiple,
            id_bank_origin, account_origin, number_transaction
        },{ transaction: t });
        await postOperationalMovement({ branchId: account.id_sucursal, userId: userAuthId, userRole, cashboxType: body.cashbox_type, direction: 'OUT', amount: monto_abono,
            paymentType: type_payment, bankId: type_payment === 'QR' ? id_bank_origin : (id_bank_origin || id_bank), cashboxAccountId: body.id_cashbox_account, description: `PAGO ${account.description}`,
            sourceType: 'SUPPLIER_PAYMENT', sourceId: abonosAccountsPayable.id, transaction: t });
        const input = await Input.findByPk(account.id_input, { transaction: t });
        await purchaseAudit.createEvent({ transaction: t, correlationId, idempotencyKey,
            input, actorUserId: userAuthId, entityType: purchaseAudit.ENTITY_TYPES.PAYMENT,
            entityId: abonosAccountsPayable.id, accountId: account.id, paymentId: abonosAccountsPayable.id,
            eventType: purchaseAudit.EVENT_TYPES.PAYMENT_CREATED,
            beforeData: null, afterData: purchaseAudit.pick(abonosAccountsPayable, purchaseAudit.AUDITABLE_PAYMENT_FIELDS),
            changedFields: [{ field: 'monto_abono', before: null, after: Number(monto_abono) }, { field: 'monto_restante', before: Number(account.monto_restante) + Number(monto_abono), after: Number(account.monto_restante) }] });
        /* Ingreso historico */
        await History.create({
            id_user: userAuthId,
            description: `ABONO ${account.description}`,
            type: 'NUEVO ABONO',
            module: 'ACCOUNTS_PAYABLE',
            action: 'CREATE',
            id_sucursal: account.id_sucursal,
            id_reference: abonosAccountsPayable.id,
            status: true
        }, { transaction: t }); 

        return {ok: true, abonosAccountsPayable};
    } catch (error) {
        return { ok: false, msg: error.statusCode < 500 ? error.message : `Error inesperado en el abono`, statusCode: error.statusCode || 500 };
    }
}

const uploadFileVoucherAbono = async (req, res) => {
    const { idAbono, isMultiple } = req.query;
    const { keyFile, file } = req;
    
    const baseUploads = process.env.RESOURCES_PATH 
        ? path.resolve(process.env.RESOURCES_PATH) 
        : path.join(__dirname, '../../uploads');
    const uploadDirectory = path.join(baseUploads, 'vouchers');
    if (!fs.existsSync(uploadDirectory)) {
        fs.mkdirSync(uploadDirectory, { recursive: true });
    }

    try {
        let abonoDB;
        if (isMultiple === 'true') {
            abonoDB = await AbonosAccountsPayableMultiple.findByPk(idAbono);
        } else {
            abonoDB = await AbonosAccountsPayable.findByPk(idAbono);
        }

        if (!abonoDB) {
            return res.status(404).json({
                ok: false,
                msg: `El abono con ID ${idAbono} no existe`,
            });
        }
        
        const extensions = ['png', 'PNG', 'jpg', 'JPG', 'jpeg', 'JPEG', 'webp', 'WEBP', 'pdf', 'PDF'];
        abonoDB.payment_voucher = await fileMoveAndRemoveOld(file, abonoDB.payment_voucher || '', idAbono, 'vouchers', extensions);
        await abonoDB.save();
        
        return res.json({
            ok: true,
            msg: `Comprobante subido correctamente`,
            payment_voucher: abonoDB.payment_voucher
        });
    } catch (error) {
        console.log(error);
        return res.status(422).json({
            ok: false,
            errors: [{ msg: `No se pudo subir tu comprobante - ${error}` }]
        });
    }
};

module.exports = {
    getAccountsPayablePaginate,
    newAbonoAccountPayable,
    deleteAbonoAccountPayable,
    getAccountAllProvider,
    payAccountMultiple,
    getAbonosAllPayablePaginate,
    deleteAbonoMultipleAccountPayable,
    uploadFileVoucherAbono
};
