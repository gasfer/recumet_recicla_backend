-- SOLO RECEPCION TRAS00376. No combinar con revertir_TRAS00376.sql.
-- Ejecutar primero los dos SELECT. Hacer respaldo antes de confirmar.
SELECT id,full_names FROM public.users WHERE role='ADMINISTRADOR' AND status ORDER BY id;
SELECT t.id,t.cod,t.status,t.date_received,t.id_storage_received,p.cod producto,
 d.quantity_received,s.stock,s.stock-d.quantity_received AS saldo_previsto,
 v.id AS asiento_recepcion,b.last_entry_id AS ultimo_asiento,
 v.id=b.last_entry_id AS recepcion_es_ultima
FROM public.transfers t JOIN public.details_transfers d ON d.id_transfer=t.id
JOIN public.products p ON p.id=d.id_product
LEFT JOIN public.stocks s ON s.status AND (s.id_product,s.id_sucursal,s.id_storage)
 =(d.id_product,t.id_sucursal_received,t.id_storage_received)
LEFT JOIN public.valued_inventory_balances b ON (b.id_product,b.id_sucursal,b.id_storage)
 =(d.id_product,t.id_sucursal_received,t.id_storage_received)
LEFT JOIN public.valued_kardex_entries v ON v.source_type='TRANSFER_RECEIVED'
 AND v.source_detail_id=d.id::text AND v.effect_type='BASE_RECEIPT'
 AND v.source_id=CASE WHEN coalesce(t.reception_attempt_key,'')='' OR t.reception_attempt_key LIKE 'legacy-%'
 THEN t.id::text ELSE t.id||':R:'||t.reception_attempt_key END
WHERE t.cod='TRAS00376';

-- Ejecutar desde BEGIN hasta el final en una sesion nueva. Si falla, ejecutar ROLLBACK.
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL lock_timeout='5s';
SET LOCAL TIME ZONE 'America/La_Paz';
CREATE TEMP TABLE resultado_recepcion_376 (
 stock_id integer, sucursal integer, almacen integer, producto integer,
 stock_antes numeric, cantidad_retirada numeric, stock_final numeric,
 kardex_final numeric, cantidad_valorada_final numeric, asiento_eliminado bigint
) ON COMMIT DROP;
DO $recepcion$
DECLARE
 actor_id integer := 0; -- REEMPLAZAR por el ID del administrador ejecutor
 t public.transfers%ROWTYPE;
 d public.details_transfers%ROWTYPE;
 s public.stocks%ROWTYPE;
 b public.valued_inventory_balances%ROWTYPE;
 e public.valued_kardex_entries%ROWTYPE;
 prev public.valued_kardex_entries%ROWTYPE;
 src text;
 q constant numeric := 8823.8000;
 fisico numeric;
 saldo numeric;
 valor numeric;
 origen numeric;
 stock_resultante numeric;
