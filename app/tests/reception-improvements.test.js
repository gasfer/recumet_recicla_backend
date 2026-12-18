'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const db=require('../database/config');
const {resolveRule,evaluateReceiptTolerance}=require('../services/transfer-reception-tolerance.service');
const {registerManualMovement}=require('../services/manual-kardex-movement.service');

test('prioriza producto, categoría y regla general aunque el catálogo no esté ordenado',()=>{
 const p={id:7,id_category:2,id_unit:1};
 const rules=[{shortage:1},{id_category:2,shortage:2},{id_product:7,shortage:3}];
 assert.equal(resolveRule(p,rules).shortage,3);
 assert.equal(resolveRule({...p,id:8},rules).shortage,2);
 assert.equal(resolveRule({...p,id:8,id_category:9},rules).shortage,1);
 assert.equal(evaluateReceiptTolerance(250,247.5,{shortage:1}).allowedQuantity,2.5);
 assert.equal(evaluateReceiptTolerance(5000,4950,{shortage:1}).allowedQuantity,50);
});

test('el reporte permite fechas vacías y filtra por IDs para consulta y Excel',async t=>{
 const captured=[];
 t.mock.method(db.sequelize,'query',async(sql,opts)=>{captured.push(opts.bind);return [];});
 const {receptionDifferences}=require('../controllers/reports/transfers.controller');
 const query={id_sucursal:2,id_product:7,id_category:3,from:'',to:''};
 const res={status(){return this;},json(value){return value;},type(){return this;},send(value){return value;}};
 const result=await receptionDifferences({query},res);
 assert.deepEqual(result.body,[]);
 const excel=await receptionDifferences({query:{...query,format:'xlsx'}},res);
 assert.ok(Buffer.isBuffer(excel));
 assert.deepEqual(captured[0],captured[1]);
 assert.deepEqual(captured[0].slice(8),[7,3]);
 assert.deepEqual(captured[0].slice(1,3),[null,null]);
});

const input={actorRole:'ADMINISTRADOR',actorUserId:1,idempotencyKey:'physical-1',idProduct:7,idSucursal:2,idStorage:3,direction:'INPUT',quantity:2,physicalQuantity:12,expectedBalance:10,reason:'Conteo físico documentado'};
function fixture(balance=10,existing=null){
 let posted=false,after=false,audit;
 return {get posted(){return posted}, get audit(){return audit}, deps:{
 sequelize:{transaction:async fn=>fn({LOCK:{UPDATE:true}})},
 models:{Product:{findOne:async()=>({cod:'P7'})},Storage:{findOne:async()=>({id:3})},kardexMovements:{findOne:async()=>existing},History:{create:async row=>{audit=row;},findOne:async()=>({query:JSON.stringify({physicalQuantity:12,previousBalance:10})})}},
 lockStock:async()=>{},
 integrity:{verifyStockKardexIntegrity:async()=>({physicalStock:after?12:balance,availableQuantity:12})},
 applyExplicitEffect:async()=>{posted=true;after=true;return {movement:{id:9},repeated:false};}
 }};
}
test('el ajuste físico audita saldo, conteo y movimiento en una transacción',async()=>{
 const f=fixture();const r=await registerManualMovement(input,f.deps);
 assert.equal(r.previousBalance,10);assert.equal(r.balance,12);assert.equal(f.posted,true);
 assert.match(f.audit.description,/Saldo anterior: 10/);assert.match(f.audit.description,/Conteo físico: 12/);
});
test('rechaza un saldo desactualizado sin registrar movimientos',async()=>{
 const f=fixture(11);await assert.rejects(registerManualMovement(input,f.deps),/saldo cambió/);assert.equal(f.posted,false);
});
test('un reintento confirmado no vuelve a aplicar el conteo',async()=>{
 const f=fixture(12,{id:9,id_user:1,id_product:7,id_sucursal:2,id_storage:3,type:'INPUT',quantity:2,status:true});
 const r=await registerManualMovement(input,f.deps);assert.equal(r.repeated,true);assert.equal(f.posted,false);
});
test('no permite enviar una cantidad incompatible con el conteo',async()=>{
 const f=fixture();await assert.rejects(registerManualMovement({...input,quantity:3},f.deps),/corresponder al conteo/);assert.equal(f.posted,false);
});

