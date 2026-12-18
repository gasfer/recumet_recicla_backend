'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const db=require('../database/config');
const {normalizeToleranceScopes,toleranceSettings}=require('../services/transfer-reception-tolerance.service');
test('acepta el contrato individual y lotes sin mezclar producto y categoría',()=>{
 assert.deepEqual(normalizeToleranceScopes({id_product:7}),[[7,null,null]]);
 assert.deepEqual(normalizeToleranceScopes({scopes:[{id_category:1},{id_category:2}]}),[[null,1,null],[null,2,null]]);
 assert.equal(normalizeToleranceScopes({scopes:[]}),null);
 assert.equal(normalizeToleranceScopes({scopes:[{id_product:7,id_category:1}]}),null);
 assert.equal(normalizeToleranceScopes({scopes:[{id_product:7},{id_product:7}]}),null);
 assert.equal(normalizeToleranceScopes({scopes:[{id_product:'7'}]}),null);
});
test('guarda todas las reglas de la selección en una misma transacción',async t=>{
 const tx={id:'batch'};const writes=[];
 t.mock.method(db.sequelize,'transaction',async fn=>fn(tx));
 t.mock.method(db.sequelize,'query',async(sql,opts)=>{if (/^(DELETE|INSERT)/.test(sql)) writes.push({sql,...opts});return [];});
 const res={status(code){this.code=code;return this;},sendStatus(code){this.code=code;},json(value){return value;}};
 const result=await toleranceSettings({method:'PUT',userAuth:{role:'ADMINISTRADOR'},body:{scopes:[{id_category:1},{id_category:2}],shortage:1,surplus:2,minimum:0,maximum:null}},res);
 assert.equal(result.supports_scope_batch,true);assert.equal(writes.length,4);
 assert.ok(writes.every(w=>w.transaction===tx));
 assert.deepEqual(writes.filter(w=>w.sql.startsWith('INSERT')).map(w=>w.bind.slice(0,3)),[[null,1,null],[null,2,null]]);
});
test('el lote inválido se rechaza antes de modificar reglas',async t=>{
 let started=false;t.mock.method(db.sequelize,'transaction',async()=>{started=true;});
 const res={sendStatus(code){this.code=code;}};
 await toleranceSettings({method:'PUT',userAuth:{role:'ADMINISTRADOR'},body:{scopes:[],shortage:1,surplus:1,minimum:0}},res);
 assert.equal(res.code,422);assert.equal(started,false);
});
test('quitar reglas elimina solo los alcances explícitos del lote',async t=>{
 const writes=[];t.mock.method(db.sequelize,'transaction',async fn=>fn({}));
 t.mock.method(db.sequelize,'query',async(sql,opts)=>{if (/^(DELETE|INSERT)/.test(sql)) writes.push({sql,...opts});return [];});
 await toleranceSettings({method:'PUT',userAuth:{role:'ADMINISTRADOR'},body:{scopes:[{id_product:7},{id_product:8}],remove:true}},{json:r=>r});
 assert.equal(writes.length,2);assert.ok(writes.every(w=>w.sql.startsWith('DELETE')));
 assert.deepEqual(writes.map(w=>w.bind),[[7,null,null],[8,null,null]]);
});
