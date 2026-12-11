const bcrypt = require('bcrypt');
const generarJWT = require('../helpers/jwt');
const { response } = require('express');
const { User, History } = require('../database/config');
const { getNumberDecimal } = require('../helpers/company');
const { verifyAssignShift } = require('../helpers/verify-assign-user');
const { sequelize, UserSession } = require('../database/config');
const { randomUUID } = require('crypto');
const { isCashPermission } = require('../services/cashbox-operator-assignment.service');

const isCashier = user => user?.role === 'LIQUIDACION_CAJA'
    || (user?.assign_permission || []).some(isCashPermission);

const deviceLabel = req => {
    const explicit = String(req.body?.device_name || '').trim();
    if (explicit) return explicit.slice(0, 160);
    const agent = String(req.get('user-agent') || 'Equipo desconocido');
    const browser = /Edg\//.test(agent) ? 'Microsoft Edge' : /Chrome\//.test(agent) ? 'Google Chrome'
        : /Firefox\//.test(agent) ? 'Mozilla Firefox' : /Safari\//.test(agent) ? 'Safari' : 'Navegador';
    const platform = /Windows/i.test(agent) ? 'Windows' : /Android/i.test(agent) ? 'Android'
        : /iPhone|iPad/i.test(agent) ? 'iOS' : /Mac OS/i.test(agent) ? 'macOS' : /Linux/i.test(agent) ? 'Linux' : 'Equipo';
    return `${browser} · ${platform}`;
};