BEGIN
 -- 1. Bloquear y validar documento, producto, destino y dependencias.
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=actor_id AND status AND role='ADMINISTRADOR' FOR SHARE)
 THEN RAISE EXCEPTION 'Indique su ID de administrador activo en actor_id'; END IF;
 SELECT * INTO STRICT t FROM public.transfers WHERE cod='TRAS00376' FOR UPDATE;
 SELECT * INTO STRICT d FROM public.details_transfers WHERE id_transfer=t.id FOR UPDATE;
 IF t.id<>376 OR t.status IS DISTINCT FROM 'RECEIVED'
    OR t.date_received::date IS DISTINCT FROM DATE '2026-12-14'
    OR t.date_send::date IS DISTINCT FROM DATE '2026-12-12'
    OR t.id_storage_received IS NULL OR d.status IS NOT TRUE
    OR d.quantity IS DISTINCT FROM q OR d.quantity_received IS DISTINCT FROM q
    OR d.accounting_status IS DISTINCT FROM 'CONTABILIZADO'
    OR NOT EXISTS(SELECT 1 FROM public.products WHERE id=d.id_product AND cod='MP-AL-TEN-002')
    OR NOT EXISTS(SELECT 1 FROM public.sucursals WHERE id=t.id_sucursal_received AND upper(trim(name))='CASA MATRIZ')
    OR NOT EXISTS(SELECT 1 FROM public.sucursals WHERE id=t.id_sucursal_send AND upper(trim(name))='SUCURSAL SANTA CRUZ NORTE')
 THEN RAISE EXCEPTION 'Recepcion distinta a la esperada o ya anulada'; END IF;
 src:=t.id::text;
 IF nullif(t.reception_attempt_key,'') IS NOT NULL AND t.reception_attempt_key NOT LIKE 'legacy-%'
 THEN src:=src||':R:'||t.reception_attempt_key; END IF;
 IF EXISTS(SELECT 1 FROM public.transfer_review_notes WHERE id_transfer=t.id)
 OR EXISTS(SELECT 1 FROM public.transfer_review_resolution_actions WHERE operation_type='TRANSFER' AND operation_id=t.id)
 OR EXISTS(SELECT 1 FROM public.transfer_historical_difference_completions WHERE id_transfer=t.id)
 OR EXISTS(SELECT 1 FROM public.transfer_review_inventory_holds WHERE id_product=d.id_product
   AND id_sucursal=t.id_sucursal_received AND id_storage=t.id_storage_received
   AND disposition<>'LIBERADO_POR_AJUSTE' AND quantity>0)
 OR EXISTS(SELECT 1 FROM public.kardex_movements WHERE source_id=src
   AND source_type IN ('TRANSFER_RECEPTION','TRANSFER_RECEPTION_CANCELLATION'))
 THEN RAISE EXCEPTION 'Hay conciliaciones, retenciones o movimientos explicitos. Revisar antes de borrar'; END IF;

 SELECT * INTO STRICT s FROM public.stocks WHERE status AND id_product=d.id_product
   AND id_sucursal=t.id_sucursal_received AND id_storage=t.id_storage_received FOR UPDATE;
 SELECT * INTO STRICT b FROM public.valued_inventory_balances WHERE id_product=d.id_product
   AND id_sucursal=s.id_sucursal AND id_storage=s.id_storage FOR UPDATE;
 SELECT * INTO STRICT e FROM public.valued_kardex_entries WHERE source_type='TRANSFER_RECEIVED'
   AND source_id=src FOR UPDATE;
 IF e.source_detail_id IS DISTINCT FROM d.id::text OR e.effect_type IS DISTINCT FROM 'BASE_RECEIPT'
 OR (e.id_product,e.id_sucursal,e.id_storage) IS DISTINCT FROM (d.id_product,s.id_sucursal,s.id_storage)
 OR e.quantity_input IS DISTINCT FROM q OR e.quantity_output IS DISTINCT FROM 0
 OR e.valuation_status IS DISTINCT FROM 'VALUED' OR e.input_value IS NULL OR e.input_value<0
 OR b.last_entry_id IS DISTINCT FROM e.id OR b.valuation_status IS DISTINCT FROM 'VALUED'
 OR b.quantity IS DISTINCT FROM e.quantity_after OR b.balance_value IS DISTINCT FROM e.balance_value_after
 OR EXISTS(SELECT 1 FROM public.valued_kardex_entries WHERE original_entry_id=e.id
   OR (id_product=d.id_product AND id_sucursal=s.id_sucursal AND id_storage=s.id_storage
       AND (id>e.id OR movement_date>e.movement_date)))
 THEN RAISE EXCEPTION 'Asiento incompatible o con movimientos posteriores. No borrar sin reconstruir el valorado'; END IF;
 SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0) INTO fisico
 FROM public.view_kardex_detalle WHERE id_product=d.id_product AND id_sucursal=s.id_sucursal AND id_storage=s.id_storage;
 SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0) INTO origen
 FROM public.view_kardex_detalle WHERE id_product=d.id_product AND id_sucursal=t.id_sucursal_send AND id_storage=t.id_storage_send;
 IF s.stock IS DISTINCT FROM fisico OR b.quantity IS DISTINCT FROM fisico OR fisico<q
 THEN RAISE EXCEPTION 'Stock %, fisico %, valorado %. Saldo insuficiente o descuadrado',s.stock,fisico,b.quantity; END IF;
 -- 2. Reconstruir y validar el saldo previo antes de modificar datos.
 saldo:=s.stock-d.quantity_received;
 valor:=b.balance_value-e.input_value;
 SELECT * INTO prev FROM public.valued_kardex_entries WHERE id_product=d.id_product
   AND id_sucursal=s.id_sucursal AND id_storage=s.id_storage AND id<e.id ORDER BY id DESC LIMIT 1 FOR UPDATE;
 IF valor IS NULL OR valor<0 OR (saldo=0 AND valor<>0)
 OR (prev.id IS NULL AND (saldo<>0 OR valor<>0))
 OR (prev.id IS NOT NULL AND (prev.quantity_after IS DISTINCT FROM saldo
     OR prev.balance_value_after IS DISTINCT FROM valor OR prev.valuation_status IS DISTINCT FROM 'VALUED'))
 THEN RAISE EXCEPTION 'No se pudo verificar el saldo anterior a la recepcion'; END IF;

 -- 3. Conservar evidencia del documento, detalle y asiento en histories.
 INSERT INTO public.histories(id_user,id_sucursal,description,type,module,action,id_reference,status,"createdAt","updatedAt")
 VALUES(actor_id,s.id_sucursal,concat('TRAS00376. Anulacion exclusiva de recepcion. SQL ',session_user,
   '. Stock ',fisico,' -> ',saldo,'. ',jsonb_build_object('recepcion',to_jsonb(t),'detalle',to_jsonb(d),'asiento',to_jsonb(e))),
   'ANULACION RECEPCION','TRANSFER','DELETE',t.id,true,now(),now());
 -- 4. Restar una sola vez lo recibido, en el stock activo del destino.
 UPDATE public.stocks AS st
 SET stock=st.stock-d.quantity_received,"updatedAt"=now()
 WHERE st.id=s.id AND st.status AND st.id_product=d.id_product
   AND st.id_sucursal=t.id_sucursal_received AND st.id_storage=t.id_storage_received
   AND st.stock=s.stock AND st.stock>=d.quantity_received
 RETURNING st.stock INTO STRICT stock_resultante;
 IF stock_resultante IS DISTINCT FROM saldo THEN RAISE EXCEPTION 'Resta incorrecta en stocks'; END IF;
 -- 5. Restaurar el saldo valorado y desvincular el asiento de la recepcion.
 UPDATE public.valued_inventory_balances SET quantity=saldo,balance_value=valor,
   average_unit_cost=prev.average_unit_cost_after,last_entry_id=prev.id,
   valuation_status=coalesce(prev.valuation_status,'UNVALUED'),
   valuation_reason=CASE WHEN prev.id IS NULL THEN 'Saldo pendiente de primera entrada valorada.' ELSE prev.valuation_reason END,
   "updatedAt"=now() WHERE id=b.id AND last_entry_id=e.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cambio el ultimo asiento valorado'; END IF;
 -- 6. Eliminar exclusivamente el asiento BASE_RECEIPT que ya se valido.
 DELETE FROM public.valued_kardex_entries WHERE id=e.id AND source_type='TRANSFER_RECEIVED' AND source_id=src;
 IF NOT FOUND THEN RAISE EXCEPTION 'No se retiro el asiento'; END IF;
 -- 7. Limpiar la recepcion del detalle sin tocar la cantidad enviada.
 UPDATE public.details_transfers SET quantity_received=NULL,observation=NULL,tolerance_decision=NULL,
   receipt_difference_percentage=NULL,accounting_status='REVERTIDO',accounting_applied_at=NULL,"updatedAt"=now()
 WHERE id=d.id AND id_transfer=t.id AND quantity_received=q;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cambio el detalle de recepcion'; END IF;
 -- 8. Dejar el traslado pendiente. Mantener sucursal destino y salida de origen.
 UPDATE public.transfers SET status='PENDING',date_received=NULL,id_storage_received=NULL,
   id_user_received=NULL,id_user_received_weighed=NULL,received_responsible=NULL,
   received_weighing_responsible=NULL,observations_received=NULL,reception_attempt_key=NULL,"updatedAt"=now()
 WHERE id=t.id AND status='RECEIVED';
 IF NOT FOUND THEN RAISE EXCEPTION 'Cambio el estado del traslado'; END IF;

 -- 9. Verificar los tres saldos y la salida original antes de confirmar.
 SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0) INTO fisico
 FROM public.view_kardex_detalle WHERE id_product=d.id_product AND id_sucursal=s.id_sucursal AND id_storage=s.id_storage;
 IF fisico IS DISTINCT FROM saldo OR (SELECT stock FROM public.stocks WHERE id=s.id) IS DISTINCT FROM saldo
 OR NOT EXISTS(SELECT 1 FROM public.valued_inventory_balances WHERE id=b.id AND quantity=saldo AND balance_value=valor
    AND last_entry_id IS NOT DISTINCT FROM prev.id)
 OR NOT EXISTS(SELECT 1 FROM public.transfers WHERE id=t.id AND status='PENDING' AND date_received IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.details_transfers WHERE id=d.id AND quantity=q AND quantity_received IS NULL AND accounting_status='REVERTIDO')
 OR EXISTS(SELECT 1 FROM public.valued_kardex_entries WHERE id=e.id)
 OR origen IS DISTINCT FROM (SELECT coalesce(sum(quantity_input),0)-coalesce(sum(quantity_output),0)
 FROM public.view_kardex_detalle WHERE id_product=d.id_product AND id_sucursal=t.id_sucursal_send AND id_storage=t.id_storage_send)
 THEN RAISE EXCEPTION 'Control final fallido. Cancelando'; END IF;
 INSERT INTO pg_temp.resultado_recepcion_376
 SELECT s.id,s.id_sucursal,s.id_storage,d.id_product,s.stock,d.quantity_received,stock_resultante,
        fisico,v.quantity,e.id FROM public.valued_inventory_balances v WHERE v.id=b.id;
 RAISE NOTICE 'TRAS00376 PENDING. Casa Matriz: antes %, despues %, kardex %. Origen sin cambio: %',s.stock,saldo,fisico,origen;
END;
$recepcion$;
SELECT t.cod,t.status,d.quantity AS enviado,d.quantity_received AS recibido,d.accounting_status,r.*
FROM public.transfers t JOIN public.details_transfers d ON d.id_transfer=t.id
CROSS JOIN pg_temp.resultado_recepcion_376 r WHERE t.cod='TRAS00376';
ROLLBACK; -- Ensayo. Tras validar, sustituir esta ultima linea por COMMIT; y repetir el bloque.
