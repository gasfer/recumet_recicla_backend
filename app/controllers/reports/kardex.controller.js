const { sendReportPdf } = require('../../services/pdf/report-pdf.service');
const { tabularReport } = require('../../helpers/generator-pdf/tabular-report.adapter');
const { Op } = require("sequelize");
const { sequelize, ViewKardex, Sucursal } = require("../../database/config");
const path = require("path");
const fs = require("fs");
const moment = require("moment");
const { whereDateForType } = require("../../helpers/where_range");
const ExcelJS = require("exceljs");
const { getNumberDecimal } = require("../../helpers/company");
const { REPORT_COLORS, solidFill, reportThinBorder } = require('../../constants/report-style.constants');
const { enrichKardexHistory } = require("../../services/kardex-history-enrichment.service");
const { buildStandardReportHeader } = require('../../helpers/generator-pdf/voucher-template.helper');
const { selectedReportFilters } = require('../../services/report-selected-filters.service');
const { buildPhysicalKardexOrder, applyPhysicalKardexSearch, normalizePhysicalCategoryIds } = require('../../services/physical-kardex-query.service');
const { summarizePhysicalKardex, formatUnitTotals } = require('../../helpers/physical-kardex-quantity-totals');
const { exactAdd } = require('../../helpers/number-formatter');
moment.locale("es");

const { getReportLogoPath } = require('../../helpers/report-logo');
const imagePath = getReportLogoPath();

// -------------------- PDF REPORTS --------------------

const formatEuro = (value, decimal = 2) => {
    if (value === null || value === undefined) return "0";
    return Number(value).toLocaleString("de-DE", {
        minimumFractionDigits: decimal,
        maximumFractionDigits: decimal,
    });
};

const valuedText = (kardex, field, decimal = 2) => {
    if (kardex.valuation?.status !== 'VALUED') return 'SIN VALORAR';
    return formatEuro(kardex.valuation?.[field], decimal);
};

const responsibleName = (kardex) => kardex.responsible?.name || 'RESPONSABLE NO DISPONIBLE';

