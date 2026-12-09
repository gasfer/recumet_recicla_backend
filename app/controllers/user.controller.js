const bcrypt = require('bcrypt');
const generarJWT = require('../helpers/jwt');
const { response, request } = require('express');
const { User, Bank, UserBankAccount, assignPermission, assignShift, assignSucursales, sequelize } = require('../database/config');
const paginate = require('../helpers/paginate');
const { Op } = require("sequelize");
const { sendPermissionDenied } = require('../helpers/permission-denied');
const { ensureProviderRegistrationPermission } = require('../services/user-role-permissions.service');
const { assertNoCajaOperatorAssignedToBranches, hasCajaOperatorAccess, isCashPermission } = require('../services/cashbox-operator-assignment.service');

const rejectAdminTarget = async (res, idUser) => {
    const user = await User.findByPk(idUser);
    if (!user) return { error: res.status(404).json({ ok: false, errors: [{ msg: 'El usuario no existe.' }] }) };
    if (user.role === 'ADMINISTRADOR') {
        return { error: sendPermissionDenied(res, 'gestionar un usuario Administrador') };
    }
    return { user };
};

const keepAdministratorRole = (user, body) => {
    if (user.role === 'ADMINISTRADOR') {
        body.role = 'ADMINISTRADOR';
        body.status = true;
    }
};

