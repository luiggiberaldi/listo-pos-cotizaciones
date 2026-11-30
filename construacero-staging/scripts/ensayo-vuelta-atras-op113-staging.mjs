// scripts/ensayo-vuelta-atras-op113-staging.mjs — OP-2026-113 Fase 8: ensayo de vuelta atrás completa en STAGING.
// 1) Respaldo (archivos JSON en construacero-backups, nunca en GitHub) y foto del cuadre.
// 2) Deshace 337 → 336 → 335 → 334 → 333 y comprueba que no queda nada de OP-2026-113.
// 3) Vuelve a aplicar 333 → 337, devuelve los datos que la vuelta atrás borra (creado por, dueño original,
//    marca de posible duplicado, lista de relleno) y compara contra la foto: nada debe haber cambiado.
// Uso (desde construacero-staging): node scripts/ensayo-vuelta-atras-op113-staging.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { sqlStaging } from './op113-sql-staging.mjs'
import { SQL_CUADRE } from './cuadre-op113.mjs'

const DIR_RESPALDO = process.env.OP113_BACKUP_DIR || '/c/Users/luigg/Desktop/construacero/construacero-backups'
const MIG = 'supabase/migrations'
const N = ['333_staging_clientes_creado_por', '334_staging_reasignar_cliente_atomico', '335_staging_clientes_rif_normalizado',
  '336_staging_clientes_parecidos', '337_staging_clientes_informes_revision']
const leer = (f) => readFileSync(`${MIG}/${f}.sql`, 'utf8')
const sello = new Date().toISOString().replace(/[:.]/g, '-')
const t = (ms) => `${(ms / 1000).toFixed(1)} s`

// ── 1. Respaldo y foto ──────────────────────────────────────────────────────
mkdirSync(DIR_RESPALDO, { recursive: true })
for (const tabla of ['clientes', 'comisiones', 'comision_liberaciones', 'reasignaciones_clientes', 'clientes_valores_relleno']) {
  const filas = await sqlStaging(`select coalesce(json_agg(t), '[]'::json) j from public.${tabla} t`)
  const datos = filas[0].j
  writeFileSync(`${DIR_RESPALDO}/op113-staging-${tabla}-antes-ensayo-f8-${sello}.json`, JSON.stringify(datos))
  console.log(`Respaldo ${tabla}: ${datos.length} filas`)
}
const propios = await sqlStaging(`select id, creado_por, creado_por_nombre, dueno_original_id, dueno_original_fuente, posible_duplicado_de from public.clientes`)
const relleno = await sqlStaging(`select cuenta_id, tipo, valor, nota from public.clientes_valores_relleno`)
const [fotoAntes] = await sqlStaging(SQL_CUADRE)
console.log(`Guardados: ${propios.length} clientes con sus datos de propiedad, ${relleno.length} valores de relleno`)

// ── 2. Vuelta atrás completa ────────────────────────────────────────────────
const objetos = `select
  (select count(*)::int from information_schema.columns where table_schema='public' and table_name='clientes'
     and column_name in ('creado_por','creado_por_nombre','dueno_original_id','dueno_original_fuente','rif_normalizado','posible_duplicado_de')) columnas,
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
     and (p.proname like 'op113\\_%' or p.proname in ('buscar_clientes_parecidos','reasignar_cliente_atomico','reasignar_clientes_bulk_atomico','preview_reasignacion_cliente','trg_clientes_rif_normalizado'))) funciones,
  (select count(*)::int from pg_views where schemaname='public' and viewname in ('v_comisiones_distintas_dueno','v_clientes_posibles_duplicados','v_clientes_datos_a_corregir')) vistas,
  (select count(*)::int from pg_tables where schemaname='public' and tablename='clientes_valores_relleno') tablas,
  (select count(*)::int from pg_indexes where schemaname='public' and indexname='clientes_cuenta_rif_normalizado_uniq') indices,
  (select count(*)::int from public.auditoria_catalogo where accion='CREAR_CLIENTE') catalogo`
const [antes] = await sqlStaging(objetos)
console.log('Objetos de OP-2026-113 antes:', JSON.stringify(antes))
const t0 = Date.now()
await sqlStaging([...N].reverse().map(n => leer(`${n}_rollback`)).join('\n'), true)
const tAtras = Date.now() - t0
const [despues] = await sqlStaging(objetos)
// El catálogo conserva CREAR_CLIENTE a propósito si la bitácora ya tiene altas con esa acción (no se borran anotaciones).
const limpio = Object.entries(despues).every(([k, v]) => k === 'catalogo' || v === 0)
console.log(`${limpio ? 'OK   ' : 'FALLA'} vuelta atrás 337→333 en ${t(tAtras)}: ${JSON.stringify(despues)}`)
const [fotoSin] = await sqlStaging(SQL_CUADRE)

