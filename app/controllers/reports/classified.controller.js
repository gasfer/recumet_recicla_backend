const { formatDecimalEsBo, exactAdd } = require('../../helpers/number-formatter');
const { classifiedReportContext, classifiedExcel, titleFor } = require('../../services/classified-report-presentation.service');
const { classifiedMaterialFilter } = require('../../services/classified-material-filter');
const { buildOperationVoucher } = require('../../helpers/generator-pdf/operation-voucher.document');
const { sendReportPdf } = require('../../services/pdf/report-pdf.service');
const { tabularReport } = require('../../helpers/generator-pdf/tabular-report.adapter');
const { Op } = require("sequelize");
const { Classified, DetailsClassified, sequelize } = require('../../database/config');
const moment = require('moment');
const { whereDateForType } = require("../../helpers/where_range");
const { response, request } = require("express");
const { getNumberDecimal } = require("../../helpers/company");
const { buildStandardReportHeader } = require('../../helpers/generator-pdf/voucher-template.helper');
const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',hour: "numeric",
minute: "numeric",
second: "numeric", };

moment.locale('es'); 

const quantityTotalsByUnit = (rows, unitFor, quantityFor) => {
    const totals = new Map();
    for (const row of rows) {
        const unit = String(unitFor(row) || 'SIN UNIDAD').trim().toUpperCase();
        totals.set(unit, exactAdd(totals.get(unit) || '0', quantityFor(row) || 0));
    }
    return [...totals.entries()].sort(([left], [right]) => left.localeCompare(right, 'es'));
};