const generatePdfReports = async (req = request, res = response) => {
    try {
        const { filterBy, date1, date2 } = req.query;
        const kardexes = await returnDataKardex(req.query);
        await enrichKardexHistory(kardexes);
        const decimal = await getNumberDecimal();
        let dataPdf = dataPdfReturn(req.userAuth); //PDF
        kardexes.forEach((kardex) => {
            const tableData = [
                { text: kardex?.type == "INPUT" ? "ENTRADA" : "SALIDA", fontSize: 8 },
                { text: moment(kardex?.date).format("DD/MM/YYYY"), fontSize: 8 },
                { text: kardex?.detail, fontSize: 8 },
                { text: kardex?.product.name, fontSize: 8 },
                { text: kardex?.product.unit.siglas, fontSize: 8 },

                {
                    text: formatEuro(kardex?.quantity_input, decimal),
                    fontSize: 8,
                    alignment: "right",
                },
                {
                    text: formatEuro(kardex?.quantity_output, decimal),
                    fontSize: 8,
                    alignment: "right",
                },
                {
                    text: formatEuro(kardex?.saldo, decimal),
                    fontSize: 8,
                    alignment: "right",
                },

                { text: kardex?.sucursal.name, fontSize: 8 },
                { text: kardex?.storage.name, fontSize: 8 },
                { text: valuedText(kardex, 'applied_unit_cost', decimal), fontSize: 8, alignment: 'right' },
                { text: kardex.valuation?.status === 'VALUED' ? valuedText(kardex, kardex.type === 'INPUT' ? 'input_value' : 'output_value', decimal) : 'SIN VALORAR', fontSize: 8, alignment: 'right' },
                { text: responsibleName(kardex), fontSize: 8 },
            ];
            dataPdf[5].table.body.push(tableData);
        });
        const formatDate1 =
            filterBy == "MONTH" ? "MM" : filterBy == "YEAR" ? "YYYY" : "DD-MM-YYYY";
        const formatDate2 = filterBy == "MONTH" ? "YYYY" : "DD-MM-YYYY";
        const tables = dataPdf.filter(node => node?.table?.body?.length && node.table.headerRows > 0);
        const sections = tables.map(table => tabularReport(table.table, {}));
        await sendReportPdf(res, {
            title: 'REPORTE DE KARDEX', paper: 'A4', orientation: 'landscape', sections,
            company: await resolveReportCompany(req.query.id_sucursal),
            filters: ['Impreso por: ' + (req.userAuth?.full_names || ''), ...Object.entries(req.query).map(([key, value]) => key + ': ' + value)],
        }, 'generatePdfReports.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'No se pudo generar el PDF. Intente nuevamente.' });
    }
};
async function applyPhysicalOpeningBalances(kardexes, { id_sucursal, id_storage, filterBy, date1, date2 }) {
    if (!kardexes.length) return kardexes;
    const whereDate = whereDateForType(filterBy, date1, date2, '"ViewKardex"."date"');
    const firstMovements = await ViewKardex.findAll({
        attributes: ['id_product', 'id_storage', [sequelize.fn('MIN', sequelize.col('id')), 'min_id']],
        where: { [Op.and]: [
            id_sucursal ? { id_sucursal } : {},
            id_storage ? { id_storage } : {},
            { id_product: { [Op.in]: [...new Set(kardexes.map(row => row.id_product))] } },
            { date: whereDate },
        ] },
        group: ['id_product', 'id_storage'],
        raw: true,
    });
    const minIds = firstMovements.map(row => row.min_id).filter(Boolean);
    const openingRows = minIds.length ? await ViewKardex.findAll({
        attributes: ['id_product', 'id_storage', 'saldo_inicial'],
        where: { id: { [Op.in]: minIds } },
        raw: true,
    }) : [];
    const openingByProductStorage = new Map(openingRows.map(row => [`${row.id_product}:${row.id_storage}`, row.saldo_inicial || 0]));
    for (const row of kardexes) {
        const opening = openingByProductStorage.get(`${row.id_product}:${row.id_storage}`) || 0;
        row.dataValues.quantity_inicial = opening;
        row.dataValues.quantity_input = exactAdd(row.dataValues.quantity_input || 0, opening);
        row.dataValues.quantity_saldo = exactAdd(row.dataValues.quantity_saldo || 0, opening);
    }
    return kardexes;
}

async function physicalReportContext(query = {}, user = {}) {
    const filters = await selectedReportFilters({
        ...query,
        query: query.type ? '' : undefined,
        id_sucursales: query.id_sucursal || '',
        id_storages: query.id_storage || '',
        id_products: query.id_product || '',
    });
    const lines = filters.split('\n').filter(Boolean);
    const categoryTypes = (Array.isArray(query.category_types) ? query.category_types : [query.category_types])
        .map(value => String(value || '').trim()).filter(Boolean);
    if (categoryTypes.length) lines.push(`Tipo de categoría: ${categoryTypes.join(', ')}`);
    if (query.type && query.query) lines.push(`Búsqueda (${query.type}): ${query.query}`);
    if (query.field_sort) lines.push(`Orden: ${query.field_sort} ${String(query.order || 'ASC').toUpperCase()}`);
    lines.unshift(`Emitido por: ${user.full_names || 'Usuario'}`);
    const company = await resolveReportCompany(query.id_sucursal);
    return { company, filters: lines };
}

//TODO:
const generatePdfReportsKardexFisico = async (
    req = request,
    res = response
) => {
    try {
        const includeRowNumber = true;
        const decimal = await getNumberDecimal();
        const kardexes = await returnDataInputKardexFisico(req.query);
        await applyPhysicalOpeningBalances(kardexes, req.query);

        // Apply showZeroSaldo filter to match what is visible in the frontend table
        const showZeroSaldo = req.query.showZeroSaldo === 'true';
        const filteredKardexes = showZeroSaldo
            ? kardexes
            : kardexes.filter(k => Number(k.dataValues.quantity_saldo) !== 0);

        let dataPdf = dataPdfReturnKardexFisicoVerticalOnlyReciclen(
            req.userAuth,
            filteredKardexes,
            includeRowNumber,
            Math.max(22, String(Math.max(filteredKardexes.length, 1)).length * 5 + 10)
        ); //PDF

        const columnCount = 8;
        const labelColumnSpan = 5;

        let currentCategory = null;
        let categoryRows = [];

        const addCategorySubtotalRow = (categoryName, rows) => {
            const { totals } = summarizePhysicalKardex(rows);
            const subtotalRow = [
                {
                    text: `TOTAL ${categoryName.toUpperCase()}`,
                    rowKind: 'subtotal',
                    fontSize: 8,
                    bold: true,
                    fillColor: `#${REPORT_COLORS.total.slice(2)}`,
                    colSpan: labelColumnSpan,
                    margin: [5, 2, 5, 2]
                },
                ...Array(labelColumnSpan - 1).fill({}),
                {
                    text: formatUnitTotals(totals, 'quantity_input', decimal),
                    fontSize: 8,
                    bold: true,
                    fillColor: `#${REPORT_COLORS.total.slice(2)}`,
                    alignment: "right"
                },
                {
                    text: formatUnitTotals(totals, 'quantity_output', decimal),
                    fontSize: 8,
                    bold: true,
                    fillColor: `#${REPORT_COLORS.total.slice(2)}`,
                    alignment: "right"
                },
                {
                    text: formatUnitTotals(totals, 'quantity_saldo', decimal),
                    fontSize: 8,
                    bold: true,
                    fillColor: `#${REPORT_COLORS.total.slice(2)}`,
                    alignment: "right"
                }
            ];
            dataPdf[5].table.body.push(subtotalRow);
        };

        filteredKardexes.forEach((kardex, index) => {
            const categoryName = kardex.product.category.name;
            if (categoryName !== currentCategory) {
                if (currentCategory !== null) {
                    addCategorySubtotalRow(currentCategory, categoryRows);
                    // Add spacing row in pdf
                    dataPdf[5].table.body.push([
                        { text: "", colSpan: columnCount, border: [false, false, false, false] },
                        ...Array(columnCount - 1).fill({})
                    ]);
                }

                currentCategory = categoryName;
                categoryRows = [];

                const categoryRow = [
                    {
                        text: categoryName.toUpperCase(),
                        rowKind: 'group',
                        fontSize: 9,
                        bold: true,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        color: `#${REPORT_COLORS.header.slice(2)}`,
                        colSpan: columnCount,
                        margin: [5, 2, 5, 2]
                    },
                    ...Array(columnCount - 1).fill({})
                ];
                dataPdf[5].table.body.push(categoryRow);
            }

            const tableData = [
                ...(includeRowNumber ? [{ text: index + 1, rowKind: index % 2 ? 'alternate' : 'detail', fontSize: 8, alignment: "center" }] : []),
                { text: kardex?.product.cod, fontSize: 8 },
                { text: kardex?.product.name, fontSize: 8 },
                { text: kardex?.product.unit.siglas, fontSize: 8 },
                { text: kardex?.storage?.name || '—', fontSize: 8 },

                {
                    text: formatEuro(kardex?.quantity_input, decimal),
                    fontSize: 8,
                    alignment: "right",
                },
                {
                    text: formatEuro(kardex?.quantity_output, decimal),
                    fontSize: 8,
                    alignment: "right",
                },
                {
                    text: formatEuro(kardex?.dataValues.quantity_saldo, decimal),
                    fontSize: 8,
                    alignment: "right",
                },
            ];

            categoryRows.push(kardex);

            dataPdf[5].table.body.push(tableData);
        });

        // Add last category subtotal row
        if (currentCategory !== null) {
            addCategorySubtotalRow(currentCategory, categoryRows);
        }

        if (filteredKardexes.length) {
            const { totals } = summarizePhysicalKardex(filteredKardexes);
            dataPdf[5].table.body.push([
                { text: "TOTALES POR UNIDAD", rowKind: 'total', fontSize: 9, bold: true, fillColor: `#${REPORT_COLORS.grandTotal.slice(2)}`, colSpan: labelColumnSpan, margin: [5, 2, 5, 2] },
                ...Array(labelColumnSpan - 1).fill({}),
                ...['quantity_input', 'quantity_output', 'quantity_saldo'].map(field => ({
                    text: formatUnitTotals(totals, field, decimal), fontSize: 8, bold: true,
                    fillColor: `#${REPORT_COLORS.grandTotal.slice(2)}`, alignment: 'right',
                })),
            ]);
        } else {
            dataPdf[5].table.body.push([
                { text: 'Sin movimientos para los filtros seleccionados.', colSpan: columnCount, alignment: 'center', italics: true },
                ...Array(columnCount - 1).fill({}),
            ]);
        }
        const tables = dataPdf.filter(node => node?.table?.body?.length && node.table.body[0].some(cell => String(cell?.text || cell || '').trim()));
        const sections = tables.map(table => tabularReport(table.table, {}));
        const context = await physicalReportContext(req.query, req.userAuth);
        await sendReportPdf(res, {
            title: 'REPORTE DE KARDEX FÍSICO', paper: 'A4', orientation: 'landscape', sections,
            reportTheme: 'stock',
            company: context.company,
            filters: context.filters,
        }, 'generatePdfReportsKardexFisico.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'No se pudo generar el PDF. Intente nuevamente.' });
    }
};
//TODO:
const generatePdfReportsExistencia = async (req = request, res = response) => {
    try {
        const { filterBy, date1, date2 } = req.query;
        const kardexes = await returnDataKardex(req.query);
        await enrichKardexHistory(kardexes);
        const decimal = await getNumberDecimal();
        let totalFInput = 0,
            totalFOutput = 0,
            totalFSaldo = 0;
        let totalVInput = 0,
            totalVOutput = 0,
            totalVSaldo = 0;
        kardexes?.map((resp) => {
            resp.cost_price = resp.cost_unitario;
            resp.detallePrimary = resp.detail;
            totalFInput += Number(resp.quantity_input);
            totalFOutput += Number(resp.quantity_output);
            totalFSaldo += Number(resp.saldo);

            totalVInput += Number(resp.cost_input);
            totalVOutput += Number(resp.cost_output);
            totalVSaldo += Number(resp.cost_saldo);
        });
        let dataPdf = dataPdfReturnKardexExistencia(req.userAuth, kardexes); //PDF
        kardexes.forEach((kardex) => {
            const tableData = [
                { text: moment(kardex?.date).format("DD/MM/YYYY HH:mm"), fontSize: 8 },
                { text: kardex?.registry_number, fontSize: 8 },
                {
                    columns: [
                        { text: kardex?.detallePrimary, alignment: "left", fontSize: 8 },
                        { text: kardex?.sub_detail, alignment: "right", fontSize: 7 },
                    ],
                },

                {
                    text: formatEuro(kardex?.quantity_input, decimal),
                    fontSize: 8,
                    alignment: "right",
                    fillColor: "#DFF0D8",
                },
                {
                    text: formatEuro(kardex?.quantity_output, decimal),
                    fontSize: 8,
                    alignment: "right",
                    fillColor: "#F2DEDE",
                },
                {
                    text: formatEuro(kardex?.saldo, decimal),
                    fontSize: 8,
                    alignment: "right",
                    fillColor: "#D9EDF7",
                },

                {
                    text: formatEuro(kardex?.cost_unitario, decimal),
                    fontSize: 8,
                    alignment: "right",
                },

                {
                    text: formatEuro(kardex?.cost_input, decimal),
                    fontSize: 8,
                    alignment: "right",
                    fillColor: "#DFF0D8",
                },
                {
                    text: formatEuro(kardex?.cost_output, decimal),
                    fontSize: 8,
                    alignment: "right",
                    fillColor: "#F2DEDE",
                },
                {
                    text: formatEuro(kardex?.cost_saldo, decimal),
                    fontSize: 8,
                    alignment: "right",
                    fillColor: "#D9EDF7",
                },
            ];
            dataPdf[5].table.body.push(tableData);
        });

        dataPdf[5].table.body.push([
            { text: " ", fontSize: 8, colSpan: 9 },
            {},
            {},
            {},
            {},
            {},
            {},
            {},
            {},
            {},
        ]);
        dataPdf[5].table.body.push([
            { colSpan: 3, text: "Totales:", fontSize: 8, bold: true },
            {},
            {},
            {
                text: formatEuro(totalFInput, decimal),
                alignment: "right",
                fillColor: "#DFF0D8",
            },
            {
                text: formatEuro(totalFOutput, decimal),
                alignment: "right",
                fillColor: "#F2DEDE",
            },
            {
                text: formatEuro(totalFSaldo, decimal),
                alignment: "right",
                fillColor: "#D9EDF7",
            },
            {},
            {
                text: formatEuro(totalVInput, decimal),
                alignment: "right",
                fillColor: "#DFF0D8",
            },
            {
                text: formatEuro(totalVOutput, decimal),
                alignment: "right",
                fillColor: "#F2DEDE",
            },
            {
                text: formatEuro(totalVSaldo, decimal),
                alignment: "right",
                fillColor: "#D9EDF7",
            },
        ]);
        const formatDate1 =
            filterBy == "MONTH" ? "MM" : filterBy == "YEAR" ? "YYYY" : "DD-MM-YYYY";
        const formatDate2 = filterBy == "MONTH" ? "YYYY" : "DD-MM-YYYY";
        const tables = dataPdf.filter(node => node?.table?.body?.length && node.table.body[0].some(cell => String(cell?.text || cell || '').trim()));
        const sections = tables.map(table => tabularReport(table.table, {}));
        await sendReportPdf(res, {
            title: 'KARDEX DE EXISTENCIAS', paper: 'LETTER', orientation: 'landscape', sections,
            company: await resolveReportCompany(req.query.id_sucursal),
            filters: ['Impreso por: ' + (req.userAuth?.full_names || ''), ...Object.entries(req.query).map(([key, value]) => key + ': ' + value)],
        }, 'generatePdfReportsExistencia.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'No se pudo generar el PDF. Intente nuevamente.' });
    }
};

const resolveReportCompany = async idSucursal => {
    const ids = (Array.isArray(idSucursal) ? idSucursal : String(idSucursal || '').split(','))
        .map(Number).filter(id => Number.isInteger(id) && id > 0);
    if (ids.length !== 1) return { branchName: ids.length ? 'Varias sucursales' : 'CASA MATRIZ' };
    const branch = await Sucursal.findByPk(ids[0], { include: [{ association: 'company', attributes: ['nit', 'email'] }] });
    return branch ? { branchName: branch.name, city: branch.city, nit: branch.company?.nit, email: branch.email || branch.company?.email } : { branchName: 'CASA MATRIZ' };
};

const dataPdfReturn = (auth) => [
    ...buildStandardReportHeader({ title: 'REPORTE DE KARDEX', auth, details: 'Reporte generado con los parámetros establecidos' }),
    {
        style: "tableReport",
        absolutePosition: { x: 20, y: 95 },
        table: {
            headerRows: 1,
            widths: [35, 50, 65, "*", 30, 45, 45, 45, 50, 50, 50, 55, 65],
            body: [
                [
                    { text: "TIPO", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    {
                        text: "FECHA KARDEX",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                    },
                    { text: "DETALLE", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    { text: "PRODUCTO", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    { text: "UND", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    {
                        text: "CANT ENTRADA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                    },
                    {
                        text: "CANT SALIDA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                    },
                    { text: "CANT SALDO", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    {
                        text: "SUCURSAL",
                        alignment: "center",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                    },
                    {
                        text: "ALMACÉN",
                        alignment: "center",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                    },
                    { text: "COSTO APLICADO BS.", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    { text: "VALOR MOVIMIENTO BS.", fontSize: 8, fillColor: "#eeeeee", bold: true },
                    { text: "RESPONSABLE", fontSize: 8, fillColor: "#eeeeee", bold: true },
                ],
            ],
            layout: "lightHorizontalLines",
        },
    },
];
//TODO:
const dataPdfReturnKardexExistencia = (auth, kardex) => [
    ...buildStandardReportHeader({
        title: 'KARDEX DE EXISTENCIAS',
        auth,
        details: `PRODUCTO: ${kardex[0]?.product?.name || 'Sin producto'}`,
    }),
    {
        style: "tableReport",
        absolutePosition: { x: 20, y: 95 },
        table: {
            headerRows: 2,
            widths: [45, 45, "*", 55, 55, 55, 55, 60, 60, 60],
            body: [
                [
                    {
                        text: "FECHA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "N°",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "DETALLE",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "EXISTENCIAS FÍSICAS",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        colSpan: 3,
                        alignment: "center",
                    },
                    {},
                    {}, // Empty cells for colSpan
                    {
                        text: "P.U.",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        rowSpan: 2,
                        alignment: "center",
                    },
                    {
                        text: "VALORADO",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        colSpan: 3,
                        alignment: "center",
                    },
                    {},
                    {}, // Empty cells for colSpan
                    // { text: 'ALMACÉN', fontSize: 8, fillColor: '#eeeeee', bold: true, rowSpan: 2, alignment: 'center' }
                ],
                [
                    {}, // Empty cell due to rowSpan
                    {}, // Empty cell due to rowSpan
                    {}, // Empty cell due to rowSpan
                    {
                        text: "ENTRADA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        alignment: "center",
                    },
                    {
                        text: "SALIDA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        alignment: "center",
                    },
                    {
                        text: "SALDO",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        alignment: "center",
                    },
                    {}, // Empty cell due to rowSpan
                    {
                        text: "ENTRADA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        alignment: "center",
                    },
                    {
                        text: "SALIDA",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        alignment: "center",
                    },
                    {
                        text: "SALDO",
                        fontSize: 8,
                        fillColor: "#eeeeee",
                        bold: true,
                        alignment: "center",
                    },
                    // {} // Empty cell due to rowSpan
                ],
                // Add more rows here...
            ],
            layout: "lightHorizontalLines",
        },
    },
];

const dataPdfReturnKardexFisicoVerticalOnlyReciclen = (auth, kardexes, includeRowNumber = false, rowNumberColumnWidth = 22) => [
    ...buildStandardReportHeader({
        title: 'REPORTE DE KARDEX FÍSICO',
        auth,
        details: 'Consulta física de productos por almacén',
    }),
    {
        style: "tableReport",
        absolutePosition: { x: 20, y: 95 },
        table: {
            headerRows: 2,
            widths: [rowNumberColumnWidth, "auto", "*", "auto", "auto", "auto", "auto", "auto"],
            body: [
                [
                    ...(includeRowNumber ? [{
                        text: "N°",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        rowSpan: 2,
                        alignment: "center",
                    }] : []),
                    {
                        text: "CÓDIGO",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "DETALLE",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "UNIDAD",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "ALMACÉN",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        rowSpan: 2,
                    },
                    {
                        text: "FISICO",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        colSpan: 3,
                        alignment: "center",
                    },
                    {},
                    {},
                ],
                [
                    ...(includeRowNumber ? [{}] : []),
                    {},
                    {},
                    {},
                    {},
                    {
                        text: "ENTRADA",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        alignment: "center",
                    },
                    {
                        text: "SALIDA",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        alignment: "center",
                    },
                    {
                        text: "SALDO",
                        fontSize: 8,
                        fillColor: `#${REPORT_COLORS.subheader.slice(2)}`,
                        bold: true,
                        alignment: "center",
                    },
                ],
            ],
            layout: "lightHorizontalLines",
        },
    },
];

// -------------------- EXCEL REPORTS --------------------
const generateExcelReports = async (req, res) => {
    try {
        const kardexes = await returnDataKardex(req.query);
        const decimal = await getNumberDecimal();

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet("Kardex");

        const headers = [
            "TIPO",
            "FECHA_KARDEX",
            "DETALLE",
            "PRODUCTO",
            "UND",
            "CANT_ENTRADA",
            "CANT_SALIDA",
            "CANT_SALDO",
            "COSTO_APLICADO_BS",
            "VALOR_MOVIMIENTO_BS",
            "ESTADO_VALORACION",
            "RESPONSABLE",
        ];
        worksheet.addRow(headers);

        kardexes.forEach((kardex) => {
            const row = worksheet.addRow([
                kardex.type === "INPUT" ? "ENTRADA" : "SALIDA",
                moment(kardex.date).format("DD/MM/YYYY HH:mm:ss"),
                kardex.detail,
                kardex.product.name,
                kardex.product.unit.siglas,
                Number(kardex.quantity_input),
                Number(kardex.quantity_output),
                Number(kardex.saldo),
                kardex.valuation?.status === 'VALUED' ? Number(kardex.valuation.applied_unit_cost) : 'SIN VALORAR',
                kardex.valuation?.status === 'VALUED'
                    ? Number(kardex.type === 'INPUT' ? kardex.valuation.input_value : kardex.valuation.output_value)
                    : 'SIN VALORAR',
                kardex.valuation?.status || 'UNVALUED',
                responsibleName(kardex),
            ]);

            [6, 7, 8, 9, 10].forEach(
                (i) => (row.getCell(i).numFmt = `#,##0.${"0".repeat(decimal)}`)
            );
        });

        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader("Content-Disposition", "attachment; filename=kardex.xlsx");

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error(error);
        res.status(500).json({ ok: false, error: "Error generando Excel" });
    }
};

const generateExcelReportsKardexFisico = async (req, res) => {
    try {
        const kardexes = await returnDataInputKardexFisico(req.query);
        const decimal = await getNumberDecimal();
        const includeRowNumber = true;
        const labelColumnCount = 5;
        const firstQuantityColumn = labelColumnCount + 1;
        const lastColumnLetter = 'H';
        await applyPhysicalOpeningBalances(kardexes, req.query);

        // Apply showZeroSaldo filter to match what is visible in the frontend table
        const showZeroSaldo = req.query.showZeroSaldo === 'true';
        const filteredKardexes = showZeroSaldo
            ? kardexes
            : kardexes.filter(k => Number(k.dataValues.quantity_saldo) !== 0);

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Kardex Físico', {
            views: [{ state: 'frozen', ySplit: 5, topLeftCell: 'A6', showGridLines: false }],
            pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:5' },
        });
        const context = await physicalReportContext(req.query, req.userAuth);
        const widths = [8, 18, 40, 12, 24, 18, 18, 18];
        widths.forEach((width, index) => { worksheet.getColumn(index + 1).width = width; });
        worksheet.mergeCells('A1:A2');
        worksheet.mergeCells('B1:H1');
        worksheet.mergeCells('B2:H2');
        worksheet.getCell('B1').value = 'REPORTE DE KARDEX FÍSICO';
        worksheet.getCell('B1').font = { name: 'Arial', size: 14, bold: true, color: { argb: REPORT_COLORS.textOnDark } };
        worksheet.getCell('B1').fill = solidFill(REPORT_COLORS.header);
        worksheet.getCell('B1').alignment = { vertical: 'middle', horizontal: 'center' };
        worksheet.getRow(1).height = 30;
        worksheet.mergeCells('A3:H3');
        worksheet.getCell('B2').value = [context.company.branchName, context.company.city, context.company.nit && `NIT: ${context.company.nit}`, `Emitido: ${moment().utcOffset(-4).format('DD/MM/YYYY HH:mm')}`].filter(Boolean).join(' · ');
        worksheet.getCell('A3').value = `FILTROS: ${context.filters.join(' · ') || 'Ninguno'}`;
        [1, 2, 3].forEach(rowNumber => {
            const cell = worksheet.getCell(rowNumber, 1);
            cell.fill = solidFill(rowNumber === 1 ? REPORT_COLORS.row : REPORT_COLORS.subheader);
            cell.border = reportThinBorder;
        });
        worksheet.getCell('B2').font = { name: 'Arial', size: 9, color: { argb: REPORT_COLORS.text } };
        worksheet.getCell('B2').alignment = { vertical: 'middle', wrapText: true };
        worksheet.getCell('A3').font = { name: 'Arial', size: 9, color: { argb: REPORT_COLORS.text } };
        worksheet.getCell('A3').alignment = { vertical: 'middle', wrapText: true };
        worksheet.getRow(2).height = 22;
        worksheet.getRow(3).height = Math.max(24, 12 * Math.ceil(worksheet.getCell('A3').value.length / 130));
        if (fs.existsSync(imagePath)) {
            const extension = path.extname(imagePath).slice(1).toLowerCase() || 'png';
            const logo = workbook.addImage({ filename: imagePath, extension });
            worksheet.addImage(logo, { tl: { col: 0.08, row: 0.12 }, ext: { width: 48, height: 48 } });
        }
        worksheet.mergeCells('A4:E4');
        worksheet.mergeCells('F4:H4');
        worksheet.getCell('A4').value = 'PRODUCTO Y UBICACIÓN';
        worksheet.getCell('F4').value = 'EXISTENCIAS FÍSICAS';
        [worksheet.getCell('A4'), worksheet.getCell('F4')].forEach(cell => {
            cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.header } };
            cell.fill = solidFill(REPORT_COLORS.subheader);
            cell.border = reportThinBorder;
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });
        worksheet.getRow(4).height = 20;
        const headers = ['N.º', 'Código', 'Producto', 'Unidad', 'Almacén', 'Entrada', 'Salida', 'Saldo'];
        const headerRow = worksheet.addRow(headers);
        headerRow.height = 28;
        headerRow.eachCell(cell => {
            cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.textOnDark } };
            cell.fill = solidFill(REPORT_COLORS.header);
            cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            cell.border = reportThinBorder;
        });

        let currentCategory = null;
        let categoryRows = [];

        const addCategorySubtotalRow = (categoryName, rows) => {
            const { totals } = summarizePhysicalKardex(rows);
            const subtotalRow = worksheet.addRow([
                `TOTAL ${categoryName.toUpperCase()}`,
                ...Array(labelColumnCount - 1).fill(""),
                ...['quantity_input', 'quantity_output', 'quantity_saldo'].map(field => formatUnitTotals(totals, field, decimal)),
            ]);
            worksheet.mergeCells(`A${subtotalRow.number}:${String.fromCharCode(64 + labelColumnCount)}${subtotalRow.number}`);
            
            const subtotalCell = subtotalRow.getCell(1);
            subtotalCell.font = { name: 'Arial', size: 10, bold: true };
            subtotalCell.alignment = { vertical: 'middle', horizontal: 'left' };
            subtotalCell.fill = solidFill(REPORT_COLORS.total);
            
            [firstQuantityColumn, firstQuantityColumn + 1, firstQuantityColumn + 2].forEach((i) => {
                const cell = subtotalRow.getCell(i);
                cell.font = { name: 'Arial', size: 10, bold: true };
                cell.alignment = { horizontal: 'right' };
                cell.fill = solidFill(REPORT_COLORS.total);
            });
            subtotalRow.height = 20;
        };

        filteredKardexes.forEach((kardex, index) => {
            const categoryName = kardex.product.category.name;
            if (categoryName !== currentCategory) {
                if (currentCategory !== null) {
                    addCategorySubtotalRow(currentCategory, categoryRows);
                    worksheet.addRow([]);
                }
                
                currentCategory = categoryName;
                categoryRows = [];
                
                const categoryRow = worksheet.addRow([categoryName.toUpperCase()]);
                worksheet.mergeCells(`A${categoryRow.number}:${lastColumnLetter}${categoryRow.number}`);
                const categoryCell = categoryRow.getCell(1);
                categoryCell.font = { name: 'Arial', size: 11, bold: true, color: { argb: REPORT_COLORS.header } };
                categoryCell.fill = solidFill(REPORT_COLORS.subheader);
                categoryCell.alignment = { vertical: 'middle', horizontal: 'left' };
                categoryRow.height = 24;
            }

            const row = worksheet.addRow([
                ...(includeRowNumber ? [index + 1] : []),
                kardex.product.cod,
                kardex.product.name,
                kardex.product.unit.siglas,
                kardex.storage?.name || '—',
                Number(kardex.quantity_input),
                Number(kardex.quantity_output),
                Number(kardex.dataValues.quantity_saldo),
            ]);
            row.height = 22;
            row.eachCell({ includeEmpty: true }, (cell, column) => {
                cell.font = { name: 'Arial', size: 9, color: { argb: REPORT_COLORS.text } };
                cell.fill = solidFill(index % 2 ? REPORT_COLORS.alternateRow : REPORT_COLORS.row);
                cell.border = reportThinBorder;
                cell.alignment = { horizontal: column === 1 ? 'center' : column >= firstQuantityColumn ? 'right' : 'left', vertical: 'middle', wrapText: true };
                if (column >= firstQuantityColumn && column <= firstQuantityColumn + 2) cell.numFmt = decimal > 0 ? `#,##0.${'0'.repeat(decimal)}` : '#,##0';
            });
            
            categoryRows.push(kardex);

        });

        // Add last category subtotal row
        if (currentCategory !== null) {
            addCategorySubtotalRow(currentCategory, categoryRows);
        }

        if (filteredKardexes.length) {
            const { totals } = summarizePhysicalKardex(filteredKardexes);
            const totalsRow = worksheet.addRow([
                'TOTALES POR UNIDAD', ...Array(labelColumnCount - 1).fill(''),
                ...['quantity_input', 'quantity_output', 'quantity_saldo'].map(field => formatUnitTotals(totals, field, decimal)),
            ]);
            worksheet.mergeCells(`A${totalsRow.number}:E${totalsRow.number}`);
            totalsRow.eachCell({ includeEmpty: true }, cell => {
                cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.text } };
                cell.fill = solidFill(REPORT_COLORS.grandTotal);
                cell.border = reportThinBorder;
                cell.alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };
            });
            totalsRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
            totalsRow.height = 30;
        } else {
            const emptyRow = worksheet.addRow(['Sin movimientos para los filtros seleccionados.']);
            worksheet.mergeCells(`A${emptyRow.number}:H${emptyRow.number}`);
            emptyRow.height = 26;
            emptyRow.getCell(1).font = { name: 'Arial', size: 9, italic: true, color: { argb: REPORT_COLORS.text } };
            emptyRow.getCell(1).fill = solidFill(REPORT_COLORS.alternateRow);
            emptyRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            emptyRow.getCell(1).border = reportThinBorder;
        }

        // Auto-fit column widths
        worksheet.pageSetup.printArea = `A1:H${worksheet.lastRow.number}`;
        worksheet.pageSetup.printTitlesRow = '4:5';
        worksheet.pageSetup.horizontalCentered = true;
        worksheet.headerFooter.oddFooter = '&LRECUMET S.R.L. · Kardex físico&RPágina &P de &N';

        const detailSheet = workbook.addWorksheet('Detalle filtrable', {
            views: [{ state: 'frozen', ySplit: 4, topLeftCell: 'A5', showGridLines: false }],
            pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' },
        });
        const detailHeaders = ['N.º', 'Categoría', 'Código', 'Producto', 'Unidad', 'Almacén', 'Entrada', 'Salida', 'Saldo'];
        const detailWidths = [8, 23, 18, 40, 12, 24, 18, 18, 18];
        detailWidths.forEach((width, index) => { detailSheet.getColumn(index + 1).width = width; });
        detailSheet.mergeCells('A1:I1');
        detailSheet.getCell('A1').value = 'REPORTE DE KARDEX FÍSICO · DETALLE FILTRABLE';
        detailSheet.getCell('A1').font = { name: 'Arial', size: 13, bold: true, color: { argb: REPORT_COLORS.textOnDark } };
        detailSheet.getCell('A1').fill = solidFill(REPORT_COLORS.header);
        detailSheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
        detailSheet.getRow(1).height = 28;
        detailSheet.mergeCells('A2:I2');
        detailSheet.getCell('A2').value = `${context.company.branchName} · Emitido: ${moment().utcOffset(-4).format('DD/MM/YYYY HH:mm')}`;
        detailSheet.mergeCells('A3:I3');
        detailSheet.getCell('A3').value = `FILTROS: ${context.filters.join(' · ') || 'Ninguno'}`;
        [2, 3].forEach(rowNumber => {
            const cell = detailSheet.getCell(rowNumber, 1);
            cell.font = { name: 'Arial', size: 9, color: { argb: REPORT_COLORS.text } };
            cell.fill = solidFill(REPORT_COLORS.subheader);
            cell.border = reportThinBorder;
            cell.alignment = { vertical: 'middle', wrapText: true };
        });
        detailSheet.getRow(2).height = 21;
        detailSheet.getRow(3).height = Math.max(24, 12 * Math.ceil(detailSheet.getCell('A3').value.length / 140));
        const detailHeaderRow = detailSheet.addRow(detailHeaders);
        detailHeaderRow.eachCell(cell => {
            cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.textOnDark } };
            cell.fill = solidFill(REPORT_COLORS.header);
            cell.border = reportThinBorder;
            cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        });
        detailHeaderRow.height = 24;
        filteredKardexes.forEach((kardex, index) => {
            const row = detailSheet.addRow([
                index + 1,
                kardex.product?.category?.name || 'SIN CATEGORÍA',
                kardex.product?.cod || '',
                kardex.product?.name || '',
                kardex.product?.unit?.siglas || '',
                kardex.storage?.name || '—',
                Number(kardex.quantity_input),
                Number(kardex.quantity_output),
                Number(kardex.dataValues.quantity_saldo),
            ]);
            row.eachCell({ includeEmpty: true }, (cell, column) => {
                cell.font = { name: 'Arial', size: 9, color: { argb: REPORT_COLORS.text } };
                cell.fill = solidFill(index % 2 ? REPORT_COLORS.alternateRow : REPORT_COLORS.row);
                cell.border = reportThinBorder;
                cell.alignment = { horizontal: column === 1 ? 'center' : column >= 7 ? 'right' : 'left', vertical: 'middle', wrapText: column === 2 || column === 4 || column === 6 };
                if (column >= 7) cell.numFmt = decimal > 0 ? `#,##0.${'0'.repeat(decimal)}` : '#,##0';
            });
        });
        if (filteredKardexes.length) detailSheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + filteredKardexes.length, column: detailHeaders.length } };
        else {
            const emptyRow = detailSheet.addRow(['Sin movimientos para los filtros seleccionados.']);
            detailSheet.mergeCells(`A${emptyRow.number}:I${emptyRow.number}`);
            emptyRow.getCell(1).font = { name: 'Arial', size: 9, italic: true, color: { argb: REPORT_COLORS.text } };
            emptyRow.getCell(1).fill = solidFill(REPORT_COLORS.alternateRow);
            emptyRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
        }
        detailSheet.pageSetup.printArea = `A1:I${detailSheet.lastRow.number}`;
        detailSheet.headerFooter.oddFooter = '&LRECUMET S.R.L. · Kardex físico&RPágina &P de &N';

        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
            "Content-Disposition",
            "attachment; filename=kardex-fisico.xlsx"
        );

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error(error);
        res.status(500).json({ ok: false, error: "Error generando Excel" });
    }
};