const login = async (req, res = response) => {
    const {email, password} = req.body;
    try {
        const historyData = {
            module: 'AUTENTICACION',
            query: JSON.stringify({email}),
            status: true
        };
        let user = await User.findOne({
            where:{ email },
            attributes: {exclude: ['updatedAt','createdAt']},
            include: [
                { association: 'assign_permission', required:false, attributes:{ exclude: ['createdAt','updatedAt','id_user','status']}},
                { association: 'assign_shift',required:false, attributes: { exclude: ['createdAt','updatedAt','id_user']}},
                { association: 'assign_sucursales',required:false, where: { status: true}, attributes: { exclude: ['createdAt','updatedAt','id_user','status']}}
            ]
        });
        if(!user) {
            await History.create({ ...historyData, type: 'NO EXISTE USUARIO', description: `SE INTENTO AUTENTICAR UN USUARIO NO EXISTENTE: ${email}` });
            return res.status(401).json({
                ok: false,
                errors: [{
                        msg: `El correo y/o contraseña son incorrectos`
                    }],
            });
        }
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword){
            await History.create({ ...historyData, id_user: user.id, type: 'CONTRASEÑA INCORRECTA', description: `SE INTENTO AUTENTICAR EL USUARIO ${user.full_names} SIN ÉXITO YA QUE NO ES LA CONTRASEÑA CORRECTA` });
            return res.status(401).json({
                ok: false,
                errors: [{
                        msg: `El correo y/o contraseña son incorrectos`
                    }],
            });
        }
        if (!user.status){
            await History.create({ ...historyData, id_user: user.id, type: 'USUARIO INACTIVO', description: `SE INTENTO AUTENTICAR EL USUARIO ${user.full_names} SIN ÉXITO YA QUE SE ENCUENTRA EN ESTADO INACTIVO` });
            return res.status(401).json({
                ok: false,
                errors: [{
                        msg: `Op's..! Al parecer ya no tienes acceso | Comunícate con tu superior`
                    }],
            });
        }
        if(!verifyAssignShift(user.assign_shift)  && user.role != 'ADMINISTRADOR'){
            await History.create({ ...historyData, id_user: user.id, type: 'HORARIO NO ASIGNADO', description: `SE INTENTO AUTENTICAR EL USUARIO ${user.full_names} SIN ÉXITO YA QUE NO PUEDE INGRESAR POR SUS TURNOS` });
            return res.status(401).json({
                ok: false,
                errors: [{
                        msg: `Op's..! Al parecer no tienes turno asignado | Comunícate con tu superior`
                    }],
            });
        }
        let sessionId = null;
        if (isCashier(user)) {
            const transaction = await sequelize.transaction();
            try {
                await User.findByPk(user.id, { transaction, lock: transaction.LOCK.UPDATE });
                const now = new Date();
                const existing = await UserSession.findOne({
                    where: { id_user: user.id, is_active: true }, transaction, lock: transaction.LOCK.UPDATE,
                });
                if (existing && now.getTime() - new Date(existing.last_activity_at).getTime() > 15 * 60 * 1000) {
                    await existing.update({ is_active: false, ended_at: now, end_reason: 'INACTIVIDAD' }, { transaction });
                } else if (existing) {
                    const sessionAction = String(req.body?.session_action || '').toLowerCase();
                    if (!['resume', 'replace'].includes(sessionAction)) {
                        await transaction.rollback();
                        return res.status(409).json({ ok: false, session_conflict: true,
                            active_session: { device_name: existing.device_name, id_sucursal: existing.id_sucursal, started_at: existing.started_at },
                            errors: [{ msg: `Tienes una sesi\u00f3n activa en ${existing.device_name || 'otro equipo'}${existing.id_sucursal ? ` (sucursal ${existing.id_sucursal})` : ''}.` }],
                        });
                    }
                    if (sessionAction === 'resume') {
                        // Keep its original start time and Caja association, while rotating
                        // the token id so the previous browser cannot keep using the session.
                        sessionId = randomUUID();
                        await existing.update({ session_id: sessionId, device_name: deviceLabel(req),
                            user_agent: req.get('user-agent') || null, ip_address: req.ip || req.socket?.remoteAddress || null,
                            last_activity_at: now, ended_at: null, end_reason: null }, { transaction });
                    } else {
                        await existing.update({ is_active: false, ended_at: now, end_reason: 'REEMPLAZADA POR NUEVO INGRESO' }, { transaction });
                    }
                }
                if (!sessionId) {
                    sessionId = randomUUID();
                    await UserSession.create({
                        id_user: user.id, session_id: sessionId, is_active: true,
                        device_name: deviceLabel(req), user_agent: req.get('user-agent') || null,
                        ip_address: req.ip || req.socket?.remoteAddress || null,
                        started_at: now, last_activity_at: now,
                    }, { transaction });
                }
                await transaction.commit();
            } catch (sessionError) {
                if (!transaction.finished) await transaction.rollback();
                if (sessionError.name === 'SequelizeUniqueConstraintError') {
                    return res.status(409).json({ ok: false, errors: [{ msg: 'Este cajero ya tiene una sesi\u00f3n activa en otro equipo.' }] });
                }
                throw sessionError;
            }
        }
        const [decimals, token] = await Promise.all([getNumberDecimal(), generarJWT(user.id, sessionId)]);
        delete user.dataValues.password;
        await History.create({ ...historyData, id_user: user.id, type: 'INGRESO AL SISTEMA', description: `EL USUARIO: ${user.full_names} INGRESO AL SISTEMA` });
        res.status(200).json({
            ok: true,
            user,
            token,
            company: { decimals }
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({
            ok: false,
            errors: [{
                msg: `Ocurrió un imprevisto interno | hable con soporte`
            }],
        });
    }
}


const renewToken = async (req , res = response) => {
    try {
        const id = req.userAuth.id;
        const decimals = await getNumberDecimal();
        const sessionId = req.sessionId || null;
        const token = await generarJWT(id, sessionId);
        const user = await User.findByPk(id, { include: [
            { association: 'assign_permission', required:false, attributes:{ exclude: ['createdAt','updatedAt','id_user','status']}},
            { association: 'assign_shift', required:false, attributes: { exclude: ['createdAt','updatedAt','id_user','status']}},
            { association: 'assign_sucursales', required:false, where: { status: true}, attributes: { exclude: ['createdAt','updatedAt','id_user','status']}}
        ]});
        delete user.dataValues.password;
        res.status(200).json({
            ok: true,
            user,
            token,
            company: { decimals }
        });     
    } catch (error) {
        console.log(error);
        return res.status(401).json({
            ok: false,
            errors: [{
                    msg: `Op's..! Al parecer ya no tienes acceso | Comunícate con tu superior`
                }],
        });
    }
}

const closeSession = async (req, res = response) => {
    try {
        if (req.sessionId) {
            await UserSession.update({ is_active: false, ended_at: new Date(), end_reason: 'CIERRE DE SESION' }, {
                where: { id_user: req.userAuth.id, session_id: req.sessionId, is_active: true },
            });
        }
        return res.status(200).json({ ok: true, msg: 'Sesi\u00f3n cerrada correctamente.' });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo registrar el cierre de sesi\u00f3n.' }] });
    }
};

const updateSessionContext = async (req, res = response) => {
    try {
        const id_sucursal = Number(req.body?.id_sucursal);
        if (!Number.isInteger(id_sucursal) || id_sucursal <= 0) return res.status(422).json({ ok: false, errors: [{ msg: 'Selecciona una sucursal v\u00e1lida.' }] });
        if (req.sessionId) await UserSession.update({ id_sucursal, last_activity_at: new Date() }, {
            where: { id_user: req.userAuth.id, session_id: req.sessionId, is_active: true },
        });
        return res.status(200).json({ ok: true });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo actualizar la sucursal de la sesi\u00f3n.' }] });
    }
};

const getActiveSessions = async (req, res = response) => {
    if (!['ADMINISTRADOR', 'DESARROLLADOR'].includes(req.userAuth?.role)) return res.status(403).json({ ok: false, errors: [{ msg: 'Solo Administraci\u00f3n puede consultar sesiones activas.' }] });
    await UserSession.update({ is_active: false, ended_at: new Date(), end_reason: 'INACTIVIDAD' }, {
        where: { is_active: true, last_activity_at: { [require('sequelize').Op.lt]: new Date(Date.now() - 15 * 60 * 1000) } },
    });
    const sessions = await UserSession.findAll({
        where: { is_active: true },
        include: [{ association: 'user', attributes: ['id', 'full_names', 'email', 'role'] }],
        order: [['last_activity_at', 'DESC']],
    });
    return res.status(200).json({ ok: true, sessions });
};

const revokeSession = async (req, res = response) => {
    if (!['ADMINISTRADOR', 'DESARROLLADOR'].includes(req.userAuth?.role)) return res.status(403).json({ ok: false, errors: [{ msg: 'Solo Administraci\u00f3n puede cerrar sesiones.' }] });
    const session = await UserSession.findByPk(Number(req.params.id));
    if (!session || !session.is_active) return res.status(404).json({ ok: false, errors: [{ msg: 'La sesi\u00f3n ya no est\u00e1 activa.' }] });
    await session.update({ is_active: false, ended_at: new Date(), end_reason: 'REVOCADA POR ADMINISTRACION' });
    return res.status(200).json({ ok: true, msg: 'Sesi\u00f3n revocada.' });
};

module.exports = {
    login,
    renewToken,
    closeSession,
    updateSessionContext,
    getActiveSessions,
    revokeSession,
}
