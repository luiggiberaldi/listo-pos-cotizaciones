-- OP-2026-099 — EJECUTADO en producción el 2026-11-26 con orden del dueño:
--   "antes de continuar tecnohierro hizo el 13 d este mes un abono de 380 usdt anota ese abono"
-- TecnoHierro Vp C.a (#937762): abono de $380,00 en USDT con fecha real 13-nov-2026 (12:00 p. m. VE),
-- aplicado al despacho #4100 (cuyo saldo pendiente pasa de $434,40 a $54,40).
-- El despacho #4934 ($1.740,57, del 24-nov) queda intacto; deuda total del cliente pasa de $2.174,97 a $1.794,97.
-- No queda con fecha de hoy: el reporte de hoy (26-nov) no cambia en movimientos. Sin comisiones (vendedor EMPRESA).
-- Todo o nada: si la deuda cambió, si ya existe el abono del 13-nov o si el saldo final no es $1.794,97, no se guarda nada.
-- Deshacer: anular el movimiento con descripción "corrección OP-2026-099" desde la ficha del cliente, con motivo.
do $$
declare
  v_cli uuid := 'dc0ae168-1020-4aff-8675-5b8a233e359d'; -- TecnoHierro Vp C.a (#937762)
  v_desp uuid := '75b099ce-9ce0-49ac-a5f2-6b90f1410fdc'; -- DES-04100 (saldo pendiente antes: $434,40)
  v_admin uuid := '3b492293-e2d1-4ed0-927d-510b7226dc15'; -- usuario ADMINISTRADOR
  v_cuenta uuid := '74dd6821-963d-406e-8621-47352e0df27e';
  v_saldo numeric;
  v_favor numeric;
  v_abono_id uuid;
begin
  if (select saldo_pendiente from public.clientes where id = v_cli) <> 2174.97
     or (select saldo_a_favor from public.clientes where id = v_cli) <> 0 then
    raise exception 'LA DEUDA O EL SALDO A FAVOR CAMBIÓ: no se hace nada';
  end if;

  if exists (
    select 1 from public.cuentas_por_cobrar
    where cliente_id = v_cli and tipo = 'abono'
      and monto_usd = 380.00
      and creado_en >= '2026-11-13 00:00:00-04'::timestamptz
      and creado_en <  '2026-11-14 00:00:00-04'::timestamptz
  ) then
    raise exception 'YA EXISTE UN ABONO DE $380 EL 13-NOV: no se duplica';
  end if;

  insert into public.cuentas_por_cobrar (
    cliente_id, despacho_id, cuenta_id, tipo, monto_usd, saldo_usd,
    forma_pago_abono, referencia, descripcion, metodo_pago, creado_en, registrado_por
  ) values (
    v_cli, v_desp, v_cuenta, 'abono', 380.00, 54.40,
    '[{"metodo":"USDT","monto":380,"referencia":"USDT 13-nov (corrección OP-2026-099)"}]',
    'USDT 13-nov',
    'ABONO PARCIAL DESPACHO #4100 — pago USDT del 13-nov (corrección OP-2026-099)',
    'cxc',
    '2026-11-13 16:00:00+00',
    v_admin
  ) returning id into v_abono_id;

  select saldo_pendiente, saldo_a_favor into v_saldo, v_favor
  from public.clientes where id = v_cli;

  if v_saldo <> 1794.97 or v_favor <> 0 then
    raise exception 'RESULTADO INESPERADO (deuda %, saldo a favor %): no se guarda nada', v_saldo, v_favor;
  end if;

  insert into public.auditoria (
    usuario_id, usuario_nombre, usuario_rol, categoria, accion,
    descripcion, entidad_tipo, entidad_id, meta
  ) values (
    v_admin, 'Corrección OP-2026-099', 'administracion', 'FINANZAS', 'CORRECCION_PAGO_NO_REGISTRADO',
    'Pago USDT de $380,00 del 13-nov-2026 aplicado al despacho #4100 de TecnoHierro Vp C.a (orden del dueño, 2026-11-26)',
    'cliente', v_cli,
    jsonb_build_object(
      'caso', 'OP-2026-099',
      'abono_id', v_abono_id,
      'despacho_id', v_desp,
      'despacho_numero', 4100,
      'monto', 380.00,
      'forma_pago', 'USDT',
      'fecha_real', '2026-11-13',
      'saldo_anterior', 2174.97,
      'saldo_nuevo', 1794.97,
      'autorizado_por', 'dueño'
    )
  );
end $$;