const canUserHaveMultipleBankAccounts = user => {
    const roleOrPosition = `${user?.role || ''} ${user?.position || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    return /\b(GERENTE|GERENTA|GERENCIA|CONTABILIDAD|CONTADOR(?:A)?|ACCOUNTING)\b/.test(roleOrPosition);
};

const replaceUserBankAccounts = async (idUser, user, bankAccounts, transaction) => {
    if (!Array.isArray(bankAccounts)) {
        const error = new Error('Las cuentas bancarias deben enviarse como una lista.');
        error.statusCode = 422;
        throw error;
    }
    const accounts = bankAccounts
        .filter(account => account && (account.id_bank || String(account.account_number || '').trim()))
        .map(account => ({ id_bank: Number(account.id_bank), account_number: String(account.account_number || '').trim() }));
    const multipleAllowed = canUserHaveMultipleBankAccounts(user);
    const maxAccounts = multipleAllowed ? Number.POSITIVE_INFINITY : 1;
    if (accounts.length > maxAccounts) {
        const error = new Error(multipleAllowed
            ? 'No se pueden guardar tantas cuentas bancarias en una sola solicitud.'
            : 'Este usuario puede tener una sola cuenta bancaria. Solo Gerencia y Contabilidad pueden tener varias.');
        error.statusCode = 422;
        throw error;
    }
    const duplicateKeys = new Set();
    for (const account of accounts) {
        if (!Number.isInteger(account.id_bank) || account.id_bank < 1 || account.account_number.length < 3 || account.account_number.length > 64) {
            const error = new Error('Cada cuenta debe tener un banco y un número válido de 3 a 64 caracteres.');
            error.statusCode = 422;
            throw error;
        }
        const key = `${account.id_bank}:${account.account_number.toUpperCase()}`;
        if (duplicateKeys.has(key)) {
            const error = new Error('No repitas el mismo banco y número de cuenta para este usuario.');
            error.statusCode = 422;
            throw error;
        }
        duplicateKeys.add(key);
    }
    if (accounts.length) {
        const bankIds = [...new Set(accounts.map(account => account.id_bank))];
        const activeBanks = await Bank.findAll({ where: { id: bankIds, status: true }, attributes: ['id'], transaction });
        if (activeBanks.length !== bankIds.length) {
            const error = new Error('Selecciona únicamente bancos activos.');
            error.statusCode = 422;
            throw error;
        }
    }
    await UserBankAccount.destroy({ where: { id_user: idUser }, transaction });
    if (accounts.length) await UserBankAccount.bulkCreate(accounts.map((account, index) => ({
        id_user: idUser, id_bank: account.id_bank, account_number: account.account_number,
        is_primary: index === 0, status: true,
    })), { transaction });
};

const getUsers = async (req = request, res = response) => {
    try {
        const {query, page, limit, type, status,orderNew} = req.query;
        const optionsDb = {
            attributes: { exclude: ['password','createdAt'] },
            order: [orderNew],
            where: {
                status,
                role:{
                    [Op.ne]: 'DESARROLLADOR'
                }
            },
            include: [
                { association: 'assign_permission',required: false , attributes:{ exclude: ['createdAt','updatedAt','id_user']}},
                { association: 'assign_shift',required: false, attributes: { exclude: ['createdAt','updatedAt','id_user']}},
                { association: 'assign_sucursales',required: false, where: { status: true},attributes: { exclude: ['createdAt','updatedAt','id_user']}},
                { association: 'bank_accounts', required: false, where: { status: true }, attributes: { exclude: ['createdAt','updatedAt','id_user'] }, include: [{ association: 'bank', attributes: ['id','name'] }] }
            ]
        };
        let users = await paginate(User, page, limit, type, query, optionsDb); 
        res.status(200).json({
            ok: true,
            users
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const newUser = async (req = request, res = response ) => {
    const transaction = await sequelize.transaction();
    try {
        const { bank_accounts, ...body } = req.body;
        if (bank_accounts !== undefined && req.userAuth?.role !== 'ADMINISTRADOR') {
            await transaction.rollback();
            return res.status(403).json({ ok: false, errors: [{ msg: 'Solo un administrador puede asignar cuentas bancarias a usuarios.' }] });
        }
        const salt = bcrypt.genSaltSync();
        body.password = bcrypt.hashSync(body.password, salt);
        const userNew = await User.create(body, { transaction });
        if (bank_accounts !== undefined) await replaceUserBankAccounts(userNew.id, userNew, bank_accounts, transaction);
        await transaction.commit();
        await ensureProviderRegistrationPermission(userNew);
        const token = await generarJWT(userNew.id);
        res.status(201).json({
            ok: true,
            userNew,
            token
        });
    } catch (error) {
        if (!transaction.finished) await transaction.rollback();
        console.log(error);
        if (error.statusCode) return res.status(error.statusCode).json({ ok: false, errors: [{ msg: error.message }] });
        return res.status(error.statusCode || 500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const updateUser = async (req = request, res = response) => {
    const transaction = await sequelize.transaction();
    try {
        const { id } = req.params;
        const { bank_accounts, ...body } = req.body;
        if (bank_accounts !== undefined && req.userAuth?.role !== 'ADMINISTRADOR') {
            await transaction.rollback();
            return res.status(403).json({ ok: false, errors: [{ msg: 'Solo un administrador puede asignar cuentas bancarias a usuarios.' }] });
        }
        const user = await User.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!user) {
            await transaction.rollback();
            return res.status(404).json({ ok: false, errors: [{ msg: 'El usuario no existe.' }] });
        }
        if (body.password) {
            const salt = bcrypt.genSaltSync();
            body.password = bcrypt.hashSync(body.password, salt);
        } else {
            delete body.password;
        }
        keepAdministratorRole(user, body);
        const previousRole = user.role;
        await user.update(body, { transaction });
        if (bank_accounts !== undefined) await replaceUserBankAccounts(user.id, user, bank_accounts, transaction);
        await transaction.commit();
        if (previousRole !== user.role) await ensureProviderRegistrationPermission(user);
        return res.status(201).json({
            ok: true,
            msg: 'Usuario modificado exitosamente'
        });   
    } catch (error) {
        if (!transaction.finished) await transaction.rollback();
        console.log(error);
        if (error.statusCode) return res.status(error.statusCode).json({ ok: false, errors: [{ msg: error.message }] });
        return res.status(error.statusCode || 500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte` }],
        });
    }
}

