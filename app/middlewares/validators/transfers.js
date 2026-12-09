const { validatedResponse } = require('../validated-response');
const { checkSchema } = require('express-validator');
const { idExistStorage, idExistSucursal, idExistProduct, idExistTransfer, idExistTransferPending, idExistTransferReceived, registryNumberExistTransfer } = require('./database');

const validationSchema =  {
    transfer_data: {
        isObject: true,
        isEmpty: {
            negated: true, errorMessage: "El traslado es obligatorio",
        },
        errorMessage: 'El objeto de transfer_data debe ser un objecto valido con datos del traslado'
    },
    'transfer_data.observations_send': {
        optional:{ options: {nullable: true}},
        isLength: {
            errorMessage: 'Los comentarios debe tener máximo 500 caracteres',
            options: {  max: 500},
        },
    },
    'transfer_data.total': {
        isDecimal: {
            bail: true, errorMessage: "El total tiene que ser un valor numérico",
        },
    },
    'transfer_data.id_sucursal_send': {
        custom: { options: idExistSucursal },
    },
    'transfer_data.id_storage_send': {
        custom: { options: idExistStorage },
    },
    'transfer_data.id_sucursal_received': {
        custom: { options: idExistSucursal },
    },
    'transfer_data.transport_responsible': {
        trim: true,
        notEmpty: { errorMessage: 'Indique quién es responsable de transportar la carga.' },
        isLength: { options: { min: 3, max: 160 }, errorMessage: 'El responsable del transporte debe tener entre 3 y 160 caracteres.' },
    },
    'transfer_data.send_responsible': {
        trim: true,
        notEmpty: { errorMessage: 'Indique qui\u00e9n es responsable del env\u00edo.' },
        isLength: { options: { min: 3, max: 160 }, errorMessage: 'El responsable del env\u00edo debe tener entre 3 y 160 caracteres.' },
    },
    'transfer_data.send_weighing_responsible': {
        optional: { options: { nullable: true } },
        trim: true,
        notEmpty: { errorMessage: 'Indique qui\u00e9n realiz\u00f3 el pesaje de salida.' },
        isLength: { options: { min: 3, max: 160 }, errorMessage: 'El responsable del pesaje de salida debe tener entre 3 y 160 caracteres.' },
    },
    'transfer_data.type_registry': {
        isEmpty: {
            negated: true, errorMessage: "El tipo de registro es obligatorio",
        },
    },
    'transfer_data.registry_number': {
        custom: { options: registryNumberExistTransfer },
    },
    transfer_details: {
        isArray: true,
        errorMessage: 'Los detalles son requeridos',
        isLength: {
            errorMessage: 'Mínimo un producto',
            options: { min: 1 },
        },
    },
    'transfer_details.*': {
        isObject: true,
        errorMessage: 'El objeto de items debe ser un objecto valido con detalle'
    },
    'transfer_details.*.quantity': {
        isEmpty: {
            negated: true, errorMessage: "La cantidad es necesario",
        },
        isDecimal: {
            bail: true, errorMessage: "tiene que ser un valor numérico",
        },
    },
    'transfer_details.*.cost': {
        isEmpty: {
            negated: true, errorMessage: "El costo es necesario",
        },
        isDecimal: {
            bail: true, errorMessage: "tiene que ser un valor numérico",
        },
    },
    'transfer_details.*.total': {
        isEmpty: {
            negated: true, errorMessage: "El total es necesario",
        },
        isDecimal: {
            bail: true, errorMessage: "El total sumas tiene que ser un valor numérico",
        },
    },
    'transfer_details.*.id_product': {
        custom: { options: idExistProduct },
    },
    'transfer_details.*.status': {
        isEmpty: {
            negated: true, errorMessage: "El estado es obligatorio",
        },
    },
};
const validationSchemaReceived =  {
    id_transfer: {
        custom: { options: idExistTransfer },
    },
    observations_received: {
        optional:{ options: {nullable: true}},
        isLength: {
            errorMessage: 'Los comentarios debe tener máximo 500 caracteres',
            options: {  max: 500},
        },
    },
    date_received: {
        notEmpty: { errorMessage: 'Indique la fecha y hora en que se recibió el traslado.' },
        isISO8601: {
            bail: true,
            options: { strict: true },
            errorMessage: 'La fecha de recepción no tiene un formato válido. Vuelva a seleccionarla en el calendario.',
        },
    },
    received_responsible: {
        trim: true,
        notEmpty: { errorMessage: 'Indique qui\u00e9n recibe la carga.' },
        isLength: { options: { min: 3, max: 160 }, errorMessage: 'El responsable de recepci\u00f3n debe tener entre 3 y 160 caracteres.' },
    },
    received_weighing_responsible: {
        optional: { options: { nullable: true } },
        trim: true,
        notEmpty: { errorMessage: 'Indique qui\u00e9n realiz\u00f3 el pesaje de recepci\u00f3n.' },
        isLength: { options: { min: 3, max: 160 }, errorMessage: 'El responsable del pesaje de recepci\u00f3n debe tener entre 3 y 160 caracteres.' },
    },
    id_storage_received: {
        notEmpty: { errorMessage: 'Seleccione el almacén donde ingresó el material.' },
        custom: { options: idExistStorage },
    },
};

const getValidateCreate = [
    checkSchema(validationSchema),
    validatedResponse
];

const getValidateReceived = [
    checkSchema(validationSchemaReceived),
    validatedResponse
];

const validateIdTransferPending = [
    checkSchema({
        id_transfer: { custom: { options: idExistTransferPending} },
    }),
    validatedResponse
]

const validateIdTransfer = [
    checkSchema({
        id_transfer: { custom: { options: idExistTransfer} },
    }),
    validatedResponse
]

const validateReceptionCancellation = [
    checkSchema({
        id_transfer: { custom: { options: idExistTransferReceived } },
        reason: {
            trim: true,
            isLength: {
                options: { min: 10, max: 500 },
                errorMessage: 'El motivo debe tener entre 10 y 500 caracteres',
            },
        },
    }),
    validatedResponse
]


module.exports = {
    getValidateCreate,
    validateIdTransferPending,
    getValidateReceived,
    validateIdTransfer,
    validateReceptionCancellation
}

