-- OP-2026-119 — Corrección de "pagos de más" en producción (grupos A, B, E y ajustes de $0).
-- Aprobado por el dueño el 2026-11-30: "guarda el motivo como error del sistema, arranca".
-- Requisitos: migración 328 aplicada y código del "Ajuste de cuenta" publicado (reporte y cierre a Finanzas).
-- Todo va en UN solo paso: si cualquier comprobación falla, la base deshace todo (no queda nada a medias).
--
--   A. 13 registros "Pago con Saldo a Favor…" guardados como abono → consumo de saldo a favor (N4).
--   B. Decoraciones Encendo: anular el "Cruce – NO PROCEDE" de $2.144 (duplicó la devolución del despacho #1863).
--   E. Beatriz Landadeta: anular los 2 abonos de prueba de $0,01.
--   Ajustes: Encendo $195 (despacho #1954) y El Gran Adonay $0,34 (despacho #4807) → deuda $0.
-- Resultado esperado: v_cxc_pagado_de_mas pasa de 16 a 3 clientes (Carlos Escalona, Adalberto Rojas, A_40);
-- los 16 clientes siguen con deuda $0 y ningún saldo a favor cambia.

begin;

-- 0. Foto previa para comparar al final
create temporary table op119_antes on commit drop as
select c.id, c.nombre, round(c.saldo_pendiente::numeric, 2) deuda, round(c.saldo_a_favor::numeric, 2) favor
  from public.clientes c where c.id in (select cliente_id from public.v_cxc_pagado_de_mas);

do $$
begin
  if (select count(*) from op119_antes) <> 16 then raise exception 'OP119: se esperaban 16 clientes con pagos de más'; end if;
  if (select round(sum(pagado_de_mas_usd), 2) from public.v_cxc_pagado_de_mas) <> 4969.71 then raise exception 'OP119: el total ya no es $4.969,71'; end if;
end $$;

-- A. N4: 13 registros
create temporary table op119_n4 on commit drop as
select * from public.cuentas_por_cobrar
 where tipo = 'abono' and forma_pago_abono = 'Saldo a favor' and descripcion ilike 'Pago con Saldo a Favor%';

do $$
begin
  if (select count(*) from op119_n4) <> 13 or (select round(sum(monto_usd), 2) from op119_n4) <> 1014.03 then
    raise exception 'OP119: los registros N4 no son 13 / $1.014,03';
  end if;
end $$;

insert into public.auditoria (usuario_id, usuario_nombre, usuario_rol, categoria, accion, descripcion, entidad_tipo, entidad_id, meta)
select '00000000-0000-0000-0000-000000000000', 'Corrección OP-2026-119', 'sistema', 'FINANZAS', 'CORRECCION_DATOS_CXC',
       format('Error del sistema: registro de $%s "Pago con Saldo a Favor" pasa de abono a consumo de saldo a favor', round(r.monto_usd, 2)),
       'cliente', r.cliente_id, jsonb_build_object('caso', 'OP-2026-119', 'grupo', 'A', 'copia', to_jsonb(r.*))
  from op119_n4 r;

update public.cuentas_por_cobrar c set tipo = 'consumo_credito' from op119_n4 r where c.id = r.id;

-- B y E. Anular con la herramienta del sistema (copia en cxc_movimientos_borrados + auditoría REVERTIR_ABONO)
do $$
declare v record;
begin
  select * into v from public.cuentas_por_cobrar where id = '50078f48-92f0-42dc-a07d-f856f0a36884';
  if not found or v.tipo <> 'abono' or v.monto_usd <> 2144 then raise exception 'OP119: no se encontró el Cruce de Encendo de $2.144'; end if;
  perform public.cxc_anular_movimiento('50078f48-92f0-42dc-a07d-f856f0a36884', null,
    '00000000-0000-0000-0000-000000000000', 'Corrección OP-2026-119', 'sistema',
    'Error del sistema: el Cruce manual NO PROCEDE duplicó la devolución del despacho #1863 (OP-2026-119)');

  perform public.cxc_anular_movimiento(x.id, null,
    '00000000-0000-0000-0000-000000000000', 'Corrección OP-2026-119', 'sistema',
    'Error del sistema: abono de prueba temporal de $0,01 (OP-2026-119)')
    from public.cuentas_por_cobrar x
   where x.id in ('62014bd0-bf14-4b32-a7e7-b559b6444794', '998c4439-edb8-43b5-9b04-c43a895d9e37')
     and x.tipo = 'abono' and x.monto_usd = 0.01;
  if exists (select 1 from public.cuentas_por_cobrar where id in ('62014bd0-bf14-4b32-a7e7-b559b6444794', '998c4439-edb8-43b5-9b04-c43a895d9e37')) then
    raise exception 'OP119: no se anularon los abonos de prueba de Beatriz';
  end if;
end $$;

-- Ajustes de cuenta para dejar en $0 (Encendo $195 · El Gran Adonay $0,34)
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('004f41a7-499c-436f-9216-ad415f04b075'::uuid, 'dbaa938b-5b95-4525-b263-87c74348de01'::uuid, 195.00::numeric, 1954, md5('op-2026-119-ajuste-encendo')::uuid),
      ('5337493a-138d-47b5-8809-3cbce844c810'::uuid, 'ec1cd878-38cb-4774-938f-5ab8c9952052'::uuid, 0.34::numeric, 4807, md5('op-2026-119-ajuste-gran-adonay')::uuid)
    ) t(cliente_id, despacho_id, monto, numero, clave)
  loop
    if abs((select saldo_pendiente from public.clientes where id = r.cliente_id) - r.monto) > 0.005 then
      raise exception 'OP119: la deuda del despacho #% no quedó en $% antes del ajuste', r.numero, r.monto;
    end if;
    insert into public.cuentas_por_cobrar (cliente_id, despacho_id, tipo, monto_usd, saldo_usd, forma_pago_abono, referencia,
                                           descripcion, registrado_por, cuenta_id, idempotency_key)
    select r.cliente_id, r.despacho_id, 'abono', r.monto, 0, 'Ajuste de cuenta', 'OP-2026-119',
           format('Ajuste de cuenta — Error del sistema (OP-2026-119), despacho #%s', r.numero),
           '00000000-0000-0000-0000-000000000000', c.cuenta_id, r.clave
      from public.clientes c where c.id = r.cliente_id;
    insert into public.auditoria (usuario_id, usuario_nombre, usuario_rol, categoria, accion, descripcion, entidad_tipo, entidad_id, meta)
    values ('00000000-0000-0000-0000-000000000000', 'Corrección OP-2026-119', 'sistema', 'FINANZAS', 'CORRECCION_DATOS_CXC',
            format('Error del sistema: ajuste de cuenta de $%s cierra la deuda del despacho #%s', r.monto, r.numero),
            'cliente', r.cliente_id, jsonb_build_object('caso', 'OP-2026-119', 'grupo', 'ajuste', 'despacho', r.numero, 'monto', r.monto));
  end loop;
end $$;

-- Comprobaciones finales (si alguna falla, se deshace todo)
do $$
declare v_restantes text;
begin
  select string_agg(c.nombre, ', ' order by c.nombre) into v_restantes
    from public.v_cxc_pagado_de_mas v join public.clientes c on c.id = v.cliente_id;
  if (select count(*) from public.v_cxc_pagado_de_mas) <> 3
     or exists (select 1 from public.v_cxc_pagado_de_mas where cliente_id not in
                ('67533d57-1c90-4296-bd76-27ef791ec765', '8d78c17c-d141-4586-b122-d67836314242', '03fe9433-ed48-480f-9f62-bc0df3a00fb2')) then
    raise exception 'OP119: deberían quedar solo Carlos Escalona, Adalberto Rojas y A_40; quedan: %', v_restantes;
  end if;
  if exists (select 1 from op119_antes a join public.clientes c on c.id = a.id
              where round(c.saldo_pendiente::numeric, 2) <> 0 or round(c.saldo_a_favor::numeric, 2) <> a.favor) then
    raise exception 'OP119: algún cliente cambió de deuda o de saldo a favor';
  end if;
end $$;

select 'OK' as resultado,
       (select count(*) from public.v_cxc_pagado_de_mas) as clientes_con_pagos_de_mas,
       (select round(sum(pagado_de_mas_usd), 2) from public.v_cxc_pagado_de_mas) as monto_restante;

commit;