test('gastos aplica fechas con operadores Sequelize y conserva consulta de cajas cerradas',async t=>{
 let options;
 t.mock.method(db.CjExpense,'findAndCountAll',async opts=>{options=opts;return {rows:[],count:0};});
 const {getCajaExpenses}=require('../controllers/caja_small.controller');
 const res={status(code){this.code=code;return this;},json(value){return value;}};
 await getCajaExpenses({query:{cashbox_type:'CHICA',id_sucursal:2,date_from:'2026-12-01',date_to:'2026-12-18',session_state:'CLOSED'},userAuth:{id:1,role:'ADMINISTRADOR'}},res);
 assert.equal(res.code,200);
 assert.equal(Reflect.ownKeys(options.where.expense_date).length,2);
 assert.equal(options.include[0].where.session_state,'CLOSED');
});

test('rechaza reutilizar clave para un conteo diferente aunque el ajuste sea igual',async()=>{
 const f=fixture(12,{id:9,id_user:1,id_product:7,id_sucursal:2,id_storage:3,type:'INPUT',quantity:2,status:true});
 await assert.rejects(registerManualMovement({...input,expectedBalance:20,physicalQuantity:22},f.deps),/reintento cambió/);
 assert.equal(f.posted,false);
});

test('las operaciones del reporte y el ajuste exigen sus permisos específicos',()=>{
 const {authorizeModulePermission}=require('../middlewares/authorize-module-permission');
 for (const [module,action] of [['MANUAL_KARDEX','create'],['REPORTE MERMAS RECEPCION','reports']]) {
  let passed=false;const res={status(code){this.code=code;return this;},json(value){return value;}};
  const middleware=authorizeModulePermission(module,action);
  middleware({userAuth:{role:'ENCARGADO',assign_permission:[]}},res,()=>{passed=true;});
  assert.equal(passed,false);assert.equal(res.code,403);
  middleware({userAuth:{role:'ENCARGADO',assign_permission:[{module,status:true,[action]:true}]}},res,()=>{passed=true;});
  assert.equal(passed,true);
 }
});

test('el cierre histórico previsualiza una selección explícita sin modificar saldos ni notas',async t=>{
 const args=process.argv;process.argv=['node','script','--ids=5','--before=2026-12-01'];t.after(()=>{process.argv=args;});
 const note={id:5,date:'2026-01-01',management_status:'ACTIVA',id_product:7,id_sucursal:2,id_storage:3,toJSON(){return {id:this.id};}};
 t.mock.method(db.sequelize,'transaction',async fn=>fn({LOCK:{UPDATE:true}}));
 t.mock.method(db.TransferReviewNote,'findAll',async()=>[note]);
 t.mock.method(db.Transfers,'findByPk',async()=>({status:'RECEIVED'}));
 t.mock.method(db.TransferReviewNoteDetail,'findAll',async()=>[{id_product:7,toJSON(){return {id:6};}}]);
 t.mock.method(require('../services/inventory-posting.service'),'lockLocations',async()=>[]);
 t.mock.method(require('../services/transfer-review-closure.service'),'assertReviewClosure',async()=>[]);
 t.mock.method(require('../services/transfer-review-workflow.service'),'validateResolutionIntegrity',async()=>{});
 let updates=0;
 t.mock.method(db.TransferReviewNote,'update',async()=>{updates++;});
 t.mock.method(db.TransferReviewNoteDetail,'update',async()=>{updates++;});
 t.mock.method(console,'log',()=>{});
 const {main}=require('../../scripts/close-verified-historical-receptions');
 await main();assert.equal(updates,0);
 process.argv=['node','script','--ids=5','--before=2025-01-01'];
 await assert.rejects(main(),/fuera del corte/);assert.equal(updates,0);
});