const activeInactiveUser = async (req = request, res = response) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const result = await rejectAdminTarget(res, id);
        if (result.error) return result.error;
        const user = result.user;
        await user.update({status});
        res.status(201).json({
            ok: true,
            msg: status ? 'Usuario activado exitosamente' : 'Usuario inactivo exitosamente'
        });   
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const updateAssignPermissions = async (req = request, res = response) => {
    let transaction;
    try {
        transaction = await sequelize.transaction();
        const { permissions } = req.body;
        const result = await rejectAdminTarget(res, permissions[0]?.id_user);
        if (result.error) {
            await transaction.rollback();
            return result.error;
        }
        const targetUser = result.user;
        const assignedBranches = await assignSucursales.findAll({
            where: { id_user: targetUser.id, status: true }, attributes: ['id_sucursal'], transaction,
        });
        const willOperateCaja = targetUser.role === 'LIQUIDACION_CAJA' || permissions.some(isCashPermission);
        await assertNoCajaOperatorAssignedToBranches({
            userId: targetUser.id,
            userRole: targetUser.role,
            branchIds: assignedBranches.map(row => row.id_sucursal),
            willOperateCaja,
            transaction,
        });
        for (const permission of permissions) {
            const values = {
                view: permission.view,
                create: permission.create,
                update: permission.update,
                delete: permission.delete,
                reports: permission.reports,
                status: permission.status,
            };
            if (Array.isArray(permission.allowed_category_types)) {
                values.allowed_category_types = permission.allowed_category_types;
            }

            const existingPermission = await assignPermission.findOne({
                where: { id_user: permission.id_user, module: permission.module },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (existingPermission) {
                await existingPermission.update(values, { transaction });
            } else {
                await assignPermission.create({ ...permission, ...values }, { transaction });
            }
        }
        await transaction.commit();
        return res.status(201).json({
            ok: true,
            msg: 'Permisos exitosamente asignados'
        });   
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.log(error);
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const updateAssignShift = async (req = request, res = response) => {
    try {
        const { shifts } = req.body;
        const result = await rejectAdminTarget(res, shifts[0]?.id_user);
        if (result.error) return result.error;
        for (const shift of shifts) {
            const assign_shift = await assignShift.update({
                number_day: shift.number_day,
                hour_start: shift.hour_start,       
                hour_end: shift.hour_end,       
                status: shift.status       
            },{where: {id_user:shift.id_user,day:shift.day}});
            if(!assign_shift[0]){
                await assignShift.create(shift);
            } 
        }
        return res.status(201).json({
            ok: true,
            msg: 'Horarios exitosamente asignados'
        });   
    } catch (error) {
        console.log(error);
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const updateAssignSucursales = async (req = request, res = response) => {
    let transaction;
    try {
        const { sucursales } = req.body;
        const result = await rejectAdminTarget(res, sucursales[0]?.id_user);
        if (result.error) return result.error;
        transaction = await sequelize.transaction();
        const targetUser = result.user;
        const existing = await assignSucursales.findAll({ where: { id_user: targetUser.id }, transaction });
        const nextStatus = new Map(existing.map(row => [Number(row.id_sucursal), row.status === true]));
        for (const sucursal of sucursales) nextStatus.set(Number(sucursal.id_sucursal), sucursal.status === true);
        const nextBranchIds = [...nextStatus.entries()].filter(([, active]) => active).map(([id]) => id);
        const willOperateCaja = await hasCajaOperatorAccess(targetUser, transaction);
        await assertNoCajaOperatorAssignedToBranches({
            userId: targetUser.id,
            userRole: targetUser.role,
            branchIds: nextBranchIds,
            willOperateCaja,
            transaction,
        });
        for (const sucursal of sucursales) {
            const assign_sucursal = await assignSucursales.update({
                status: sucursal.status       
            },{where: {id_user:targetUser.id,id_sucursal:sucursal.id_sucursal}, transaction});
            if(!assign_sucursal[0]){
                await assignSucursales.create(sucursal, { transaction });
            } 
        }
        await transaction.commit();
        return res.status(201).json({
            ok: true,
            msg: 'Sucursal exitosamente asignados'
        });   
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.log(error);
        if (error.statusCode) return res.status(error.statusCode).json({ ok: false, errors: [{ msg: error.message, code: error.code }] });
        return res.status(500).json({
          ok: false,
          errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
        });
    }
}

const getMyProfile = async (req = request, res = response) => {
    try {
        const id = req.userAuth?.id;
        if (!id) {
            return res.status(401).json({
                ok: false,
                errors: [{ msg: 'Usuario no autenticado' }]
            });
        }
        const user = await User.findByPk(id, {
            attributes: { exclude: ['password', 'createdAt', 'updatedAt'] },
            include: [
                { association: 'assign_permission', required: false, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } },
                { association: 'assign_shift', required: false, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } },
                { association: 'assign_sucursales', required: false, where: { status: true }, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } }
            ]
        });
        if (!user) {
            return res.status(404).json({
                ok: false,
                errors: [{ msg: 'Usuario no encontrado' }]
            });
        }
        return res.status(200).json({
            ok: true,
            user
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: 'Ocurrió un imprevisto interno | hable con soporte' }]
        });
    }
};

const updateMyProfile = async (req = request, res = response) => {
    try {
        const id = req.userAuth?.id;
        if (!id) {
            return res.status(401).json({
                ok: false,
                errors: [{ msg: 'Usuario no autenticado' }]
            });
        }
        const user = await User.findByPk(id);
        if (!user) {
            return res.status(404).json({
                ok: false,
                errors: [{ msg: 'Usuario no encontrado' }]
            });
        }

        const { cellphone, photo } = req.body;
        const updateData = {};
        if (cellphone !== undefined) {
            updateData.cellphone = cellphone;
        }
        if (photo !== undefined) {
            updateData.photo = photo;
        }

        await user.update(updateData);

        const updatedUser = await User.findByPk(id, {
            attributes: { exclude: ['password', 'createdAt', 'updatedAt'] },
            include: [
                { association: 'assign_permission', required: false, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } },
                { association: 'assign_shift', required: false, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } },
                { association: 'assign_sucursales', required: false, where: { status: true }, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } }
            ]
        });

        return res.status(200).json({
            ok: true,
            msg: 'Perfil actualizado exitosamente',
            user: updatedUser
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: 'Ocurrió un imprevisto interno | hable con soporte' }]
        });
    }
};

