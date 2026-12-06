import fs from 'node:fs'

// ─── Auditor nocturno — PRINCIPAL (SOLO LECTURA) ─────────────────────────────
// SECCIÓN 1: saldos de clientes (replay del ledger vs columnas).
// SECCIÓN 2: integridad del ledger de comisiones vs despachos entregados.
// SECCIÓN 3 (OP-2026-119): "pagos de más" — clientes cuyos pagos superan sus
// deudas (el sobrante queda escondido y se come la próxima compra a crédito).
// SECCIÓN 4 (OP-2026-135): salud de Supabase (Tiempo Real, API, BD y Auth en
// las últimas 24h) — detecta tormentas de reconexión o picos de errores.
//
// Regla sección 1: el ledger (cuentas_por_cobrar) es la fuente de verdad. Las
// columnas saldo_pendiente / saldo_a_favor de clientes deben coincidir con el
// replay canónico del ledger (fórmula validada en release 12, incluye consumo_credito).
//
// Regla sección 2: la fila de comisiones tiene invariantes internas de dinero
// (hard fail) y la cobertura de despachos entregados comisionables se vigila
// como warning (reporta, no tumba el run — hay flujos históricos/manuales que
// no generan fila y el historial no se repara masivamente).
//
// Guardarraíles:
//  - SOLO SELECT: nunca UPDATE/INSERT/DELETE (riesgo cero para producción).
//  - Guardia de proyecto: se niega a correr contra otro ref que no sea el principal.
//  - Exit 1 si hay divergencias de saldo O invariantes de comisiones rotas →
//    GitHub envía correo + dispara el webhook de alerta.
//  - La reparación NO es automática: tras revisar el reporte se usa el script
//    de reparación con guardas (mismo flujo deliberado del release 12).
//
// Uso local:  node scripts/auditor-saldos-main.mjs   (lee .env del principal)
// Uso en CI:  MAIN_SUPABASE_ACCESS_TOKEN + MAIN_PROJECT_REF por entorno.

const MAIN_REF = 'oyfyuszgjwcepjpngclv'

function readEnvFile(p) {
  try {
    return Object.fromEntries(fs.readFileSync(p, 'utf8').split(/\r?\n/)
      .filter(l => l.includes('=') && !l.startsWith('#'))
      .map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim()] }))
  } catch { return {} }
}

const fileEnv = readEnvFile('.env')
// Precedencia: secreto de CI (MAIN_SUPABASE_ACCESS_TOKEN) → .env local → var
// de sistema genérica (último recurso; en esta máquina una SUPABASE_ACCESS_TOKEN
// de sistema NO válida pisa el .env, por eso el archivo va antes).
const token = process.env.MAIN_SUPABASE_ACCESS_TOKEN || fileEnv.SUPABASE_ACCESS_TOKEN || process.env.SUPABASE_ACCESS_TOKEN
if (!token) {
  console.error('Falta MAIN_SUPABASE_ACCESS_TOKEN (CI) o SUPABASE_ACCESS_TOKEN en .env (local).')
  process.exit(2)
}

// Guardia: SOLO el principal, nunca staging ni otro proyecto.
const ref = process.env.MAIN_PROJECT_REF || MAIN_REF
if (ref !== MAIN_REF) {
  console.error(`Guardia: ref "${ref}" no permitido — el auditor solo corre contra el principal (${MAIN_REF}).`)
  process.exit(2)
}

async function q(sql) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql })
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`Management API ${r.status}: ${t.slice(0, 400)}`)
  return JSON.parse(t)
}

// ─── Sección 4 (OP-2026-135): salud de Supabase (solo lectura, últimas 24h) ──
const UMBRALES_SALUD = {
  realtimeRateLimit: 100,   // SocketJoinRateLimitReached / ChannelRateLimitReached
  realtimePoolTimeout: 20,  // IncreaseSubscriptionConnectionPool
  realtimeOtros: 100,       // Otros ERROR en realtime_logs
  postgrestErrores: 30,     // Errores en API REST (postgrest_logs)
  postgresErrores: 30,      // Errores graves en BD (postgres_logs)
  authErrores: 30,          // Errores en sesiones (auth_logs)
}