const generateExcelReportsExistencia = async (req, res) => {
    try {
        const kardexes = await returnDataKardex(req.query);
        await enrichKardexHistory(kardexes);
        const decimal = await getNumberDecimal();

        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'RECUMET S.R.L.';
        workbook.subject = 'Kardex de existencias';
        workbook.title = 'Kardex de existencias';
        const worksheet = workbook.addWorksheet('Kardex de existencias', {
            pageSetup: {
                paperSize: 1,
                orientation: 'landscape',
                fitToPage: true,
                fitToWidth: 1,
                fitToHeight: 0,
                horizontalDpi: 300,
                verticalDpi: 300,
                margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.4, header: 0.15, footer: 0.2 },
            },
            views: [{ state: 'frozen', ySplit: 7, topLeftCell: 'A8' }],
        });
        worksheet.properties.defaultRowHeight = 18;

        worksheet.mergeCells('A1:A3');
        worksheet.mergeCells('B1:J1');
        worksheet.mergeCells('B2:J2');
        worksheet.mergeCells('B3:J3');
        worksheet.getCell('B1').value = 'RECUMET S.R.L.';
        worksheet.getCell('B1').font = { name: 'Arial', size: 11, bold: true, color: { argb: REPORT_COLORS.header } };
        worksheet.getCell('B1').alignment = { horizontal: 'center', vertical: 'middle' };
        worksheet.getCell('B2').value = 'KARDEX DE EXISTENCIAS';
        worksheet.getCell('B2').font = { name: 'Arial', size: 15, bold: true, color: { argb: REPORT_COLORS.textOnDark } };
        worksheet.getCell('B2').fill = solidFill(REPORT_COLORS.header);
        worksheet.getCell('B2').alignment = { horizontal: 'center', vertical: 'middle' };

        const firstMovement = kardexes[0];
        const productLabel = firstMovement?.product
            ? `PRODUCTO: ${firstMovement.product.cod || ''} · ${firstMovement.product.name || ''}`
            : `PRODUCTO: ${req.query.id_product ? `ID ${req.query.id_product} · Sin movimientos` : 'Sin movimientos'}`;
        worksheet.getCell('B3').value = productLabel;
        worksheet.getCell('B3').font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.header } };
        worksheet.getCell('B3').fill = solidFill(REPORT_COLORS.subheader);
        worksheet.getCell('B3').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        [1, 2, 3].forEach(rowNumber => {
            for (let column = 1; column <= 10; column++) {
                const cell = worksheet.getCell(rowNumber, column);
                if (!cell.fill?.fgColor) cell.fill = solidFill(REPORT_COLORS.subheader);
                cell.border = reportThinBorder;
            }
        });
        worksheet.getRow(1).height = 22;
        worksheet.getRow(2).height = 27;
        worksheet.getRow(3).height = 25;
        if (fs.existsSync(imagePath)) {
            const extension = path.extname(imagePath).slice(1).toLowerCase() || 'png';
            const logo = workbook.addImage({ filename: imagePath, extension });
            worksheet.addImage(logo, { tl: { col: 0.12, row: 0.12 }, ext: { width: 54, height: 54 } });
        }

        const uniqueNames = values => [...new Set(values.filter(Boolean))];
        const branchNames = uniqueNames(kardexes.map(({ sucursal }) => sucursal?.name));
        const storageNames = uniqueNames(kardexes.map(({ storage }) => storage?.name));
        const modeLabels = { DAY: 'Día', MONTH: 'Mes', YEAR: 'Año', RANGE: 'Rango' };
        const dateRange = req.query.date1
            ? `${req.query.date1}${req.query.date2 && req.query.date2 !== req.query.date1 ? ` al ${req.query.date2}` : ''}`
            : 'Sin filtro de fecha';
        const branchLabel = branchNames.length ? branchNames.join(', ') : (req.query.id_sucursal ? `Filtro ID ${req.query.id_sucursal}` : 'Todas');
        const storageLabel = storageNames.length ? storageNames.join(', ') : (req.query.id_storage ? `Filtro ID ${req.query.id_storage}` : 'Todos');
        worksheet.mergeCells('A4:J4');
        worksheet.getCell('A4').value = `SUCURSAL: ${branchLabel}  ·  ALMACÉN: ${storageLabel}`;
        worksheet.mergeCells('A5:J5');
        worksheet.getCell('A5').value = `PERÍODO (${modeLabels[req.query.filterBy] || 'Filtro'}): ${dateRange}  ·  GENERADO: ${moment().utcOffset(-4).format('DD/MM/YYYY HH:mm')}`;
        [4, 5].forEach(rowNumber => {
            const cell = worksheet.getCell(rowNumber, 1);
            cell.font = { name: 'Arial', size: 8, color: { argb: REPORT_COLORS.text } };
            cell.fill = solidFill(REPORT_COLORS.alternateRow);
            cell.border = reportThinBorder;
            cell.alignment = { vertical: 'middle', wrapText: true };
        });
        worksheet.getRow(4).height = 23;
        worksheet.getRow(5).height = 23;
        worksheet.getRow(6).height = 20;
        worksheet.mergeCells('A6:C6');
        worksheet.mergeCells('D6:F6');
        worksheet.mergeCells('H6:J6');
        worksheet.getCell('A6').value = 'MOVIMIENTO';
        worksheet.getCell('D6').value = 'FÍSICO';
        worksheet.getCell('G6').value = 'PRECIO UNITARIO';
        worksheet.getCell('H6').value = 'VALORADO';
        [1, 4, 7, 8].forEach(column => {
            const cell = worksheet.getCell(6, column);
            cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.header } };
            cell.fill = solidFill(REPORT_COLORS.subheader);
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
            cell.border = reportThinBorder;
        });
        const headers = ['FECHA Y HORA', 'N° BOLETA', 'DETALLE', 'ENTRADA', 'SALIDA', 'SALDO', 'P.U. (Bs)', 'ENTRADA (Bs)', 'SALIDA (Bs)', 'SALDO (Bs)'];
        const headerRow = worksheet.addRow(headers);
        headerRow.height = 28;
        headerRow.eachCell(cell => {
            cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.textOnDark } };
            cell.fill = solidFill(REPORT_COLORS.header);
            cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
            cell.border = reportThinBorder;
        });

        const decimalFormat = decimal > 0 ? `#,##0.${'0'.repeat(decimal)}` : '#,##0';
        const numeric = value => Number.isFinite(Number(value)) ? Number(value) : 0;
        let totalInput = 0;
        let totalOutput = 0;
        let totalValuedInput = 0;
        let totalValuedOutput = 0;
        const hasUnvaluedMovement = kardexes.some(kardex => kardex.valuation?.status !== 'VALUED');
        kardexes.forEach((kardex, index) => {
            const detailParts = [kardex.detail, kardex.sub_detail]
                .map(value => String(value || '').trim())
                .filter((value, position, values) => value && values.indexOf(value) === position);
            const detail = detailParts.join(' · ') || '—';
            const isValued = kardex.valuation?.status === 'VALUED';
            const row = worksheet.addRow([
                kardex.date ? moment(kardex.date).toDate() : null,
                String(kardex.registry_number || '—'),
                detail,
                numeric(kardex.quantity_input),
                numeric(kardex.quantity_output),
                numeric(kardex.saldo),
                isValued ? numeric(kardex.cost_unitario) : 'SIN VALORAR',
                isValued ? numeric(kardex.cost_input) : 'SIN VALORAR',
                isValued ? numeric(kardex.cost_output) : 'SIN VALORAR',
                isValued ? numeric(kardex.cost_saldo) : 'SIN VALORAR',
            ]);
            row.height = Math.min(64, Math.max(22, Math.ceil(detail.length / 42) * 14));
            row.eachCell((cell, column) => {
                cell.font = { name: 'Arial', size: 9, color: { argb: REPORT_COLORS.text } };
                cell.fill = solidFill(index % 2 ? REPORT_COLORS.alternateRow : REPORT_COLORS.row);
                cell.border = reportThinBorder;
                cell.alignment = {
                    vertical: 'middle',
                    horizontal: column >= 4 ? 'right' : 'left',
                    wrapText: column === 2 || column === 3 || column >= 7,
                };
                if (column === 1) cell.numFmt = 'dd/mm/yyyy hh:mm';
                if (column >= 4 && column <= 10 && typeof cell.value === 'number') cell.numFmt = decimalFormat;
            });
            totalInput += numeric(kardex.quantity_input);
            totalOutput += numeric(kardex.quantity_output);
            if (isValued) {
                totalValuedInput += numeric(kardex.cost_input);
                totalValuedOutput += numeric(kardex.cost_output);
            }
        });

        if (kardexes.length) {
            const lastMovement = kardexes[kardexes.length - 1];
            const totals = worksheet.addRow([
                'TOTALES DEL PERÍODO', '', '', totalInput, totalOutput, numeric(lastMovement.saldo), '',
                hasUnvaluedMovement ? 'SIN VALORAR' : totalValuedInput,
                hasUnvaluedMovement ? 'SIN VALORAR' : totalValuedOutput,
                hasUnvaluedMovement ? 'SIN VALORAR' : numeric(lastMovement.cost_saldo),
            ]);
            totals.height = 24;
            totals.eachCell(cell => {
                cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: REPORT_COLORS.text } };
                cell.fill = solidFill(REPORT_COLORS.grandTotal);
                cell.border = reportThinBorder;
                cell.alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };
                if (typeof cell.value === 'number') cell.numFmt = decimalFormat;
            });
            totals.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        } else {
            const emptyRow = worksheet.addRow(['Sin movimientos para los filtros seleccionados.']);
            worksheet.mergeCells(emptyRow.number, 1, emptyRow.number, 10);
            emptyRow.height = 26;
            emptyRow.getCell(1).font = { name: 'Arial', size: 9, italic: true, color: { argb: REPORT_COLORS.text } };
            emptyRow.getCell(1).fill = solidFill(REPORT_COLORS.alternateRow);
            emptyRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            emptyRow.getCell(1).border = reportThinBorder;
        }

        [19, 18, 42, 13, 13, 13, 14, 15, 15, 15].forEach((width, index) => { worksheet.getColumn(index + 1).width = width; });
        if (kardexes.length) {
            worksheet.autoFilter = { from: { row: 7, column: 1 }, to: { row: 7 + kardexes.length, column: 10 } };
        }
        worksheet.pageSetup.printArea = `A1:J${worksheet.lastRow.number}`;
        worksheet.pageSetup.printTitlesRow = '6:7';
        worksheet.pageSetup.horizontalCentered = true;
        worksheet.headerFooter.oddFooter = '&LRECUMET S.R.L. · Kardex de existencias&RPágina &P de &N';

        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
            "Content-Disposition",
            'attachment; filename="KARDEX DE EXISTENCIAS.xlsx"'
        );

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error(error);
        res.status(500).json({ ok: false, error: "Error generando Excel" });
    }
};