// ── 3. Reaplicar y devolver los datos ───────────────────────────────────────
const lote = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n))
const lit = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const t1 = Date.now()
await sqlStaging(N.map(leer).join('\n'), true)
const tAplicar = Date.now() - t1
// Devolver los datos (modo restauración: la base acepta escribir "creado por"; sin cámara ni cambio de fecha)
await sqlStaging(`delete from public.clientes_valores_relleno;
  insert into public.clientes_valores_relleno (cuenta_id, tipo, valor, nota) values
  ${relleno.map(r => `(${lit(r.cuenta_id)}, ${lit(r.tipo)}, ${lit(r.valor)}, ${lit(r.nota)})`).join(',\n  ')};`, true)
for (const grupo of lote(propios, 400)) {
  await sqlStaging(`begin;
    select set_config('app.skip_audit_triggers', '1', true);
    alter table public.clientes disable trigger trg_clientes_updated;
    update public.clientes c set creado_por = v.creado_por::uuid, creado_por_nombre = v.creado_por_nombre,
           dueno_original_id = v.dueno_original_id::uuid, dueno_original_fuente = v.dueno_original_fuente,
           posible_duplicado_de = v.posible_duplicado_de::uuid
      from (values ${grupo.map(p => `(${lit(p.id)}::uuid, ${lit(p.creado_por)}, ${lit(p.creado_por_nombre)}, ${lit(p.dueno_original_id)}, ${lit(p.dueno_original_fuente)}, ${lit(p.posible_duplicado_de)})`).join(',')})
           as v(id, creado_por, creado_por_nombre, dueno_original_id, dueno_original_fuente, posible_duplicado_de)
     where c.id = v.id;
    alter table public.clientes enable trigger trg_clientes_updated;
    commit;`, true)
}
const [otraVez] = await sqlStaging(objetos)
const igualesObjetos = JSON.stringify(otraVez) === JSON.stringify(antes)
console.log(`${igualesObjetos ? 'OK   ' : 'FALLA'} reaplicadas 333→337 en ${t(tAplicar)}: ${JSON.stringify(otraVez)}`)

// ── 4. Comparaciones ────────────────────────────────────────────────────────
const propios2 = await sqlStaging(`select id, creado_por, creado_por_nombre, dueno_original_id, dueno_original_fuente, posible_duplicado_de from public.clientes`)
const mapa = new Map(propios2.map(p => [p.id, JSON.stringify(p)]))
const distintos = propios.filter(p => mapa.get(p.id) !== JSON.stringify(p))
console.log(`${distintos.length === 0 ? 'OK   ' : 'FALLA'} datos de propiedad devueltos: ${propios.length - distintos.length}/${propios.length} clientes idénticos`)
const relleno2 = await sqlStaging(`select count(*)::int n from public.clientes_valores_relleno`)
console.log(`${relleno2[0].n === relleno.length ? 'OK   ' : 'FALLA'} lista de relleno: ${relleno2[0].n}/${relleno.length}`)
const [fotoDespues] = await sqlStaging(SQL_CUADRE)
const cambios = Object.keys(fotoAntes).filter(k => JSON.stringify(fotoAntes[k]) !== JSON.stringify(fotoDespues[k]))
console.log(`${cambios.length === 0 ? 'OK   ' : 'FALLA'} cuadre antes = después${cambios.length ? `; cambió: ${cambios.map(k => `${k} ${fotoAntes[k]}→${fotoDespues[k]}`).join(', ')}` : ''}`)
const cambiosSin = Object.keys(fotoAntes).filter(k => k in fotoSin && JSON.stringify(fotoAntes[k]) !== JSON.stringify(fotoSin[k]))
console.log(`Cifras de dinero y clientes con la vuelta atrás puesta (deben ser iguales salvo columnas quitadas): ${cambiosSin.length ? cambiosSin.join(', ') : 'iguales'}`)
console.log(`Ventana sin las piezas de OP-2026-113 (con el servidor nuevo, crear clientes fallaba): ~${t(t1 + tAplicar - t0)}`)
if (!limpio || !igualesObjetos || distintos.length || relleno2[0].n !== relleno.length || cambios.length) process.exitCode = 1