async function consultarSaludSupabase() {
  const end = new Date()
  const start = new Date(end.getTime() - (23 * 60 + 55) * 60 * 1000)
  const sql = [
    "select source, severity_text, event_message, count() as cnt, min(timestamp) as first_ts, max(timestamp) as last_ts",
    "from logs",
    "where source in ('realtime_logs', 'postgrest_logs', 'postgres_logs', 'auth_logs')",
    "  and severity_text in ('ERROR', 'FATAL', 'PANIC')",
    "group by source, severity_text, event_message",
    "order by cnt desc",
    "limit 40",
  ].join(' ')
  const url = `https://api.supabase.com/v1/projects/${ref}/analytics/endpoints/logs`
    + `?iso_timestamp_start=${encodeURIComponent(start.toISOString())}`
    + `&iso_timestamp_end=${encodeURIComponent(end.toISOString())}`
    + `&sql=${encodeURIComponent(sql)}`
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const t = await r.text()
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}: ${t.slice(0, 200)}`, alertas: [], resumen: null }
    const parsed = JSON.parse(t)
    if (parsed.error) return { ok: false, error: String(parsed.error), alertas: [], resumen: null }
    const filas = Array.isArray(parsed.result) ? parsed.result : []

    let rtRateLimit = 0, rtPoolTimeout = 0, rtOtros = 0
    let postgrestErr = 0, postgresErr = 0, authErr = 0
    for (const f of filas) {
      const n = Number(f.cnt) || 0
      const msg = String(f.event_message || '')
      if (f.source === 'realtime_logs') {
        if (msg.includes('SocketJoinRateLimitReached') || msg.includes('ChannelRateLimitReached')) rtRateLimit += n
        else if (msg.includes('IncreaseSubscriptionConnectionPool')) rtPoolTimeout += n
        else rtOtros += n
      } else if (f.source === 'postgrest_logs') postgrestErr += n
      else if (f.source === 'postgres_logs') postgresErr += n
      else if (f.source === 'auth_logs') authErr += n
    }

    const alertas = []
    if (rtRateLimit > UMBRALES_SALUD.realtimeRateLimit) {
      alertas.push({ tipo: 'realtime_rate_limit', n: rtRateLimit, umbral: UMBRALES_SALUD.realtimeRateLimit, texto: `Tiempo Real bloqueado por exceso de reconexiones (${rtRateLimit} errores > ${UMBRALES_SALUD.realtimeRateLimit})` })
    }
    if (rtPoolTimeout > UMBRALES_SALUD.realtimePoolTimeout) {
      alertas.push({ tipo: 'realtime_pool_timeout', n: rtPoolTimeout, umbral: UMBRALES_SALUD.realtimePoolTimeout, texto: `Tiempo Real con tiempos de espera agotados en BD (${rtPoolTimeout} errores > ${UMBRALES_SALUD.realtimePoolTimeout})` })
    }
    if (rtOtros > UMBRALES_SALUD.realtimeOtros) {
      alertas.push({ tipo: 'realtime_otros', n: rtOtros, umbral: UMBRALES_SALUD.realtimeOtros, texto: `Otros errores en Tiempo Real (${rtOtros} errores > ${UMBRALES_SALUD.realtimeOtros})` })
    }
    if (postgrestErr > UMBRALES_SALUD.postgrestErrores) {
      alertas.push({ tipo: 'postgrest_errores', n: postgrestErr, umbral: UMBRALES_SALUD.postgrestErrores, texto: `Errores en consultas de la app / PostgREST (${postgrestErr} > ${UMBRALES_SALUD.postgrestErrores})` })
    }
    if (postgresErr > UMBRALES_SALUD.postgresErrores) {
      alertas.push({ tipo: 'postgres_errores', n: postgresErr, umbral: UMBRALES_SALUD.postgresErrores, texto: `Errores graves en base de datos Postgres (${postgresErr} > ${UMBRALES_SALUD.postgresErrores})` })
    }
    if (authErr > UMBRALES_SALUD.authErrores) {
      alertas.push({ tipo: 'auth_errores', n: authErr, umbral: UMBRALES_SALUD.authErrores, texto: `Errores en inicios de sesión / Auth (${authErr} > ${UMBRALES_SALUD.authErrores})` })
    }

    return {
      ok: true,
      error: null,
      alertas,
      filas,
      resumen: { rtRateLimit, rtPoolTimeout, rtOtros, postgrestErr, postgresErr, authErr },
    }
  } catch (err) {
    return { ok: false, error: err?.message || String(err), alertas: [], resumen: null }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SECCIÓN 2: SQL de integridad de comisiones.
//   C1–C5: invariantes de dinero dentro de la fila (hard fail).
//   W1–W3: huecos de cobertura (warning, no tumban el run).
// W1 usa el helper VIVO comision_238b_cod_pendiente (release 09) para no
// duplicar la regla COD — paridad exacta con la RPC de comisiones. Ventana de
// 30 días mantiene el reporte accionable; lo viejo es histórico.
const VENTANA_DIAS = 30

const SQL_COMISIONES = `
-- C1: identidad básica total = cabilla + otros
SELECT 'C1_identidad' AS check_id, COUNT(*)::int AS n,
  COALESCE(jsonb_agg(jsonb_build_object('id', id, 'total', totalcomision, 'cab', comisioncabilla, 'otr', comisionotros) ORDER BY id), '[]'::jsonb) AS detalle
