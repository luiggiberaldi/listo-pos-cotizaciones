import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const despachosSrc = readFileSync(path.join(ROOT, 'api', 'handlers', 'despachos.js'), 'utf8')
const despachoCardSrc = readFileSync(path.join(ROOT, 'src', 'components', 'despachos', 'DespachoCard.jsx'), 'utf8')
const cotizacionCardSrc = readFileSync(path.join(ROOT, 'src', 'components', 'cotizaciones', 'CotizacionCard.jsx'), 'utf8')
const mig339Src = readFileSync(
  path.join(ROOT, 'supabase', 'migrations', '339_staging_op124_n55_n57_atomicos.sql'),
  'utf8',
)

describe('OP-2026-124 — N55, N56, N57, N58 y Reutilizar despacho (staging)', () => {
  it('N55: handleCrearDespacho valida items antes de crear, comprueba ok al copiar y compensa si falla', () => {
    expect(despachosSrc).toContain('La cotización no tiene productos; no se puede crear un despacho vacío.')
    expect(despachosSrc).toContain('if (!itemsInsRes.ok)')
    expect(despachosSrc).toContain('DESPACHO_SIN_PRODUCTOS')
    expect(mig339Src).toContain("RAISE EXCEPTION 'DESPACHO_SIN_PRODUCTOS:")
  })

  it('N56: handleCrearDespacho marca la cotización como aceptada DESPUÉS de copiar los ítems', () => {
    const idxItemsIns = despachosSrc.indexOf('const itemsInsRes = await fetch')
    const idxAceptada = despachosSrc.indexOf("body: JSON.stringify({ estado: 'aceptada' })")
    expect(idxItemsIns).toBeGreaterThan(0)
    expect(idxAceptada).toBeGreaterThan(idxItemsIns)
  })

  it('N57: revertir_despacho_inventario_atomica recibe motivo y forma_pago limpia, y omite pasos sueltos cuando finanzas_revertidas es true', () => {
    expect(despachosSrc).toContain('p_motivo: motivoReversa')
    expect(despachosSrc).toContain('p_forma_pago: fpLimpia')
    expect(despachosSrc).toContain('const esReversionAprobadoAtomica = reingresoDespachoAtomica?.finanzas_revertidas === true')
    expect(despachosSrc).toContain('if (!esReversionEntregaAtomica && !esReversionAprobadoAtomica')
    expect(despachosSrc).toContain("if (nuevoEstado !== 'entregada' && !aprobacionAtomica && !esReversionAprobadoAtomica)")
    expect(mig339Src).toContain('DELETE FROM public.cuentas_por_cobrar')
    expect(mig339Src).toContain("AND calculo_version = '238b'")
    expect(mig339Src).toContain('REVOKE ALL ON FUNCTION public.revertir_despacho_inventario_atomica')
    expect(mig339Src).toContain('GRANT EXECUTE ON FUNCTION public.revertir_despacho_inventario_atomica')
  })

  it('N58: DespachoCard y CotizacionCard usan esJefe (sin esSupervisor engañoso), alinean canReciclar y eliminan botón muerto', () => {
    expect(despachoCardSrc).not.toContain('esSupervisor')
    expect(cotizacionCardSrc).not.toContain('esSupervisor')
    expect(despachoCardSrc).toContain("esPrivilegiado || (['vendedor', 'vendedor_sin_comision', 'supervisor'].includes(rol) && esVendedorPropio)")
    expect(cotizacionCardSrc).not.toContain('Marcar entregada')
    expect(despachosSrc).not.toContain('Solo un supervisor o administración puede revertir un despacho entregado')
    expect(despachosSrc).toContain('Solo administración o jefe puede revertir un despacho entregado')
    expect(despachosSrc).not.toContain("usuarioRol: 'supervisor',\n      categoria: 'COTIZACION', accion: 'ACTUALIZAR_DESPACHO'")
  })

  it('Reutilizar despacho (handleReciclarDespacho): filtra y guarda cuenta_id, copia corte/vehiculo/origen y valida items', () => {
    const start = despachosSrc.indexOf('export async function handleReciclarDespacho')
    const slice = despachosSrc.slice(start, start + 5500)
    expect(slice).toContain('cuenta_id=eq.${operador.cuenta_id}')
    expect(slice).toContain('cuenta_id: operador.cuenta_id')
    expect(slice).toContain('vehiculo_id: cotOrig.vehiculo_id || null')
    expect(slice).toContain('corte_usd: cotOrig.corte_usd || 0')
    expect(slice).toContain('if (!copyRes.ok)')
    expect(slice).toContain("['vendedor', 'vendedor_sin_comision', 'supervisor'].includes(rolOp)")
  })
})