// -------------------- DATA QUERIES --------------------
const returnDataKardex = async ({
    id_sucursal,
    id_storage,
    id_product,
    filterBy,
    date1,
    date2,
    type_kardex,
    orderNew = ["date", "ASC"],
    include_zero = true,
}) => {
    const whereDate = whereDateForType(
        filterBy,
        date1,
        date2,
        '"ViewKardex"."date"'
    );
    const zeroFilter = include_zero
        ? {}
        : {
            [Op.or]: [
                { quantity_input: { [Op.ne]: 0 } },
                { quantity_output: { [Op.ne]: 0 } },
                { saldo: { [Op.ne]: 0 } },
                { cost_input: { [Op.ne]: 0 } },
                { cost_output: { [Op.ne]: 0 } },
                { cost_saldo: { [Op.ne]: 0 } },
            ],
        };

    return ViewKardex.findAll({
        order: [[...orderNew]],
        attributes: [
            "type",
            "date",
            "registry_number",
            "detail",
            "sub_detail",
            "quantity_input",
            "quantity_output",
            "saldo",
            "cost_unitario",
            "cost_input",
            "cost_output",
            "cost_saldo",
        ],
        where: {
            [Op.and]: [
                id_sucursal && { id_sucursal },
                id_storage && { id_storage },
                id_product && { id_product },
                type_kardex && { type: type_kardex },
                { date: whereDate },
                zeroFilter,
            ].filter(Boolean),
        },
        include: [
            { association: "sucursal", attributes: ["name"] },
            { association: "storage", attributes: ["name"] },
            { association: "product", include: ["unit"] },
        ],
    });
};