FROM public.comisiones WHERE ROUND(comisioncabilla+comisionotros,2) <> ROUND(totalcomision,2)
UNION ALL
-- C2: liberación proporcional rota (lib+ret != total, incluye lib>total)
SELECT 'C2_liberacion', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('id', id, 'total', totalcomision, 'lib', comision_liberada, 'ret', comision_retenida) ORDER BY id), '[]'::jsonb)
FROM public.comisiones WHERE ROUND(comision_liberada+comision_retenida,2) <> ROUND(totalcomision,2)
UNION ALL
-- C3: duplicados (despacho, vendedor)
SELECT 'C3_duplicados', COUNT(*)::int, '[]'::jsonb
FROM (SELECT despachoid, vendedorid FROM public.comisiones GROUP BY 1,2 HAVING COUNT(*)>1) d
UNION ALL
-- C4: pagos imposibles (negativo o mayor al total)
SELECT 'C4_pagos_imposibles', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('id', id, 'total', totalcomision, 'pagado', montopagado, 'estado', estado) ORDER BY id), '[]'::jsonb)
FROM public.comisiones WHERE montopagado < 0 OR montopagado > totalcomision
UNION ALL
-- C5: huérfanas (despacho no existe)
SELECT 'C5_huerfanas', COUNT(*)::int, '[]'::jsonb
FROM public.comisiones c WHERE NOT EXISTS (SELECT 1 FROM public.notas_despacho d WHERE d.id = c.despachoid)
UNION ALL
-- W1: entregados comisionables sin fila (ventana 30d).
--   Espejo EXACTO de las exclusiones by-design verificadas por auditoría (2026-09-11):
--   1) venta del card: rol <> vendedor_sin_comision (regla 136)
--   2) dueño del cliente NO comisionable (regla RPC 238b): jefe/admin/logistica/
--      administracion/desarrollador, o vendedor_sin_comision interno sin markup
--   3) COD pendiente (helper vivo, release 09)
--   4) donación en cualquier método (política del Worker: pagoEsDonacion)
SELECT 'W1_huecos_entregados', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('numero', d.numero, 'fecha', d.creado_en::date, 'vendedor', u.nombre, 'total', d.total_usd) ORDER BY d.creado_en DESC), '[]'::jsonb)
FROM public.notas_despacho d
JOIN public.usuarios u ON u.id = d.vendedor_id
LEFT JOIN public.clientes cl ON cl.id = d.cliente_id
LEFT JOIN public.usuarios du ON du.id = cl.vendedor_id
WHERE d.estado = 'entregada'
  AND d.entregada_en > now() - interval '${VENTANA_DIAS} days'
  AND u.rol <> 'vendedor_sin_comision'
  AND NOT EXISTS (SELECT 1 FROM public.comisiones c WHERE c.despachoid = d.id)
  AND NOT public.comision_238b_cod_pendiente(d.forma_pago_cliente, d.forma_pago)
  AND NOT COALESCE(du.rol, '') IN ('admin','jefe','logistica','administracion','desarrollador')
  AND NOT (COALESCE(du.rol, '') = 'vendedor_sin_comision' AND NOT COALESCE(du.es_externo, FALSE) AND COALESCE(du.markup_pct, 0) <= 0)
  AND NOT (d.forma_pago_cliente::text ILIKE '%donaci%' OR d.forma_pago::text ILIKE '%donaci%')
