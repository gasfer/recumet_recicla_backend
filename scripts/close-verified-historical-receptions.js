'use strict';
// Previsualiza por defecto. La aplicación requiere selección, respaldo y corte explícitos.
const fs = require('fs');
const db = require('../app/database/config');
const closure = require('../app/services/transfer-review-closure.service');
const workflow = require('../app/services/transfer-review-workflow.service');
const { lockLocations } = require('../app/services/inventory-posting.service');
const { Op } = require('sequelize');

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/,'').split('=')));
  const ids = String(args.ids || '').split(',').map(Number);
  const cutoff = new Date(args.before);
  if (!ids.length || ids.some(id=>!Number.isSafeInteger(id)||id<1) || Number.isNaN(cutoff.getTime())) throw Error('Use --ids=1,2 --before=YYYY-MM-DD.');
  const apply = args.apply === 'true';
  if (apply) {
    if (!args.backup || !fs.statSync(args.backup).isFile() || fs.statSync(args.backup).size === 0) throw Error('Indique --backup con el respaldo previo verificado.');
    const actor = await db.User.findByPk(Number(args.actor));
    if (actor?.role !== 'ADMINISTRADOR') throw Error('El actor debe ser administrador.');
  }
  const results = await db.sequelize.transaction(async transaction => {
    const notes = await db.TransferReviewNote.findAll({ where:{id:{[Op.in]:ids}}, transaction, lock:transaction.LOCK.UPDATE });
    if (notes.length !== new Set(ids).size) throw Error('Hay notas inexistentes.');
    const snapshots = [];
    for (const note of notes) {
      if (!note.date || !(new Date(note.date) < cutoff) || note.management_status !== 'ACTIVA') throw Error('Nota fuera del corte o inactiva: '+note.id);
      const transfer = await db.Transfers.findByPk(note.id_transfer, { transaction, lock: transaction.LOCK.UPDATE });
      if (!transfer || transfer.status !== 'RECEIVED') throw Error('El traslado no tiene una recepción activa: ' + note.id);
      if (note.reconciliation_status === 'COMPLETADO' && note.resolved_at) continue;
      const details = await db.TransferReviewNoteDetail.findAll({where:{id_transfer_review_note:note.id},transaction,lock:transaction.LOCK.UPDATE});
      if (!details.length) throw Error('Nota sin detalles: '+note.id);
      await lockLocations({locations:[{productId:note.id_product,sucursalId:note.id_sucursal,storageId:note.id_storage},...details.map(d=>({productId:d.id_product,sucursalId:note.id_sucursal,storageId:note.id_storage}))],transaction,createIfMissing:false});
      await closure.assertReviewClosure({noteId:note.id,transaction});
      await workflow.validateResolutionIntegrity(note.id,transaction);
      snapshots.push({note:note.toJSON(),details:details.map(d=>d.toJSON())});
    }
    if (!apply) return snapshots.map(s=>({id:s.note.id,ready:true}));
    fs.writeFileSync(args.backup+'.reception-close.json',JSON.stringify(snapshots,null,2),{flag:'wx'});
    const now = new Date();
    for (const {note} of snapshots) {
      await db.TransferReviewNoteDetail.update({reconciliation_status:'COMPLETADO',resolved_at:now,id_resolved_user:Number(args.actor)},{where:{id_transfer_review_note:note.id},transaction});
      await db.TransferReviewNote.update({reconciliation_status:'COMPLETADO',resolved_at:now,id_resolved_user:Number(args.actor)},{where:{id:note.id},transaction});
      await workflow.createEvent(note.id,Number(args.actor),'CERRADA','Cierre histórico verificado sin cambios de inventario.',{backup:args.backup,cutoff:args.before},transaction);
    }
    return snapshots.map(s=>({id:s.note.id,closed:true}));
  });
  console.log(JSON.stringify(results,null,2));
}
if (require.main === module) main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>db.sequelize.close());
module.exports = { main };
