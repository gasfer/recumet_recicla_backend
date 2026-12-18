const { buildTransferDocument } = require('../../helpers/generator-pdf/transfer-voucher.document');
const { sendReportPdf } = require('../../services/pdf/report-pdf.service');
const { tabularReport } = require('../../helpers/generator-pdf/tabular-report.adapter');
const { Op } = require("sequelize");
const { Transfers, Sucursal, sequelize } = require('../../database/config');
const path = require('path');
const fs = require('fs');
const moment = require('moment');
const { whereDateForType } = require("../../helpers/where_range");
const { getReportLogoPath } = require('../../helpers/report-logo');
const { getNumberDecimal } = require('../../helpers/company');
const imagePath = getReportLogoPath();
const ExcelJS = require('exceljs');
const { response } = require("express");
const { buildTransferVoucherSummary } = require('../../helpers/transfer-reception');
const { decimalAdd, formatDecimalEsBo } = require('../../helpers/number-formatter');
const { buildStandardReportHeader } = require('../../helpers/generator-pdf/voucher-template.helper');
const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',hour: "numeric",
minute: "numeric",
second: "numeric", };

const roundQuantity = (value) => formatDecimalEsBo(value || 0, 4);

const buildTransferTraceability = (transfer) => {
    const notes = transfer.reviewNotes || [];
    const assignedTo = [...new Set(notes.map(note => note.assignedUser?.full_names).filter(Boolean))].join(', ');
    const consolidatedBy = [...new Set(notes.map(note => note.resolvedUser?.full_names).filter(Boolean))].join(', ');
    const authorizedBy = [...new Set(notes.flatMap(note => note.resolutionActions || []).map(action => action.approvedUser?.full_names).filter(Boolean))].join(', ');
    return [
        `Envia: ${transfer.user_send?.full_names || '-'}`,
        `Transporta: ${transfer.transport_responsible || '-'}`,
        `Pesa salida: ${transfer.sendWeighingUser?.full_names || '-'}`,
        `Recibe: ${transfer.user_received?.full_names || '-'}`,
        `Pesa recepcion: ${transfer.receivedWeighingUser?.full_names || '-'}`,
        `Revision asignada: ${assignedTo || '-'}`,
        `Consolida: ${consolidatedBy || '-'}`,
        `Autoriza: ${authorizedBy || '-'}`,
    ].join('\n');
};

moment.locale('es'); 