const generatePdfReports = async (req = request, res = response) => {
    try {
        const { filterBy, date1, date2, id_sucursal} = req.query;
        const classifieds = await returnDataClassified(req.query);
        let dataPdf = dataPdfReturn(req.userAuth); //PDF 
        classifieds.forEach(classified => {
            const tableData = [
                {text:classified?.cod, fontSize:9}, 
                {text:moment(classified?.date_classified).format('DD/MM/YYYY HH:mm:ss'), fontSize:9}, 
                {text:classified?.type_registry, fontSize:9}, 
                {text:classified?.number_registry, fontSize:9}, 
                {text:classified?.scale?.name, fontSize:9}, 
                {text:classified?.comments, fontSize:9}, 
                {text:classified?.product?.name, fontSize:9}, 
                {text:classified?.cost_product, fontSize:9}, 
                {text:classified?.product?.unit?.siglas || 'SIN UNIDAD', fontSize:9, alignment: 'center'},
                {text:classified?.quantity_product, fontSize:9, alignment: 'right'}, 
            ];
            dataPdf[5].table.body.push(tableData);
        });
        const decimal = await getNumberDecimal();
        for (const [unit, quantity] of quantityTotalsByUnit(classifieds, row => row.product?.unit?.siglas, row => row.quantity_product)) {
            dataPdf[5].table.body.push([
                {colSpan: 7, text: 'TOTAL POR UNIDAD', fontSize: 10, alignment: 'right', bold: true},
                ...Array.from({ length: 6 }, () => ({ text: '' })),
                {text: ''},
                {text: unit, fontSize: 10, bold: true, alignment: 'center'},
                {text: formatDecimalEsBo(Number(quantity), decimal), bold: true, fontSize: 10, alignment: 'right'},
            ]);
        }
        const formatDate1 = filterBy == 'MONTH' ? 'MM' : filterBy == 'YEAR' ? 'YYYY' : 'DD-MM-YYYY'; 
        const formatDate2 = filterBy == 'MONTH' ? 'YYYY' : 'DD-MM-YYYY';
        const document = tabularReport(dataPdf[5].table, {
            title: titleFor(false), paper: 'A4', orientation: 'landscape',
            ...(await classifiedReportContext(req.query, req.userAuth)),
            reportTheme: 'recumet',
            
            date: new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' }).format(new Date()),
        });
        await sendReportPdf(res, document, 'classified-generatePdfReports.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'Error al generar el reporte PDF de clasificados' });
    }
}

const dataPdfReturn = (auth) => [
    ...buildStandardReportHeader({ title: 'REPORTE DE CLASIFICADOS TOTALIZADOS', auth, details: 'Reporte generado con los parámetros establecidos' }),
    {
        style: 'tableReport',
        absolutePosition: { x:20, y: 95 },
        table: {
            headerRows: 1,
            widths: [60,70,50,55,50,'*','*',50,55,80],
            body: [
                [
                    {text:'CÓDIGO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'FECHA CLA.', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'TIPO DOC.', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'NRO. DOC.', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'BALANZA',alignment: 'center', fontSize:9,fillColor: '#eeeeee', bold:true}, 
                    {text:'COMENTARIOS', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'PRODUCTO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'COSTO', alignment: 'center',fontSize:9,fillColor: '#eeeeee', bold:true}, 
                    {text:'UNIDAD',alignment: 'center', fontSize:9,fillColor: '#eeeeee', bold:true},
                    {text:'CANTIDAD',alignment: 'right', fontSize:9,fillColor: '#eeeeee', bold:true},
                ]
            ]   ,
            layout: 'lightHorizontalLines'
        }
    }
];

const generateExcelReports = async (req = request, res = response) => {
  try {
    const rows = await returnDataClassified(req.query);
    const decimal = await getNumberDecimal();
    const context = await classifiedReportContext(req.query, req.userAuth);
    const workbook = classifiedExcel(rows, decimal, context, false);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=clasificados.xlsx');
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error(error);
    return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo generar el Excel de clasificados.' }] });
  }
};

const returnDataClassified = async (params) => {
    const {type_registry,id_product, id_sucursal, id_storage, status, filterBy, date1, date2, orderNew} = params;
    const whereDate = whereDateForType(filterBy,date1, date2, '"Classified"."date_classified"');
    const orderList = (orderNew && Array.isArray(orderNew) && orderNew.length > 0 && orderNew[0])
        ? [orderNew]
        : [['date_classified', 'DESC']];
    const optionsDb = {
        order: orderList,
        where: {
            [Op.and]: [
                id_sucursal   ? { id_sucursal   } : {},
                id_storage    ? { id_storage   } : {},
                type_registry ? { type_registry } : {},
                ...classifiedMaterialFilter(params),
                status        ? { status } : {},
                { date_classified: whereDate }
            ]
        },
        include: [ 
            { association: 'scale', attributes: ['name']},
            { association: 'sucursal', attributes: ['name', 'city', 'email'], include: [{ association: 'company', attributes: ['nit', 'email'] }] },
            { association: 'product',  attributes: [
                [sequelize.literal(`CONCAT("product"."cod",' - ' ,"product"."name")`), 'name'],
              ], include: [{ association: 'unit', attributes: ['siglas'] }],
            },
            { association: 'user', attributes: ['full_names','number_document']},
        ]
    };
    return await Classified.findAll(optionsDb);
}

const generatePdfDetailsReports = async (req = request, res = response) => {
    try {
        const {filterBy, date1, date2, id_sucursal} = req.query;
        const decimal = await getNumberDecimal();
        const detailsClassified = await returnDataDetailsClassified(req.query);
        let dataPdf = dataDetailsPdfReturn(req.userAuth); //PDF 
        detailsClassified.forEach(detail => {
            const tableData = [
                {text:detail?.product.cod, fontSize:9}, 
                {text:detail?.product.name, fontSize:9}, 
                {text:detail?.product.unit?.siglas || 'SIN UNIDAD', fontSize:9, alignment: 'center'},
                {text:formatDecimalEsBo(Number(detail?.cost), decimal), fontSize:9, alignment: 'right'},  
                {text:formatDecimalEsBo(Number(detail?.dataValues.suma_quantity), decimal), fontSize:9, alignment: 'right'}, 
            ];
            dataPdf[5].table.body.push(tableData);
        });
        for (const [unit, quantity] of quantityTotalsByUnit(detailsClassified, row => row.product?.unit?.siglas, row => row.dataValues?.suma_quantity)) {
            dataPdf[5].table.body.push([
                {colSpan: 2, text: 'TOTAL POR UNIDAD', fontSize: 10, alignment: 'right', bold: true},
                {text: ''},
                {text: unit, fontSize: 10, alignment: 'center', bold: true},
                {text: ''},
                {text: formatDecimalEsBo(Number(quantity), decimal), bold: true, fontSize: 10, alignment: 'right'},
            ]);
        }
        const formatDate1 = filterBy == 'MONTH' ? 'MM' : filterBy == 'YEAR' ? 'YYYY' : 'DD-MM-YYYY'; 
        const formatDate2 = filterBy == 'MONTH' ? 'YYYY' : 'DD-MM-YYYY';
        const document = tabularReport(dataPdf[5].table, {
            title: titleFor(true), paper: 'A4', orientation: 'landscape',
            ...(await classifiedReportContext(req.query, req.userAuth)),
            reportTheme: 'recumet',
            
            date: new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' }).format(new Date()),
        });
        await sendReportPdf(res, document, 'classified-generatePdfDetailsReports.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'No se pudo generar el PDF. Intente nuevamente.' });
    }
}

const dataDetailsPdfReturn = (auth) => [
    ...buildStandardReportHeader({ title: 'REPORTE DE CLASIFICADOS DETALLADAS', auth, details: 'Reporte generado con los parámetros establecidos' }),
    {
        style: 'tableReport',
        absolutePosition: { x:20, y: 95 },
        table: {
            headerRows: 1,
            widths: [60,'*',55,70,75],
            body: [
                [
                    {text:'CÓDIGO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'PRODUCTO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'UNIDAD', fontSize:9 ,fillColor: '#eeeeee', bold:true},
                    {text:'COSTO', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                    {text:'CANTIDAD', fontSize:9 ,fillColor: '#eeeeee', bold:true}, 
                ]
            ]   ,
            layout: 'lightHorizontalLines'
        }
    }
];

const generateExcelDetailsReports = async (req = request, res = response) => {
  try {
    const rows = await returnDataDetailsClassified(req.query);
    const decimal = await getNumberDecimal();
    const context = await classifiedReportContext(req.query, req.userAuth);
    const workbook = classifiedExcel(rows, decimal, context, true);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=clasificados-detalle.xlsx');
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error(error);
    return res.status(500).json({ ok: false, errors: [{ msg: 'No se pudo generar el Excel de clasificados.' }] });
  }
};

const returnDataDetailsClassified = async (params) => {
    const {type_registry,id_product, id_sucursal, id_storage, status, filterBy, date1, date2} = params;
    const whereDate = whereDateForType(filterBy,date1, date2, '"classified"."date_classified"');
    const optionsDb = {
        attributes: [
            'cost',
            [sequelize.fn('SUM', sequelize.col('quantity')), 'suma_quantity'],
        ],
        include: [
            { 
                association: 'product', 
                attributes: {exclude: ['id_category','id_unit','status','createdAt','updatedAt']}, 
                include: [{ association: 'unit', attributes: ['siglas'] }],
            },
            {    
                association: 'classified',
                attributes: [], //para no incluir, pero si usar el where
                where: {
                        [Op.and]: [
                            id_sucursal   ? { id_sucursal   } : {},
                            id_storage    ? { id_storage   } : {},
                            type_registry ? { type_registry } : {},
                            ...classifiedMaterialFilter(params),
                            status ? { status } : {},
                            { date_classified: whereDate }
                        ]
                }, 
            }
        ],
        group: [ 'DetailsClassified.id_product','product.id','product->unit.id','product->unit.siglas','cost']
    };
    return await DetailsClassified.findAll(optionsDb);
}

const printClassifiedVoucher = async (req = request, res = response) =>{
    try {
        const { id_classified } = req.params;
        const classified = await Classified.findByPk(id_classified,{
            attributes: {exclude: ['id_scale','id_storage','id_product','id_user','id_sucursal']},
            include: [ 
                { association: 'product'},
                { association: 'scale'},
                { association: 'user'},
                { association: 'detailsClassified', include: [
                        {   association: 'product',
                            include: [{ association:'unit'},{ association: 'category'}]
                        }
                    ]
                },
                { association: 'storage'},
                { association: 'sucursal', include:{ association: 'company'}},
            ]
        });
        const decimal = await getNumberDecimal();
        const document = buildOperationVoucher(classified, { kind: 'classified', decimal, format: req.query.format });
        await sendReportPdf(res, document, 'boleta-clasificado-' + id_classified + '.pdf');
    } catch (error) {
        console.log(error);
        return res.status(500).json({ ok: false, msg: 'Error al generar el comprobante de clasificación' });
    }
}


module.exports = {
    generatePdfReports,
    generateExcelReports,
    generatePdfDetailsReports,
    generateExcelDetailsReports,
    printClassifiedVoucher,

}
