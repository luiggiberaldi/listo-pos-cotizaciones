// scripts/vivo-op113-fase7-staging.mjs — Prueba EN VIVO de OP-2026-113 Fase 7 (listados de revisión) contra el servidor de STAGING.
// Comprueba quién puede ver los listados, que las cifras coinciden con la base y que un cliente cruzado nuevo aparece.
// Uso (desde construacero-staging): node scripts/vivo-op113-fase7-staging.mjs
import { abrirSesionStaging } from './staging-sesion-claude.mjs'
import { sqlStaging } from './op113-sql-staging.mjs'

const s = await abrirSesionStaging()
const vend = await s.sesionOperador('Vendedor E2E Designado', 'vendedor', '4821')
const jefe = await s.sesionOperador('Jefe E2E Staging', 'jefe', '482160')

const tok = 'Zr' + Math.random().toString(36).slice(2, 8)
const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const creados = []
try {
  const v = await s.api('/api/clientes/revision', 'GET', null, vend.token)
  anotar('P1', v.status === 403, `un vendedor no puede ver los listados → HTTP ${v.status}`)

  const t0 = Date.now()
  const j = await s.api('/api/clientes/revision', 'GET', null, jefe.token)
  const ms = Date.now() - t0
  const r = j.d?.resumen
  anotar('P2', j.status === 200 && !!r, `el jefe ve los listados → HTTP ${j.status} en ${ms} ms: ${JSON.stringify(r)}`)

  const [b] = await sqlStaging(`select
      (select count(*)::int from v_comisiones_distintas_dueno where cuenta_id = '${s.cuentaId}') comisiones,
      (select count(*)::int from v_clientes_posibles_duplicados where cuenta_id = '${s.cuentaId}') duplicados,
      (select count(*)::int from v_clientes_datos_a_corregir where cuenta_id = '${s.cuentaId}' and problema = 'tipo_cruzado') tipo_cruzado,
      (select count(*)::int from v_clientes_datos_a_corregir where cuenta_id = '${s.cuentaId}' and problema = 'telefono_trabajador') telefono_trabajador`)
  anotar('P3', r && r.comisiones === b.comisiones && r.duplicados === b.duplicados && r.tipo_cruzado === b.tipo_cruzado && r.telefono_trabajador === b.telefono_trabajador,
    `las cifras coinciden con la base: ${JSON.stringify(b)}`)

  const [c] = await sqlStaging(`insert into clientes (nombre, rif_cedula, vendedor_id, cuenta_id, activo, tipo_cliente)
    values ('OP113 Vivo F7 Cruzado ${tok}', 'J-${String(10000000 + Math.floor(Math.random() * 8999999))}-1', '${vend.id}', '${s.cuentaId}', true, 'natural') returning id`, true)
  creados.push(c.id)
  const j2 = await s.api('/api/clientes/revision', 'GET', null, jefe.token)
  const fila = j2.d?.corregir?.find(f => f.cliente_id === c.id)
  anotar('P4', fila?.problema === 'tipo_cruzado' && j2.d.resumen.tipo_cruzado === r.tipo_cruzado + 1,
    `un cliente "persona" con RIF J recién creado aparece en "Datos a corregir": ${fila ? `"${fila.detalle}"` : 'no aparece'}`)

  // Separación de empresas: la empresa de prueba no ve los listados de las demás empresas de staging.
  const [o] = await sqlStaging(`select count(*)::int n from v_clientes_posibles_duplicados where cuenta_id <> '${s.cuentaId}'`)
  const ajenos = new Set((await sqlStaging(`select cliente_a_id::text id from v_clientes_posibles_duplicados where cuenta_id <> '${s.cuentaId}'`)).map(x => x.id))
  const fuga = (j.d?.duplicados || []).some(f => ajenos.has(f.cliente_a_id))
  anotar('P5', o.n > 0 && !fuga, `solo ve su empresa: ${r.duplicados} parejas propias; las ${o.n} de otras empresas no aparecen`)
  anotar('P6', ms < 5000, `respuesta en menos de 5 segundos (${ms} ms, con la red)`)
} finally {
  if (creados.length) await sqlStaging(`delete from clientes where id in (${creados.map(x => `'${x}'`).join(',')})`, true)
  const [{ n }] = await sqlStaging(`select count(*)::int n from clientes where nombre like 'OP113%'`)
  console.log(`Limpieza: ${n} clientes de prueba restantes`)
  if (n) process.exitCode = 1
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exitCode = 1