UNION ALL
-- W2: anuladas con comisión viva (pendiente/cta_cobrar)
SELECT 'W2_anuladas_con_comision', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'numero', d.numero, 'estado', c.estado, 'total', c.totalcomision) ORDER BY d.numero), '[]'::jsonb)
FROM public.comisiones c
JOIN public.notas_despacho d ON d.id = c.despachoid
WHERE d.estado = 'anulada' AND c.estado IN ('pendiente','cta_cobrar')
UNION ALL
-- W3: sábado con ventas entregadas comisionables pero SIN designación (ventana 30d).
--   Incidente 12-sep: designación guardada para el sábado equivocado → el split
--   0.5%/1.5% nunca aplicó. Mismo criterio de elegibilidad que W1 (dueño
--   comisionable, COD pagado, no donación); filtra dow=6 (sábado hora VE).
SELECT 'W3_sabados_sin_designacion', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('fecha', f.fecha_ve, 'despachos', f.n) ORDER BY f.fecha_ve), '[]'::jsonb)
FROM (
  SELECT (d.creado_en AT TIME ZONE 'America/Caracas')::date AS fecha_ve, COUNT(*) AS n
  FROM public.notas_despacho d
  JOIN public.usuarios u ON u.id = d.vendedor_id
  LEFT JOIN public.clientes cl ON cl.id = d.cliente_id
  LEFT JOIN public.usuarios du ON du.id = cl.vendedor_id
  WHERE d.estado = 'entregada'
    AND d.creado_en > now() - interval '${VENTANA_DIAS} days'
    AND EXTRACT(dow FROM d.creado_en AT TIME ZONE 'America/Caracas')::int = 6
    AND u.rol <> 'vendedor_sin_comision'
    AND NOT EXISTS (SELECT 1 FROM public.comisiones c WHERE c.despachoid = d.id)
    AND NOT public.comision_238b_cod_pendiente(d.forma_pago_cliente, d.forma_pago)
    AND NOT COALESCE(du.rol, '') IN ('admin','jefe','logistica','administracion','desarrollador')
    AND NOT (COALESCE(du.rol, '') = 'vendedor_sin_comision' AND NOT COALESCE(du.es_externo, FALSE) AND COALESCE(du.markup_pct, 0) <= 0)
    AND NOT (d.forma_pago_cliente::text ILIKE '%donaci%' OR d.forma_pago::text ILIKE '%donaci%')
    AND NOT EXISTS (SELECT 1 FROM public.comision_designacion_diaria dd WHERE dd.fecha = (d.creado_en AT TIME ZONE 'America/Caracas')::date)
  GROUP BY 1
) f
UNION ALL
-- W4: reversiones de kardex sin auditoría (ventana 7d).
--   Release 15: cada reversión (origen_tipo='reversion_inventario') debe tener
--   su fila REVERSION_INVENTARIO en auditoria (best-effort del Worker). Si
--   falta, hay un cambio de stock sin rastro del actor.
SELECT 'W4_reversiones_sin_auditoria', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('lote', m.lote_id, 'numero', m.numero, 'producto', m.producto_nombre) ORDER BY m.numero), '[]'::jsonb)
FROM public.inventario_movimientos m
WHERE m.origen_tipo = 'reversion_inventario'
  AND m.creado_en > now() - interval '7 days'
  AND NOT EXISTS (
    SELECT 1 FROM public.auditoria a
    WHERE a.categoria = 'INVENTARIO'
      AND a.accion = 'REVERSION_INVENTARIO'
      AND a.entidad_id = m.lote_id
  )
UNION ALL
-- W5: salud de Auditoría 2.0 (OP-2026-110) — despachos recientes sin rastro en auditoría
SELECT 'W5_despachos_sin_auditoria', COUNT(*)::int,
  COALESCE(jsonb_agg(jsonb_build_object('despacho', d.numero, 'id', d.id, 'creado_en', d.creado_en) ORDER BY d.creado_en DESC), '[]'::jsonb)
FROM public.notas_despacho d
WHERE d.creado_en > now() - interval '7 days'
  AND NOT EXISTS (
    SELECT 1 FROM public.auditoria a
    WHERE a.entidad_id = d.id
  )
