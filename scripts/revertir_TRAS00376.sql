-- RECUMET | TRAS00376 | Ejecutar completo en una sesion nueva de pgAdmin.
-- Primero revisar el diagnostico. Usar respaldo reciente y ventana sin operaciones.
-- Sustituir 0 por el ID real del administrador que autoriza y ejecuta.
-- Ensayo con ROLLBACK. Para aplicar ambos pasos juntos cambiar SOLO el ultimo ROLLBACK por COMMIT.
-- Si hay error ejecutar ROLLBACK antes de reintentar. No ejecutar los pasos por separado.
SELECT id,full_names FROM public.users WHERE status AND role='ADMINISTRADOR' ORDER BY id;
SELECT t.id,t.cod,t.status,t.date_send,t.date_received,o.name origen,r.name destino,
       t.id_storage_send,t.id_storage_received,p.cod producto,d.quantity,d.quantity_received,
       d.accounting_status,s.id_sucursal,s.id_storage,s.stock,
       (SELECT coalesce(sum(k.quantity_input),0)-coalesce(sum(k.quantity_output),0)
        FROM public.view_kardex_detalle k WHERE (k.id_product,k.id_sucursal,k.id_storage)
        =(s.id_product,s.id_sucursal,s.id_storage)) AS saldo_kardex,
       b.quantity saldo_valorado,b.balance_value,
       CASE WHEN s.id_sucursal=t.id_sucursal_received THEN s.stock-d.quantity_received
            ELSE s.stock+d.quantity END AS stock_proyectado_si_recibido
FROM public.transfers t JOIN public.details_transfers d ON d.id_transfer=t.id
JOIN public.products p ON p.id=d.id_product
JOIN public.sucursals o ON o.id=t.id_sucursal_send JOIN public.sucursals r ON r.id=t.id_sucursal_received
LEFT JOIN public.stocks s ON s.status AND s.id_product=d.id_product AND
 (s.id_sucursal,s.id_storage) IN ((t.id_sucursal_send,t.id_storage_send),(t.id_sucursal_received,t.id_storage_received))
LEFT JOIN public.valued_inventory_balances b ON (b.id_product,b.id_sucursal,b.id_storage)=(s.id_product,s.id_sucursal,s.id_storage)
WHERE t.cod='TRAS00376';

-- Revisar si hubo despachos posteriores en Casa Matriz, incluso si hoy hay saldo.
SELECT v.movement_date,v.source_type,v.source_id,v.quantity_output,v.output_value
FROM public.transfers t JOIN public.details_transfers d ON d.id_transfer=t.id
JOIN public.valued_kardex_entries v ON (v.id_product,v.id_sucursal,v.id_storage)=
 (d.id_product,t.id_sucursal_received,t.id_storage_received)
WHERE t.cod='TRAS00376' AND v.movement_date>=t.date_received AND v.quantity_output>0
ORDER BY v.movement_date,v.id;

BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='5s';
SET LOCAL TIME ZONE 'America/La_Paz';
SET LOCAL recumet.actor = '0'; -- ID del administrador
CREATE TEMP TABLE resultado376(paso int PRIMARY KEY, sucursal int, almacen int, antes numeric,
 despues numeric, kardex numeric, valorado numeric, asiento bigint) ON COMMIT DROP;