const changeMyPassword = async (req = request, res = response) => {
    try {
        const id = req.userAuth?.id;
        if (!id) {
            return res.status(401).json({
                ok: false,
                errors: [{ msg: 'Usuario no autenticado' }]
            });
        }
        const { current_password, new_password, confirm_password } = req.body;

        if (!current_password || !new_password) {
            return res.status(400).json({
                ok: false,
                errors: [{ msg: 'Debe ingresar la contraseña actual y la nueva contraseña' }]
            });
        }

        if (confirm_password && new_password !== confirm_password) {
            return res.status(400).json({
                ok: false,
                errors: [{ msg: 'La nueva contraseña y su confirmación no coinciden' }]
            });
        }

        if (new_password.length < 6) {
            return res.status(400).json({
                ok: false,
                errors: [{ msg: 'La nueva contraseña debe tener al menos 6 caracteres' }]
            });
        }

        const user = await User.findByPk(id);
        if (!user) {
            return res.status(404).json({
                ok: false,
                errors: [{ msg: 'Usuario no encontrado' }]
            });
        }

        const validPassword = await bcrypt.compare(current_password, user.password);
        if (!validPassword) {
            return res.status(400).json({
                ok: false,
                errors: [{ msg: 'La contraseña actual no es correcta' }]
            });
        }

        const salt = bcrypt.genSaltSync();
        const hashedPassword = bcrypt.hashSync(new_password, salt);
        await user.update({ password: hashedPassword });

        return res.status(200).json({
            ok: true,
            msg: 'Contraseña actualizada exitosamente'
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{ msg: 'Ocurrió un imprevisto interno | hable con soporte' }]
        });
    }
};

module.exports = {
    getUsers,
    newUser,
    updateUser,
    activeInactiveUser,
    updateAssignPermissions,
    updateAssignShift,
    updateAssignSucursales,
    getMyProfile,
    updateMyProfile,
    changeMyPassword
};