`

// Replay canónico (idéntico al validado en release 12) + deltas por cliente.
// COUNT(*) OVER() trae el total real aunque LIMIT recorte la lista mostrada.
const SQL = `
WITH replay AS (
  SELECT c.cliente_id,
    GREATEST(0, ROUND(COALESCE(SUM(CASE WHEN c.tipo='cargo' THEN c.monto_usd WHEN c.tipo='abono' THEN -c.monto_usd ELSE 0 END),0)::NUMERIC,4)) AS deuda_ok,
    GREATEST(0, ROUND(COALESCE(SUM(CASE WHEN c.tipo='credito' THEN c.monto_usd WHEN c.tipo='abono' AND lower(COALESCE(c.forma_pago_abono,''))='saldo a favor' THEN -c.monto_usd WHEN c.tipo='devolucion_credito' THEN -c.monto_usd WHEN c.tipo='consumo_credito' THEN -c.monto_usd ELSE 0 END),0)::NUMERIC,4)) AS favor_ok
  FROM public.cuentas_por_cobrar c GROUP BY c.cliente_id)
SELECT COUNT(*) OVER() AS total,
  cl.id AS cliente_id, cl.nombre,
  cl.saldo_pendiente::numeric(14,2) AS deuda_col,
  COALESCE(r.deuda_ok,0)::numeric(14,2) AS deuda_ok,
  (GREATEST(0, ROUND(cl.saldo_pendiente::numeric,4)) - COALESCE(r.deuda_ok,0))::numeric(14,2) AS deuda_delta,
  cl.saldo_a_favor::numeric(14,2) AS favor_col,
  COALESCE(r.favor_ok,0)::numeric(14,2) AS favor_ok,
  (GREATEST(0, ROUND(cl.saldo_a_favor::numeric,4)) - COALESCE(r.favor_ok,0))::numeric(14,2) AS favor_delta
FROM public.clientes cl LEFT JOIN replay r ON r.cliente_id = cl.id
WHERE GREATEST(0, ROUND(cl.saldo_pendiente::numeric,4)) <> COALESCE(r.deuda_ok,0)
   OR GREATEST(0, ROUND(cl.saldo_a_favor::numeric,4)) <> COALESCE(r.favor_ok,0)
ORDER BY GREATEST(ABS(GREATEST(0, ROUND(cl.saldo_pendiente::numeric,4)) - COALESCE(r.deuda_ok,0)),
                  ABS(GREATEST(0, ROUND(cl.saldo_a_favor::numeric,4)) - COALESCE(r.favor_ok,0))) DESC