CREATE OR REPLACE FUNCTION pg_temp.revertir376(paso_n int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 actor int:=current_setting('recumet.actor')::int;
 t public.transfers%ROWTYPE; d public.details_transfers%ROWTYPE;
 s public.stocks%ROWTYPE; b public.valued_inventory_balances%ROWTYPE;
 e public.valued_kardex_entries%ROWTYPE;
 destino boolean:=paso_n=1;
 q constant numeric:=8823.8000;
 suc int; alm int; src text; clase text; efecto text; clave text; antiguo text;
 saldo numeric; nuevo numeric; importe numeric; valor numeric; promedio numeric; asiento_id bigint;
 momento timestamptz:=clock_timestamp();
BEGIN
 IF NOT EXISTS(SELECT FROM public.users WHERE id=actor AND status AND role='ADMINISTRADOR' FOR SHARE)
 THEN RAISE EXCEPTION 'Indique el ID real del administrador activo en recumet.actor'; END IF;
 SELECT * INTO STRICT t FROM public.transfers WHERE cod='TRAS00376' FOR UPDATE;
 SELECT * INTO STRICT d FROM public.details_transfers WHERE id_transfer=t.id FOR UPDATE;
 IF t.id<>376 OR t.date_send::date IS DISTINCT FROM DATE '2026-12-12'
    OR d.status IS NOT TRUE OR d.quantity IS DISTINCT FROM q
    OR NOT EXISTS(SELECT FROM public.products WHERE id=d.id_product AND cod='MP-AL-TEN-002')
    OR NOT EXISTS(SELECT FROM public.sucursals WHERE id=t.id_sucursal_send AND upper(trim(name))='SUCURSAL SANTA CRUZ NORTE')
    OR NOT EXISTS(SELECT FROM public.sucursals WHERE id=t.id_sucursal_received AND upper(trim(name))='CASA MATRIZ')
 THEN RAISE EXCEPTION 'El documento no coincide con la captura'; END IF;
 IF EXISTS(SELECT FROM public.transfer_review_notes WHERE id_transfer=t.id)
 THEN RAISE EXCEPTION 'Existen notas de revision. Usar el flujo de conciliacion del ERP'; END IF;
 IF destino THEN
   IF t.status IS DISTINCT FROM 'RECEIVED' OR t.date_received::date IS DISTINCT FROM DATE '2026-12-14'
      OR d.quantity_received IS DISTINCT FROM q OR d.accounting_status IS DISTINCT FROM 'CONTABILIZADO'
   THEN RAISE EXCEPTION 'Recepcion no contabilizada, ya revertida o diferente'; END IF;
   suc:=t.id_sucursal_received; alm:=t.id_storage_received;
   src:=t.id::text;
   IF nullif(t.reception_attempt_key,'') IS NOT NULL AND t.reception_attempt_key NOT LIKE 'legacy-%'
   THEN src:=src||':R:'||t.reception_attempt_key; END IF;
   clase:='TRANSFER_RECEPTION_CANCELLATION'; efecto:='REVERSE_BASE_RECEIPT';
   antiguo:='PRESERVE_ORIGINAL_RECEIPT';
 ELSE
   IF paso_n<>2 OR NOT EXISTS(SELECT FROM pg_temp.resultado376 WHERE paso=1)
      OR t.status IS DISTINCT FROM 'PENDING' OR d.quantity_received IS NOT NULL
      OR d.accounting_status IS DISTINCT FROM 'REVERTIDO'
   THEN RAISE EXCEPTION 'Primero se debe revertir la recepcion'; END IF;
   suc:=t.id_sucursal_send; alm:=t.id_storage_send; src:=t.id::text;
   clase:='TRANSFER_CANCELLATION'; efecto:='RESTORE_ORIGIN'; antiguo:='PRESERVE_ORIGINAL_OUTPUT';
 END IF;
 clave:=clase||':'||src;
 IF EXISTS(SELECT FROM public.kardex_movements WHERE source_id=src AND
    (source_type=clase OR (destino AND source_type='TRANSFER_RECEPTION' AND status)))
 THEN RAISE EXCEPTION 'Hay movimientos adicionales o una anulacion previa'; END IF;
 SELECT * INTO STRICT s FROM public.stocks WHERE status AND id_product=d.id_product AND id_sucursal=suc AND id_storage=alm FOR UPDATE;
 SELECT * INTO STRICT b FROM public.valued_inventory_balances WHERE id_product=d.id_product AND id_sucursal=suc AND id_storage=alm FOR UPDATE;
 SELECT * INTO STRICT e FROM public.valued_kardex_entries WHERE source_id=src AND source_detail_id=d.id::text
   AND source_type=(CASE WHEN destino THEN 'TRANSFER_RECEIVED' ELSE 'TRANSFER_SENT' END)
   AND effect_type=(CASE WHEN destino THEN 'BASE_RECEIPT' ELSE 'ORIGINAL' END)
   AND id_product=d.id_product AND id_sucursal=suc AND id_storage=alm FOR UPDATE;
 SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0) INTO saldo FROM public.view_kardex_detalle
 WHERE id_product=d.id_product AND id_sucursal=suc AND id_storage=alm;
 IF s.stock IS DISTINCT FROM saldo OR b.quantity IS DISTINCT FROM saldo OR saldo<0
    OR b.valuation_status IS DISTINCT FROM 'VALUED' OR e.valuation_status IS DISTINCT FROM 'VALUED'
    OR e.applied_unit_cost IS NULL OR e.applied_unit_cost<0
    OR e.quantity_input IS DISTINCT FROM (CASE WHEN destino THEN q ELSE 0 END)
    OR e.quantity_output IS DISTINCT FROM (CASE WHEN destino THEN 0 ELSE q END)
    OR EXISTS(SELECT FROM public.valued_kardex_entries WHERE original_entry_id=e.id)
 THEN RAISE EXCEPTION 'Paso %: revisar stock %, kardex %, valorado % y asiento %',paso_n,s.stock,saldo,b.quantity,e.id; END IF;
 nuevo:=saldo+(CASE WHEN destino THEN -q ELSE q END);
 IF nuevo<0 OR EXISTS(SELECT FROM public.transfer_review_inventory_holds WHERE id_product=d.id_product
    AND id_sucursal=suc AND id_storage=alm AND disposition<>'LIBERADO_POR_AJUSTE' AND quantity>0)
 THEN RAISE EXCEPTION 'Stock insuficiente o retenido en sucursal %',suc; END IF;
 importe:=CASE WHEN destino THEN e.input_value ELSE e.output_value END;
 valor:=b.balance_value+(CASE WHEN destino THEN -importe ELSE importe END);
 IF importe IS NULL OR importe<0 OR valor IS NULL OR valor<0 OR (nuevo=0 AND valor<>0)
 THEN RAISE EXCEPTION 'Revisar el costo historico y el valor residual'; END IF;
 promedio:=round(valor/nullif(nuevo,0),4);
 IF destino THEN
   UPDATE public.details_transfers SET quantity_received=NULL,observation=NULL,tolerance_decision=NULL,
    receipt_difference_percentage=NULL,accounting_status='REVERTIDO',accounting_applied_at=NULL,"updatedAt"=momento WHERE id=d.id;
   UPDATE public.transfers SET status='PENDING',id_user_received=NULL,id_storage_received=NULL,
    observations_received=NULL,date_received=NULL,"updatedAt"=momento WHERE id=t.id;
 ELSE
   UPDATE public.transfers SET status='ANULADO',"updatedAt"=momento WHERE id=t.id;
 END IF;
 -- Si la vista dejo de mostrar el movimiento original, conservarlo una sola vez.
 SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0) INTO saldo FROM public.view_kardex_detalle
 WHERE id_product=d.id_product AND id_sucursal=suc AND id_storage=alm;
 IF saldo=nuevo THEN
   INSERT INTO public.kardex_movements(type,date,details,quantity,cost,price,total,id_product,id_user,id_sucursal,id_storage,
    status,registry_number,source_type,source_id,source_detail_id,effect_type,idempotency_key,"createdAt","updatedAt")
   VALUES(CASE WHEN destino THEN 'INPUT' ELSE 'OUTPUT' END,CASE WHEN destino THEN t.date_received ELSE t.date_send END,
     CASE WHEN destino THEN 'RECEPCION ORIGINAL TRAS00376' ELSE 'SALIDA ORIGINAL TRAS00376' END,
     q,coalesce(d.cost,0),0,0,d.id_product,actor,suc,alm,true,t.registry_number,clase,src,d.id::text,antiguo,
     clave||':'||d.id||':'||antiguo,momento,momento);
 ELSIF saldo<>s.stock THEN RAISE EXCEPTION 'Efecto imprevisto en view_kardex_detalle'; END IF;
 INSERT INTO public.kardex_movements(type,date,details,quantity,cost,price,total,id_product,id_user,id_sucursal,id_storage,
    status,registry_number,source_type,source_id,source_detail_id,effect_type,idempotency_key,"createdAt","updatedAt")
 VALUES(CASE WHEN destino THEN 'OUTPUT' ELSE 'INPUT' END,momento,
     CASE WHEN destino THEN 'ANULACION RECEPCION TRAS00376' ELSE 'BAJA TRAS00376 - REPOSICION ORIGEN' END,
     q,coalesce(d.cost,0),0,0,d.id_product,actor,suc,alm,true,t.registry_number,clase,src,d.id::text,efecto,
     clave||':'||d.id||':'||efecto,momento,momento);
 UPDATE public.stocks SET stock=nuevo,"updatedAt"=momento WHERE id=s.id;
 INSERT INTO public.valued_kardex_entries(movement_date,source_sequence,source_type,source_id,source_detail_id,effect_type,
   id_product,id_sucursal,id_storage,id_user,quantity_input,quantity_output,applied_unit_cost,input_value,output_value,
   quantity_after,average_unit_cost_after,balance_value_after,valuation_status,original_entry_id,"createdAt","updatedAt")
 VALUES(momento,90,'REVERSAL',clave,d.id::text,efecto,d.id_product,suc,alm,actor,e.quantity_output,e.quantity_input,
   e.applied_unit_cost,CASE WHEN NOT destino THEN importe END,CASE WHEN destino THEN importe END,
   nuevo,promedio,valor,'VALUED',e.id,momento,momento) RETURNING id INTO asiento_id;
 UPDATE public.valued_inventory_balances SET quantity=nuevo,average_unit_cost=promedio,balance_value=valor,
   valuation_reason=NULL,last_entry_id=asiento_id,"updatedAt"=momento WHERE id=b.id;
 INSERT INTO public.histories(id_user,id_sucursal,description,type,module,action,id_reference,status,"createdAt","updatedAt")
 VALUES(actor,suc,concat('TRAS00376 - Reversion de traslado registrado solo en sistema. ',efecto,
   '. MP-AL-TEN-002. Antes: ',s.stock,', despues: ',nuevo,'. Usuario recepcion: ',t.id_user_received,
   '. Fecha recepcion: ',t.date_received,'. Almacen: ',alm,'. SQL: ',session_user),
   CASE WHEN destino THEN 'ANULACION RECEPCION' ELSE 'BAJA TRASLADO' END,'TRANSFER','DELETE',t.id,true,momento,momento);
 INSERT INTO pg_temp.resultado376
 SELECT paso_n,suc,alm,s.stock,nuevo,coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0),
   (SELECT quantity FROM public.valued_inventory_balances WHERE id=b.id),asiento_id
 FROM public.view_kardex_detalle WHERE id_product=d.id_product AND id_sucursal=suc AND id_storage=alm;
 IF EXISTS(SELECT FROM pg_temp.resultado376 x WHERE x.kardex IS DISTINCT FROM x.despues OR x.valorado IS DISTINCT FROM x.despues
   OR (SELECT stock FROM public.stocks WHERE status AND id_product=d.id_product AND id_sucursal=x.sucursal AND id_storage=x.almacen)
      IS DISTINCT FROM x.despues
   OR (SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0) FROM public.view_kardex_detalle
       WHERE id_product=d.id_product AND id_sucursal=x.sucursal AND id_storage=x.almacen) IS DISTINCT FROM x.despues)
 THEN RAISE EXCEPTION 'Paso %: el saldo final no coincide. Cancelando ambas operaciones',paso_n; END IF;
END;
$$;

-- CONSULTA 1 | Descontar en CASA MATRIZ y dejar el traslado PENDING.
SELECT pg_temp.revertir376(1);
-- CONSULTA 2 | Restituir en SANTA CRUZ NORTE y dejar el traslado ANULADO.
SELECT pg_temp.revertir376(2);

SELECT * FROM pg_temp.resultado376 ORDER BY paso;
SELECT id,cod,status,date_received FROM public.transfers WHERE cod='TRAS00376';
DROP FUNCTION pg_temp.revertir376(int);
ROLLBACK;
