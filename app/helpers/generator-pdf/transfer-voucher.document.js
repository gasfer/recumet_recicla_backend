const moment = require('moment');
const { decimalAdd, formatDecimalEsBo } = require('../number-formatter');
const { companyData, field } = require('./operation-voucher.document');
const quantity = (value, decimal) => value === '-' ? '-' : formatDecimalEsBo(value || 0, decimal);
const buildTransferDocument = (transfer, summary, reviewNotes = [], decimal = 2) => {
    const reception = Boolean(summary);
    const notes = transfer.reviewNotes || reviewNotes || [];
    const consolidatedBy = [...new Set(notes.map((note) => note.resolvedUser?.full_names).filter(Boolean))].join(', ');
    const authorizedBy = [...new Set(notes.flatMap((note) => note.resolutionActions || []).map((action) => action.approvedUser?.full_names).filter(Boolean))].join(', ');
    const details = transfer.detailsTransfers || [];
    const columns = reception ? ['PRODUCTO', 'UND', 'ENVIADO', 'RECIBIDO', 'DIFERENCIA', 'DIF. %', 'OBS.'].map((label, index) => ({ label, width: index === 0 ? 120 : index === 6 ? 100 : 58 })) : [{ label: 'CÓDIGO', width: 55 }, { label: 'DETALLE', width: 160 }, { label: 'UND', width: 35 }, { label: 'CANT.', width: 55, align: 'right' }];
    const rows = reception ? summary.rows.map((row, index) => [`${details[index]?.product?.cod || ''} - ${details[index]?.product?.name || ''}`, details[index]?.product?.unit?.siglas, quantity(row.sent, decimal), quantity(row.received, decimal), quantity(row.difference, decimal), row.differencePercentage, row.observation]) : details.map(detail => [detail.product?.cod, detail.product?.name, detail.product?.unit?.siglas, quantity(detail.quantity, decimal)]);
    rows.push({ kind: 'total', cells: reception ? ['PESOS TOTALES', summary.units.join(','), quantity(summary.totals.sent, decimal), quantity(summary.totals.received, decimal), quantity(summary.totals.difference, decimal), '', ''] : [{ text: 'PESOS TOTALES', span: 2 }, '', [...new Set(details.map(detail => detail.product?.unit?.siglas).filter(Boolean))].join(','), quantity(details.reduce((sum, detail) => decimalAdd(sum, detail.quantity || 0, 4), 0), decimal)] });
    const sections = [{ title: 'DETALLE DE PRODUCTOS', columns, rows }];
    return {
        variant: 'voucher', panelLayout: reception ? 'three-columns' : 'two-columns', title: reception ? 'GUÍA DE RECEPCIÓN' : 'GUÍA DE TRASLADO', reference: transfer.cod,
        date: moment(reception ? transfer.date_received : transfer.date_send).format('DD/MM/YYYY HH:mm:ss'), company: companyData(transfer.sucursal_send),
        paper: details.length <= 6 ? 'HALF_LETTER' : 'LETTER', orientation: reception ? 'landscape' : 'portrait',
        panels: [
            { title: 'RUTA DEL TRASLADO', fields: [field('Sucursal origen', transfer.sucursal_send?.name), field('Almacén origen', transfer.storage_send?.name), field('Sucursal destino', transfer.sucursal_received?.name), field('Almacén destino', transfer.storage_received?.name), field('Fecha de envío', moment(transfer.date_send).format('DD/MM/YYYY HH:mm:ss'))].filter(item => item.value !== '') },
            { title: 'ENVÍO: REGISTRO Y RESPONSABLES', fields: [
                field('Usuario que registró el envío', transfer.user_send?.full_names),
                field('Responsable de envío y pesaje de salida', transfer.send_responsible || transfer.send_weighing_responsible),
                field('Responsable traslado', transfer.transport_responsible),
                field('P/' + transfer.type_registry + ' N.º', transfer.registry_number),
                field('Balanza', transfer.scale?.name),
            ].filter(item => item.value !== '') },
            ...(reception ? [{ title: 'RECEPCIÓN Y CONCILIACIÓN', fields: [
                field('Usuario que registró la recepción', transfer.user_received?.full_names),
                field('Responsable de recepción y pesaje', transfer.received_responsible || transfer.received_weighing_responsible),
                field('Consolidó revisión', consolidatedBy),
                field('Autorizó diferencia', authorizedBy),
                field('Revisión cerrada', notes.some((note) => note.resolved_at) ? 'Sí' : 'No'),
            ].filter(item => item.value !== '') }] : []),
        ], sections,
        observations: `OBSERVACIONES ENVÍO: ${transfer.observations_send || ''}${reception ? '\nOBSERVACIONES RECEPCIÓN: ' + (transfer.observations_received || '') : ''}`,
        signatures: [{ role: 'FIRMA DE ENTREGA' }, { role: 'FIRMA DE RECEPCION' }],
    };
};
module.exports = { buildTransferDocument };