LIMIT 50`

// OP-2026-119: clientes cuyos pagos superan sus deudas (vista v_cxc_pagado_de_mas).
const SQL_PAGADO_DE_MAS = `
SELECT v.cliente_id, cl.nombre, v.pagado_de_mas_usd::numeric(14,2) AS monto
FROM public.v_cxc_pagado_de_mas v JOIN public.clientes cl ON cl.id = v.cliente_id
ORDER BY v.pagado_de_mas_usd DESC`

// Casos viejos que esperan respuesta de administración/caja (OP-2026-119, grupos C y D).
// Se ignoran SOLO mientras sigan con el mismo monto: si cambian, vuelven a avisar.
const PAGADO_DE_MAS_PENDIENTES = {
  '67533d57-1c90-4296-bd76-27ef791ec765': { monto: 356.00, nota: 'Carlos Escalona — abono de $356 contado dos veces (espera a caja)' },
  '8d78c17c-d141-4586-b122-d67836314242': { monto: 1051.00, nota: 'Adalberto Rojas — abonos de mayo sin compra a crédito (espera a administración)' },
  '03fe9433-ed48-480f-9f62-bc0df3a00fb2': { monto: 600.00, nota: 'A_40, C.A — abono de mayo sin compra a crédito (espera a administración)' },
}

const fmt = (n) => Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// ─── Ejecución ───────────────────────────────────────────────────────────────
const started = Date.now()
const [rows, comRowsCrudos, pagadoDeMasRows, saludSupabase] = await Promise.all([
  q(SQL),
  q(SQL_COMISIONES),
  q(SQL_PAGADO_DE_MAS),
  consultarSaludSupabase(),
])
const pagadoDeMasPendientes = []
const pagadoDeMasNuevos = []
for (const r of pagadoDeMasRows) {
  const conocido = PAGADO_DE_MAS_PENDIENTES[r.cliente_id]
  if (conocido && Math.abs(Number(r.monto) - conocido.monto) < 0.005) pagadoDeMasPendientes.push(conocido.nota)
  else pagadoDeMasNuevos.push(r)
}

// ─── Casos viejos dados por vencidos (decisión del dueño, 2026-11-30, OP-2026-113) ──
// Comisiones antiguas documentadas en docs/operaciones/seguimiento-avisos-nocturnos-20261026.md
// que la empresa da por vencidas y NO se corrigen. Se ignoran SOLO mientras sigan con el mismo
// total: si alguna cambia, vuelve a avisar. Cada noche se informa cuántas se ignoraron.
const COMISIONES_IGNORADAS = {
  '989ac5e7-a093-4290-ae71-8be083924df4': { total: 16.67, nota: 'DES #4179, descuadre de centavos' },
  'caa27157-b694-4c83-97f4-c4ad2fd5dc85': { total: 0.53, nota: 'DES #4020, descuadre de centavos' },
  'e29648d0-55d9-4414-b484-fa985654625d': { total: 4.33, nota: 'DES #2121, liberado mayor que el total' },
  'b245cc04-7f52-4bf7-bbfa-0304f0c6dde5': { total: 170.64, nota: 'DES #1898 anulado con comisión viva' },
}
function esIgnorada(d) {
  const ig = d && COMISIONES_IGNORADAS[d.id]
  return !!ig && Math.abs(Number(d.total) - ig.total) < 0.005
}
const ignoradas = []
const comRows = comRowsCrudos.map((r) => {
  const detalle = Array.isArray(r.detalle) ? r.detalle : []
  const quitar = detalle.filter(esIgnorada)
  if (quitar.length === 0) return r
  for (const d of quitar) ignoradas.push(`${r.check_id}: ${COMISIONES_IGNORADAS[d.id].nota}`)
  return { ...r, n: Math.max(0, Number(r.n) - quitar.length), detalle: detalle.filter((d) => !esIgnorada(d)) }
})
const secs = ((Date.now() - started) / 1000).toFixed(1)

console.log(`Auditor de saldos y comisiones — principal (${ref})`)
console.log(`Replay completado en ${secs}s (solo lectura)`)

// ─── Sección 1: saldos ───────────────────────────────────────────────────────
const total = rows.length > 0 ? Number(rows[0].total) : 0
console.log(total === 0
  ? '✅ SALDOS: 0 clientes divergentes — columnas == ledger en toda la base.'
  : `❌ SALDOS: ${total} cliente(s) con columnas != ledger.`)

if (total > 0) {
  console.log('')
  console.log('Cliente | Deuda col/ledger (Δ) | Favor col/ledger (Δ)')
  for (const r of rows) {
    console.log(`  ${r.nombre}: ${fmt(r.deuda_col)}/${fmt(r.deuda_ok)} (Δ ${fmt(r.deuda_delta)}) · ${fmt(r.favor_col)}/${fmt(r.favor_ok)} (Δ ${fmt(r.favor_delta)})`)
  }
  if (total > rows.length) console.log(`  … y ${total - rows.length} más (mostrando top ${rows.length} por magnitud).`)
}

// ─── Sección 3: pagos de más (OP-2026-119) ──────────────────────────────────
console.log('')
console.log(pagadoDeMasNuevos.length === 0
  ? '✅ PAGOS DE MÁS: 0 clientes nuevos con pagos que superan sus deudas.'
  : `❌ PAGOS DE MÁS: ${pagadoDeMasNuevos.length} cliente(s) con pagos que superan sus deudas.`)
for (const r of pagadoDeMasNuevos) console.log(`   ${r.nombre}: $${fmt(r.monto)}`)
if (pagadoDeMasPendientes.length > 0) {
  console.log(`ℹ️ ${pagadoDeMasPendientes.length} caso(s) viejo(s) de pagos de más esperando respuesta (OP-2026-119):`)
  for (const t of pagadoDeMasPendientes) console.log(`   ${t}`)
}

// ─── Sección 2: comisiones ───────────────────────────────────────────────────
if (ignoradas.length > 0) {
  console.log('')
  console.log(`ℹ️ ${ignoradas.length} caso(s) viejo(s) de comisiones ignorados (la empresa los da por vencidos, decisión del 2026-11-30):`)
  for (const t of ignoradas) console.log(`   ${t}`)
}
// Hard fails: C1–C5 (corrupción de dinero). Warnings: W1–W3 (cobertura).
const HARD = new Set(['C1_identidad', 'C2_liberacion', 'C3_duplicados', 'C4_pagos_imposibles', 'C5_huerfanas'])
const hardFails = comRows.filter(r => HARD.has(r.check_id) && Number(r.n) > 0)
const warnings = comRows.filter(r => !HARD.has(r.check_id) && Number(r.n) > 0)

console.log('')
if (comRows.length === 0) {
  console.log('⚠️ COMISIONES: sin resultados (¿existe la tabla?)')
  hardFails.push({ check_id: 'sin_resultados', n: 1, detalle: [] })
} else if (hardFails.length === 0 && warnings.length === 0) {
  console.log(`✅ COMISIONES: invariantes íntegros y 0 huecos en entregados de los últimos ${VENTANA_DIAS} días.`)
} else {
  if (hardFails.length === 0) {
    console.log(`✅ COMISIONES: invariantes íntegros (identidad, liberación, duplicados, pagos, huérfanas).`)
  }
  for (const r of hardFails) {
    console.log(`❌ COMISIONES ${r.check_id}: ${r.n} fila(s) con invariantes de dinero rotas.`)
    for (const d of (r.detalle || []).slice(0, 10)) console.log(`   ${JSON.stringify(d)}`)
    if ((r.detalle || []).length > 10) console.log(`   … y ${r.detalle.length - 10} más.`)
  }
  for (const r of warnings) {
    const etiquetas = {
      W1_huecos_entregados: `entregados comisionables SIN fila de comisión (últimos ${VENTANA_DIAS} días, excluye sin_comision y COD pendiente)`,
      W2_anuladas_con_comision: 'despachos ANULADOS con comisión viva (pendiente/cta_cobrar)',
      W3_sabados_sin_designacion: 'sábados con ventas entregadas comisionables pero SIN designación (split no aplicó)',
      W4_reversiones_sin_auditoria: 'reversiones de kardex sin fila REVERSION_INVENTARIO en auditoría (últimos 7d)',
      W5_despachos_sin_auditoria: 'despachos creados en los últimos 7d sin rastro en auditoría',
    }
    const etiqueta = etiquetas[r.check_id] || r.check_id
    console.log(`⚠️ COMISIONES ${r.check_id}: ${r.n} caso(s) — ${etiqueta}.`)
    for (const d of (r.detalle || []).slice(0, 15)) console.log(`   ${JSON.stringify(d)}`)
    if ((r.detalle || []).length > 15) console.log(`   … y ${r.detalle.length - 15} más.`)
  }
  console.log('\nAcción deliberada: revisar el reporte y reparar con script con guardas (NO auto-reparar).')
}

// ─── Sección 4: salud de Supabase (OP-2026-135) ──────────────────────────────
console.log('')
if (!saludSupabase.ok) {
  console.log(`⚠️ SALUD SUPABASE (24h): no se pudo consultar el registro de eventos (${saludSupabase.error}).`)
} else if (saludSupabase.alertas.length === 0) {
  const s = saludSupabase.resumen
  console.log(`✅ SALUD SUPABASE (24h): normal — Tiempo Real=${s.rtRateLimit + s.rtPoolTimeout + s.rtOtros}, API=${s.postgrestErr}, BD=${s.postgresErr}, Auth=${s.authErr} errores.`)
} else {
  console.log(`❌ SALUD SUPABASE (24h): ${saludSupabase.alertas.length} alerta(s) detectada(s):`)
  for (const a of saludSupabase.alertas) console.log(`   • ${a.texto}`)
  console.log('   Detalle (top eventos):')
  for (const f of (saludSupabase.filas || []).slice(0, 8)) {
    console.log(`   - [${f.source}] (${f.cnt}x, ${f.first_ts} → ${f.last_ts}) ${String(f.event_message || '').slice(0, 140)}`)
  }
}

// ─── Resumen en GitHub Actions (pestaña Summary del run) ─────────────────────
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ['## Auditor de saldos y comisiones — principal', '',
    `- Proyecto: \`${ref}\``,
    `- Replay: ${secs}s · Solo lectura`,
    total === 0
      ? '- Saldos: ✅ **0 clientes divergentes**'
      : `- Saldos: ❌ **${total} cliente(s) divergente(s)**`,
    hardFails.length === 0
      ? '- Comisiones (invariantes): ✅ íntegras'
      : `- Comisiones (invariantes): ❌ ${hardFails.map(r => `${r.check_id}=${r.n}`).join(', ')}`,
    warnings.length === 0
      ? `- Comisiones (cobertura ${VENTANA_DIAS}d): ✅ sin huecos`
      : `- Comisiones (cobertura ${VENTANA_DIAS}d): ⚠️ ${warnings.map(r => `${r.check_id}=${r.n}`).join(', ')}`,
    ...(ignoradas.length ? [`- Casos viejos ignorados (decisión del dueño 2026-11-30): ${ignoradas.length}`] : []),
    pagadoDeMasNuevos.length === 0
      ? `- Pagos de más: ✅ 0 nuevos${pagadoDeMasPendientes.length ? ` (${pagadoDeMasPendientes.length} viejos esperando respuesta, OP-2026-119)` : ''}`
      : `- Pagos de más: ❌ **${pagadoDeMasNuevos.length} cliente(s)**: ${pagadoDeMasNuevos.map(r => `${r.nombre} $${fmt(r.monto)}`).join(', ')}`,
    !saludSupabase.ok
      ? `- Salud Supabase (24h): ⚠️ sin lectura (${saludSupabase.error})`
      : saludSupabase.alertas.length === 0
        ? `- Salud Supabase (24h): ✅ normal (Tiempo Real=${saludSupabase.resumen.rtRateLimit + saludSupabase.resumen.rtPoolTimeout + saludSupabase.resumen.rtOtros}, API=${saludSupabase.resumen.postgrestErr}, BD=${saludSupabase.resumen.postgresErr}, Auth=${saludSupabase.resumen.authErr})`
        : `- Salud Supabase (24h): ❌ **${saludSupabase.alertas.length} alerta(s)**: ${saludSupabase.alertas.map(a => a.texto).join(' · ')}`,
    '']
  if (total > 0) {
    lines.push('| Cliente | Deuda col | Deuda ledger | Δ | Favor col | Favor ledger | Δ |',
      '|---|---|---|---|---|---|---|')
    for (const r of rows) {
      lines.push(`| ${r.nombre} | ${fmt(r.deuda_col)} | ${fmt(r.deuda_ok)} | ${fmt(r.deuda_delta)} | ${fmt(r.favor_col)} | ${fmt(r.favor_ok)} | ${fmt(r.favor_delta)} |`)
    }
    if (total > rows.length) lines.push('', `_… y ${total - rows.length} más (top ${rows.length} por magnitud)._`)
  }
  for (const r of [...hardFails, ...warnings]) {
    lines.push('', `### ${r.check_id} (${r.n})`, '',
      '| detalle |', '|---|')
    for (const d of (r.detalle || []).slice(0, 20)) lines.push(`| \`${JSON.stringify(d)}\` |`)
  }
  if (hardFails.length > 0 || warnings.length > 0 || total > 0) {
    lines.push('', '**Acción:** reparación deliberada con script con guardas tras revisar el reporte.')
  }
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n')
}

// Exit: hard fails de comisiones, divergencias de saldo, pagos de más nuevos o
// alertas de salud de Supabase tumban el run (correo + webhook). Warnings solo se reportan.
const saludFallo = saludSupabase.ok && saludSupabase.alertas.length > 0
const exitCode = (total > 0 || hardFails.length > 0 || saludFallo || pagadoDeMasNuevos.length > 0) ? 1 : 0
if (exitCode === 1) {
  console.log('\n❌ Resultado: FALLO (saldos divergentes, invariantes de comisiones rotos, pagos de más nuevos o alerta de salud en Supabase).')
} else if (warnings.length > 0 || !saludSupabase.ok) {
  console.log('\n⚠️ Resultado: OK con advertencias (revisar reporte).')
} else {
  console.log('\n✅ Resultado: todo consistente.')
}
process.exit(exitCode)