const generatePdfReports = async (req = request, res = response) => {
    try {
        const { filterBy, date1, date2} = req.query;
        const transfers = await returnDataTransfer(req.query);
        let dataPdf = dataPdfReturn(req.userAuth); //PDF 
        let total = 0;
        transfers.forEach(transfer => {
            total += Number(transfer.quantity_product);
            const tableData = [
                {text:transfer?.cod, fontSize:9}, 
                {text:moment(transfer?.date_send).format('DD/MM/YYYY HH:mm:ss'), fontSize:9}, 
                {text:transfer?.date_received ? moment(transfer?.date_received).format('DD/MM/YYYY HH:mm:ss') : '', fontSize:9}, 
                {text:transfer?.observations_send, fontSize:8}, 
                {text:transfer?.observations_received, fontSize:8}, 
                {text:transfer?.sucursal_send.name, fontSize:9}, 
                {text:transfer?.sucursal_received.name, fontSize:9}, 
            {text:transfer?.status == 'PENDING' ? 'PENDIENTE' : 'RECEPCIONADO', fontSize:9},
            {text:buildTransferTraceability(transfer), fontSize:7},
            ];
            dataPdf[5].table.body.push(tableData);
        });
        const formatDate1 = filterBy == 'MONTH' ? 'MM' : filterBy == 'YEAR' ? 'YYYY' : 'DD-MM-YYYY'; 
        const formatDate2 = filterBy == 'MONTH' ? 'YYYY' : 'DD-MM-YYYY';
        const document = tabularReport(dataPdf[5].table, {
            title: 'REPORTE DE TRASLADOS', paper: 'A4', orientation: 'landscape',
            company: await resolveReportCompany(req.query.id_sucursal_send),
            filters: ['Período: ' + [date1, date2].filter(Boolean).join(' / '), 'Impreso por: ' + (req.userAuth?.full_names || '')],
            date: new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' }).format(new Date()),
        });
        await sendReportPdf(res, document, 'transfers-generatePdfReports.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'Error al generar el reporte PDF de traslados' });
    }
}

const resolveReportCompany = async idSucursal => {
    const id = Number(idSucursal);
    if (!Number.isInteger(id) || id <= 0) return { branchName: 'CASA MATRIZ' };
    const branch = await Sucursal.findByPk(id, { include: [{ association: 'company', attributes: ['nit', 'email'] }] });
    return branch ? { branchName: branch.name, city: branch.city, nit: branch.company?.nit, email: branch.email || branch.company?.email } : { branchName: 'CASA MATRIZ' };
};

const dataPdfReturn = (auth) => [
    ...buildStandardReportHeader({ title: 'REPORTE DE TRASLADOS', auth, details: 'Reporte generado con los parámetros establecidos' }),
    {
        style: 'tableReport',
        absolutePosition: { x:20, y: 95 },
        table: {
            headerRows: 1,
            widths: [48,52,52,85,85,68,68,55,150],
            body: [
                [
                    {text:'CÓDIGO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'FECHA ENVIÓ', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'FECHA RECEPCIÓN', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'OBSERVACIÓN ENVIÓ', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'OBSERVACIÓN RECEPCIÓN', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'SUCURSAL ENVIÓ', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'SUCURSAL RECEPCIÓN', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'ESTADO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'TRAZABILIDAD', fontSize:8 ,fillColor: '#eeeeee', bold:true},
                ]
            ]   ,
            layout: 'lightHorizontalLines'
        }
    }
];

const generateExcelReports = async (req = request, res = response) => {
  try {
    const transfers = await returnDataTransfer(req.query);
    let transfers_data = [];
    if (transfers.length == 0) {
    transfers_data.push({
        CÓDIGO: '',
        FECHA_ENVIÓ: '',
        FECHA_RECEPCIÓN: '',
        OBSERVACIÓN_ENVIÓ: '',
        OBSERVACIÓN_RECEPCIÓN: '',
        SUCURSAL_ENVIÓ: '',
        SUCURSAL_RECEPCIÓN: '',
        ESTADO: '',
        RESPONSABLE_ENVIO_Y_PESAJE: '',
        RESPONSABLE_TRANSPORTE: '',
        RESPONSABLE_RECEPCION_Y_PESAJE: '',
        REVISION_ASIGNADA_A: '',
        REVISION_CONSOLIDADA_POR: '',
        DIFERENCIA_AUTORIZADA_POR: '',
      });
    }
    transfers.forEach(transfer => {
      const tableData = {
        CÓDIGO: transfer.cod,
        FECHA_ENVIÓ: moment(transfer.date_send).format('DD/MM/YYYY HH:mm:ss') ,
        FECHA_RECEPCIÓN: transfer?.date_received ? moment(transfer?.date_received).format('DD/MM/YYYY HH:mm:ss') : '',
        OBSERVACIÓN_ENVIÓ: transfer?.observations_send,
        OBSERVACIÓN_RECEPCIÓN: transfer?.observations_received,
        SUCURSAL_ENVIÓ: transfer?.sucursal_send.name,
        SUCURSAL_RECEPCIÓN: transfer?.sucursal_received?.name,
        ESTADO: transfer?.status == 'PENDING' ? 'PENDIENTE' : 'RECEPCIONADO',
        RESPONSABLE_ENVIO_Y_PESAJE: transfer.send_responsible || transfer.send_weighing_responsible || '',
        RESPONSABLE_TRANSPORTE: transfer.transport_responsible || '',
        RESPONSABLE_RECEPCION_Y_PESAJE: transfer.received_responsible || transfer.received_weighing_responsible || '',
        REVISION_CONSOLIDADA_POR: (transfer.reviewNotes || []).filter(note => note.resolvedUser?.full_names).map(note => note.resolvedUser.full_names).join(', '),
        REVISION_ASIGNADA_A: [...new Set((transfer.reviewNotes || []).map(note => note.assignedUser?.full_names).filter(Boolean))].join(', '),
        DIFERENCIA_AUTORIZADA_POR: (transfer.reviewNotes || []).flatMap(note => note.resolutionActions || []).filter(action => action.approvedUser?.full_names).map(action => action.approvedUser.full_names).filter((name, index, names) => names.indexOf(name) === index).join(', '),
      }
      transfers_data.push(tableData);
    });
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(`Traslados`);
    // Agregar encabezados
    const headers = Object.keys(transfers_data[0]);
    worksheet.addRow(headers);
    // Agregar datos
    transfers_data.forEach(data => {
      const row = [];
      headers.forEach(header => {
        row.push(data[header]);
      });
      worksheet.addRow(row);
    });
    worksheet.getColumn('A').width = 15; 
    worksheet.getColumn('B').width = 20; 
    worksheet.getColumn('C').width = 20; 
    worksheet.getColumn('D').width = 60; 
    worksheet.getColumn('E').width = 60; 
    worksheet.getColumn('F').width = 40; 
    worksheet.getColumn('G').width = 40; 
    worksheet.getColumn('H').width = 25;
    worksheet.getColumn('I').width = 32;
    worksheet.getColumn('J').width = 28;
    worksheet.getColumn('K').width = 28;
    worksheet.getColumn('L').width = 28;
    worksheet.getColumn('M').width = 28;
    worksheet.getColumn('N').width = 28;
    worksheet.getColumn('O').width = 28;
    worksheet.getColumn('P').width = 28;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=traslados-report.xlsx`);
    workbook.xlsx.write(res)
      .then(() => {
        res.end();
      })
      .catch(err => {
        console.error('Error generar Excel:', err);
        res.status(500).json({ error: 'Error al crear excel' });
      })
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      ok: false,
      errors: [{ msg: `Ocurrió un imprevisto interno | hable con soporte`}],
  });
  };
}

const returnDataTransfer = async (params) => {
    const {id_sucursal_send, id_storage_send,id_storage_received, id_user_send,id_user_received, id_sucursal_received, status, filterBy, date1, date2,orderNew} = params;
    const whereDate = whereDateForType(filterBy,date1, date2, '"Transfers"."date_send"');
    const orderList = (orderNew && Array.isArray(orderNew) && orderNew.length > 0 && orderNew[0])
        ? [orderNew]
        : [['date_send', 'DESC']];
    const optionsDb = {
        order: orderList,
        where: {
            [Op.and]: [
                id_sucursal_send     ? { id_sucursal_send } : {},
                id_storage_send      ? { id_storage_send  } : {},
                id_sucursal_received ? { id_sucursal_received  } : {},
                id_storage_received  ? { id_storage_received   } : {},
                id_user_send         ? { id_user_send   } : {},
                id_user_received     ? { id_user_received   } : {},
                status               ? { status } : {},
                { date_send: whereDate }
            ]
        },
        distinct: true,
        include: [
            {association: 'sucursal_send', attributes: ['name', 'city', 'email', 'cellphone'], include: [{ association: 'company', attributes: ['nit', 'email'] }]},
            {association: 'sucursal_received', attributes: ['name']},
            {association: 'storage_send', attributes: ['name']},
            {association: 'storage_received', attributes: ['name']},
            {association: 'user_send', attributes: ['full_names']},
            {association: 'user_received', attributes: ['full_names']},
            {association: 'sendWeighingUser', attributes: ['full_names']},
            {association: 'receivedWeighingUser', attributes: ['full_names']},
            {association: 'reviewNotes', required: false, attributes: ['id', 'id_resolved_user', 'resolved_at'], include: [
                { association: 'assignedUser', attributes: ['id', 'full_names'] },
                { association: 'resolvedUser', attributes: ['id', 'full_names'] },
                { association: 'resolutionActions', attributes: ['id', 'id_user', 'id_approved_user', 'approved_at'], include: [
                    { association: 'user', attributes: ['id', 'full_names'] },
                    { association: 'approvedUser', attributes: ['id', 'full_names'] },
                ] },
            ] },
        ]
    };
    return await Transfers.findAll(optionsDb);
}

const transferVoucherIncludes = [
    {association: 'sucursal_send', attributes: ['name', 'city', 'email', 'cellphone'], include: [{ association: 'company', attributes: ['nit', 'email'] }]},
    {association: 'sucursal_received', attributes: ['name']},
    {association: 'storage_send', attributes: ['name']},
    {association: 'storage_received', attributes: ['name']},
    {association: 'user_send', attributes: ['full_names']},
    {association: 'user_received', attributes: ['full_names']},
    {association: 'sendWeighingUser', attributes: ['full_names']},
    {association: 'receivedWeighingUser', attributes: ['full_names']},
    {association: 'scale', attributes: ['name']},
    { association: 'detailsTransfers', include: [
        { association: 'product', attributes: ['cod', 'name'], include: [{ association: 'unit', attributes: ['name', 'siglas'] }] },
    ] },
    { association: 'reviewNotes', required: false, attributes: ['id', 'type', 'reconciliation_status', 'management_status', 'id_assigned_user', 'id_resolved_user', 'resolved_at'], include: [
        { association: 'assignedUser', attributes: ['full_names'] },
        { association: 'resolvedUser', attributes: ['full_names'] },
        { association: 'resolutionActions', attributes: ['id', 'id_user', 'id_approved_user', 'approved_at'], include: [
            { association: 'user', attributes: ['full_names'] },
            { association: 'approvedUser', attributes: ['full_names'] },
        ] },
        { association: 'details', attributes: ['id', 'id_detail_transfer', 'reconciliation_status', 'quantity_difference', 'quantity_resolved'], include: [
            { association: 'inventoryHolds', attributes: ['quantity', 'disposition'] },
        ] },
    ] },
];

const printTransferVoucher = async (req = request, res = response) =>{
    try {
        const { id_transfer } = req.params;
        const transfer = await Transfers.findByPk(id_transfer, { include: transferVoucherIncludes });
        if (!transfer) return res.status(404).json({ ok: false, errors: [{ msg: 'El traslado no existe.' }] });

        const decimal = await getNumberDecimal();
        await sendReportPdf(res, buildTransferDocument(transfer, undefined, [], decimal), `guia-traslado-${transfer.cod}.pdf`);
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo generar la Guía de traslado.' }] });
    }
}

const printTransferReceptionVoucher = async (req = request, res = response) => {
    try {
        const { id_transfer } = req.params;
        const transfer = await Transfers.findByPk(id_transfer, { include: transferVoucherIncludes });
        if (!transfer) return res.status(404).json({ ok: false, errors: [{ msg: 'El traslado no existe.' }] });
        if (transfer.status !== 'RECEIVED') return res.status(409).json({ ok: false, errors: [{ msg: 'La Guía de recepción sólo está disponible para traslados recibidos.' }] });

        const voucherSummary = buildTransferVoucherSummary(transfer.detailsTransfers, transfer.status, transfer.reviewNotes || []);
        const decimal = await getNumberDecimal();
        await sendReportPdf(res, buildTransferDocument(transfer, voucherSummary, [], decimal), `guia-recepcion-${transfer.cod}.pdf`);
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo generar la Guía de recepción.' }] });
    }
};

// Una fila por detalle físico. Las notas y sus acciones no multiplican el peso.
const receptionDifferences = async (req, res) => {
    const { from, to, product = '', category = '', kind = '', format, origin = '' } = req.query;
    const branch = Number(req.query.id_sucursal);
    if (!Number.isSafeInteger(branch) || branch <= 0 || (from && !moment(from, 'YYYY-MM-DD', true).isValid()) ||
        (to && !moment(to, 'YYYY-MM-DD', true).isValid()) || (from && to && from > to) || !['', 'MERMA', 'EXCEDENTE'].includes(kind) ||
        (format && !['pdf', 'xlsx'].includes(format)) ||
        ['id_product','id_category'].some(key => req.query[key] && (!Number.isSafeInteger(Number(req.query[key])) || Number(req.query[key]) < 1))) {
        return res.status(422).json({ msg: 'Revise la sucursal y el período.' });
    }
    try {
        const rows = await sequelize.query(`
          WITH weights AS (
            SELECT to_char(t.date_received AT TIME ZONE 'America/La_Paz','DD/MM/YYYY') AS fecha,
                t.cod AS traslado, s.name AS origen,
                coalesce(d.receipt_rule->>'code', p.cod) AS codigo,
                coalesce(d.receipt_rule->>'name', p.name) AS producto,
                coalesce(d.receipt_rule->>'categoryName', c.name) AS categoria,
                coalesce(d.receipt_rule->>'unit', u.siglas) AS unidad,
                d.quantity AS enviado, d.quantity_received AS recibido,
                CASE WHEN d.quantity_received < d.quantity THEN 'MERMA' ELSE 'EXCEDENTE' END AS tipo,
                abs(d.quantity_received - d.quantity) AS cantidad,
                CASE WHEN d.tolerance_decision IN ('ACEPTADO','ACCEPTED') THEN 'Automática'
                     WHEN EXISTS (SELECT 1 FROM transfer_review_note_details nd
                      JOIN transfer_review_notes n ON n.id=nd.id_transfer_review_note
                      WHERE nd.id_detail_transfer=d.id AND n.management_status <> 'ELIMINADA'
                      AND nd.reconciliation_status <> 'COMPLETADO') THEN 'En revisión'
                     ELSE 'Registrada' END AS estado, t.date_received, d.id
            FROM transfers t JOIN details_transfers d ON d.id_transfer=t.id
            JOIN products p ON p.id=d.id_product LEFT JOIN categories c ON c.id=p.id_category
            LEFT JOIN units u ON u.id=p.id_unit JOIN sucursals s ON s.id=t.id_sucursal_send
            WHERE t.status='RECEIVED' AND t.id_sucursal_received=$1
              AND ($2::date IS NULL OR t.date_received >= ($2::date::timestamp AT TIME ZONE 'America/La_Paz'))
              AND ($3::date IS NULL OR t.date_received < (($3::date+1)::timestamp AT TIME ZONE 'America/La_Paz'))
              AND ($9::integer IS NULL OR p.id=$9) AND ($10::integer IS NULL OR p.id_category=$10)
              AND d.quantity_received IS NOT NULL AND d.status IS NOT FALSE
              AND ($7::text='' OR t.id_sucursal_send::text=$7)
          )
          SELECT * FROM weights WHERE ($4::text='' OR tipo=$4 OR $8::boolean)
            AND (cantidad > 0 OR $8::boolean)
            AND concat_ws(' ',codigo,producto) ILIKE '%' || $5 || '%'
            AND coalesce(categoria,'') ILIKE '%' || $6 || '%'
          ORDER BY date_received,id`, { bind: [branch, from || null, to || null, kind, product, category, origin, req.query.summary === 'true', req.query.id_product || null, req.query.id_category || null], type: 'SELECT' });
        let headers = ['Fecha','Traslado','Origen','Código','Producto','Categoría','UM','Enviado','Recibido','Tipo','Cantidad','Estado'];
        const totals = new Map();
        let body = rows.filter(row => Number(row.cantidad) > 0 && (!kind || row.tipo === kind)).map(row => {
            const key = row.tipo + ' · ' + row.unidad;
            totals.set(key, decimalAdd(totals.get(key) || 0, row.cantidad));
            return [row.fecha,row.traslado,row.origen,row.codigo,row.producto,row.categoria,row.unidad,
                Number(row.enviado),Number(row.recibido),row.tipo,Number(row.cantidad),row.estado];
        });
        for (const [key, value] of totals) body.push(['TOTAL','','','','','','','','',key,Number(value),'']);
        if (req.query.summary === 'true') {
            const groups = new Map();
            for (const row of rows) {
                const month = row.fecha.slice(3);
                const key = JSON.stringify([month, row.codigo, row.producto, row.categoria, row.unidad]);
                const group = groups.get(key) || { sent: 0, MERMA: 0, EXCEDENTE: 0 };
                group.sent = decimalAdd(group.sent, row.enviado);
                group[row.tipo] = decimalAdd(group[row.tipo], row.cantidad);
                groups.set(key, group);
            }
            headers = ['Mes','Código','Producto','Categoría','UM','Enviado','Tipo','Cantidad','% enviado'];
            body = [];
            for (const [key, group] of groups) {
                for (const type of ['MERMA','EXCEDENTE']) {
                    if (group[type] && (!kind || type === kind)) {
                        body.push([...JSON.parse(key), group.sent, type, group[type],
                            group.sent ? Number((100 * group[type] / group.sent).toFixed(4)) : '—']);
                    }
                }
            }
        }
        if (format === 'xlsx') {
            const book = new ExcelJS.Workbook();
            const sheet = book.addWorksheet('Diferencias');
            sheet.addRows([headers, ...body]);
            const { REPORT_COLORS, solidFill, reportThinBorder } = require('../../constants/report-style.constants');
            sheet.eachRow((row, index) => row.eachCell(cell => {
                cell.font = { name: 'Arial', size: 10, bold: index === 1 || row.getCell(1).value === 'TOTAL', color: { argb: REPORT_COLORS.text } };
                cell.fill = solidFill(index === 1 ? REPORT_COLORS.subheader : row.getCell(1).value === 'TOTAL' ? REPORT_COLORS.total : index % 2 ? REPORT_COLORS.alternateRow : REPORT_COLORS.row);
                cell.border = reportThinBorder;
                cell.alignment = { vertical: 'middle', wrapText: true };
                if (typeof cell.value === 'number') cell.numFmt = '#,##0.0000';
            }));
            sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: headers.length } };
            sheet.columns.forEach(column => { column.width = 19; });
            sheet.views = [{ state: 'frozen', ySplit: 1 }];
            res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            return res.send(await book.xlsx.writeBuffer());
        }
        if (format === 'pdf') {
            return await sendReportPdf(res, tabularReport({ body: [headers, ...body] }, {
                title: 'DIFERENCIAS DE RECEPCIÓN', paper: 'A4', orientation: 'landscape',
                company: await resolveReportCompany(branch), filters: [from + ' — ' + to],
            }), 'diferencias.pdf');
        }
        return res.json({ headers, body });
    } catch (error) {
        console.error('Diferencias de recepción', error);
        return res.status(500).json({ msg: 'No se pudo consultar el período.' });
    }
};

module.exports = {
    receptionDifferences,
    generatePdfReports,
    generateExcelReports,
    printTransferVoucher,
    printTransferReceptionVoucher,
}