const returnDataInputKardexFisico = async ({
    id_sucursal,
    id_storage,
    id_product,
    filterBy,
    date1,
    date2,
    field_sort = 'product.cod',
    order = 'ASC',
    type,
    query,
    include_zero = true,
    category_ids,
    category_types
}) => {
    const whereDate = whereDateForType(
        filterBy,
        date1,
        date2,
        '"ViewKardex"."date"'
    );

    const categoryIds = normalizePhysicalCategoryIds(category_ids);
    const categoryTypes = (Array.isArray(category_types) ? category_types : (category_types ? [category_types] : []))
        .map((categoryType) => String(categoryType ?? '').trim())
        .filter(Boolean);

    // Keep an invalid non-empty ID filter restrictive instead of silently exporting every category.
    const whereProduct = categoryIds.length ? { id_category: { [Op.in]: categoryIds } } : {};
    const whereCategory = categoryTypes.length
        ? { type: { [Op.in]: categoryTypes } }
        : {};

    const optionsDb = {
        order: buildPhysicalKardexOrder(field_sort, order),
        attributes: [
            "id_product",
            [sequelize.fn("SUM", sequelize.col("quantity_input")), "quantity_input"],
            [
                sequelize.fn("SUM", sequelize.col("quantity_output")),
                "quantity_output",
            ],
            [
                sequelize.literal("SUM(quantity_input) - SUM(quantity_output)"),
                "quantity_saldo",
            ],
        ],
        where: {
            [Op.and]: [
                id_sucursal && { id_sucursal },
                id_storage && { id_storage },
                id_product && { id_product },
                { date: whereDate },
            ].filter(Boolean),
        },
        include: [
            { association: "product", where: whereProduct, include: ["unit", { association: "category", where: whereCategory }] },
            { association: "storage", attributes: ["name"] },
            { association: "sucursal", attributes: ["name"] },
        ],
        group: [
            "id_product",
            "product.id",
            "product.unit.id",
            "product.category.id",
            "storage.id",
            "sucursal.id",
        ],
        having: include_zero
            ? undefined
            : sequelize.literal(
                "SUM(quantity_input) <> 0 OR SUM(quantity_output) <> 0"
            ),
    };
    applyPhysicalKardexSearch(optionsDb, type, query);
    return ViewKardex.findAll(optionsDb);
};

// -------------------- EXPORT --------------------
module.exports = {
    generatePdfReports,
    generateExcelReports,
    generatePdfReportsKardexFisico,
    generateExcelReportsKardexFisico,
    generatePdfReportsExistencia,
    generateExcelReportsExistencia,
};
