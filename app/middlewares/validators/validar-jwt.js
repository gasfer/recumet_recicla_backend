const { response } = require('express');
const jwt = require('jsonwebtoken');
const { User, UserSession } = require('../../database/config');
const { verifyAssignShift } = require('../../helpers/verify-assign-user');
const { isCashPermission } = require('../../services/cashbox-operator-assignment.service');
const { resolveOperationalCompany } = require('../../helpers/decimals-value');
const { withDecimalPolicy } = require('../../helpers/decimal-operation-context');

const validarJWT = async (req, res = response, next) => {
    try {
        let token = req.header('Authorization');
        if (!token) {
            return res.status(401).json({
                ok: false,
                errors: [{
                    value: token,
                    msg: `Introduce el token en los headers | Authorization`
                }],
            });
        }

        if (token.startsWith('Bearer ')) {
            token = token.slice(7, token.length);
        }

        const { id, sid } = jwt.verify(token, process.env.JWT_SECRET);
        const user = await User.findByPk(id, {
            include: [
                { association: 'assign_permission', required: false, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } },
                { association: 'assign_shift', required: false, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user'] } },
                { association: 'assign_sucursales', required: false, where: { status: true }, attributes: { exclude: ['createdAt', 'updatedAt', 'id_user', 'status'] } }
            ]
        });
        if (!user.status) {
            return res.status(401).json({
                ok: false,
                errors: [{
                    msg: `Op's..! Al parecer ya no tienes acceso | Comunícate con tu superior`
                }],
            });
        }
        const isCashier = user.role === 'LIQUIDACION_CAJA' || (user.assign_permission || []).some(isCashPermission);
        if (isCashier && !sid) {
            return res.status(401).json({ ok: false, errors: [{ msg: 'Vuelve a iniciar sesi\u00f3n para activar el control de equipo.' }] });
        }
        if (sid) {
            const session = await UserSession.findOne({ where: { id_user: user.id, session_id: sid, is_active: true } });
            const now = new Date();
            if (!session || now.getTime() - new Date(session.last_activity_at).getTime() > 15 * 60 * 1000) {
                if (session) await session.update({ is_active: false, ended_at: now, end_reason: 'INACTIVIDAD' });
                return res.status(401).json({ ok: false, errors: [{ msg: 'La sesi\u00f3n se cerr\u00f3 por inactividad o fue cerrada por Administraci\u00f3n. Inicia sesi\u00f3n nuevamente.' }] });
            }
            if (now.getTime() - new Date(session.last_activity_at).getTime() >= 60 * 1000) {
                await session.update({ last_activity_at: now, ip_address: req.ip || req.socket?.remoteAddress || session.ip_address });
            }
            req.sessionId = sid;
        }
        if (!verifyAssignShift(user.assign_shift) && user.role !== 'ADMINISTRADOR') {
            return res.status(401).json({
                ok: false,
                errors: [{
                    msg: `Op's..! Al parecer no tienes turno asignado | Comunícate con tu superior`
                }],
            });
        }
        let { field_sort, order } = req.query;
        field_sort = field_sort || 'id'; order = order || 'DESC';
        const orderNew = field_sort.includes('.')
            ? field_sort.split('.').concat(order)
            : [field_sort, order];
        req.query.orderNew = orderNew;
        req.userAuth = user;
        const company = await resolveOperationalCompany();
        req.decimalPolicy = { companyId: company.id, places: Number(company.decimals), inventory: /\/(transfers|transfer-review-notes|kardex|stocks|stock-reconciliation)(\/|\?|$)/.test(req.originalUrl || '') };
        withDecimalPolicy(req.decimalPolicy, next);
    } catch (error) {
        console.log(error);
        return res.status(error.statusCode || 401).json({
            ok: false,
            errors: [{ msg: error.statusCode ? error.message : `Opps..! Al parecer ya venció tu sesión` }],
        });
    }
}

const getMapSortOrder = () => {

}

module.exports = {
    validarJWT
}
