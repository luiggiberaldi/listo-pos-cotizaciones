// scripts/cuadre-op113.mjs — Cuadre (invariantes) OP-2026-113. SOLO LECTURA.
// Saca una "foto" de cifras clave de clientes y comisiones para comparar antes/después de cada fase.
// Uso: node scripts/cuadre-op113.mjs            → imprime la foto de staging
//      node scripts/cuadre-op113.mjs --sql      → imprime solo la consulta (para correrla en producción, solo lectura)
//      node scripts/cuadre-op113.mjs --comparar foto-antes.json   → falla si algo que no debía cambiar cambió
import { readFileSync } from 'node:fs'
// La conexión a staging se carga solo si hace falta: con --sql no se necesita el archivo .env (Fase 9).

export const SQL_CUADRE = `
with c as (select * from public.clientes),
     k as (select k.*, d.cliente_id, cl.vendedor_id as dueno
             from public.comisiones k
             left join public.notas_despacho d on d.id = k.despachoid
             left join public.clientes cl on cl.id = d.cliente_id)
select
  (select count(*) from c)                                             as clientes_total,
  (select count(*) from c where not activo)                            as clientes_inactivos,
  (select count(*) from (select cuenta_id, upper(regexp_replace(coalesce(rif_cedula,''), '[^A-Za-z0-9]', '', 'g')) r
                           from c where coalesce(rif_cedula,'') <> ''
                          group by 1,2 having count(*) > 1) x)         as rif_repetidos_normalizados,
  (select count(*) from c where tipo_cliente = 'natural' and upper(rif_cedula) like 'J%') as natural_con_j,
  (select count(*) from c where tipo_cliente = 'juridico' and upper(left(rif_cedula,1)) in ('V','E')) as juridico_con_v_e,
  (select count(*) from k)                                             as comisiones_total,
  (select round(coalesce(sum(totalcomision),0),2) from k)              as comisiones_suma,
  (select count(*) from k where estado = 'generada')                   as comisiones_generada,
  (select count(*) from k where coalesce(montopagado,0) > 0 or pagadaen is not null) as comisiones_con_pago,
  (select count(*) from k where dueno is not null and vendedorid <> dueno) as comisiones_distintas_dueno,
  (select count(*) from public.reasignaciones_clientes)                as reasignaciones,
  (select md5(string_agg(vendedor_id::text || ':' || n::text, ',' order by vendedor_id))
     from (select vendedor_id, count(*) n from c group by 1) z)        as huella_clientes_por_vendedor,
  (select md5(string_agg(id::text || ':' || vendedorid::text || ':' || coalesce(totalcomision,0)::text, ',' order by id))
     from k)                                                           as huella_comisiones
`

// Cifras que una fase "solo de estructura" (1, 2, 4–7) NO debe cambiar.
export const INVARIANTES = [
  'clientes_total', 'clientes_inactivos', 'comisiones_total', 'comisiones_suma',
  'comisiones_distintas_dueno', 'huella_clientes_por_vendedor', 'huella_comisiones',
]

const args = process.argv.slice(2)
if (args.includes('--sql')) {
  console.log(SQL_CUADRE)
} else {
  const { sqlStaging } = await import('./op113-sql-staging.mjs')
  const [foto] = await sqlStaging(SQL_CUADRE)
  console.log(JSON.stringify(foto, null, 2))
  const i = args.indexOf('--comparar')
  if (i >= 0) {
    const antes = JSON.parse(readFileSync(args[i + 1], 'utf8'))
    const cambios = INVARIANTES.filter(k => String(antes[k]) !== String(foto[k]))
    if (cambios.length) {
      console.error('CUADRE FALLIDO. Cambió:', cambios.map(k => `${k}: ${antes[k]} → ${foto[k]}`).join(' | '))
      process.exit(1)
    }
    console.log('CUADRE OK: ninguna cifra protegida cambió.')
  }
}
