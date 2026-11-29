// OP-2026-114 · Fase 0 · Arnés H6 · PDF de CxC en modo "Todas las deudas".
// Antes: sin rango, el PDF se titulaba "Cobranza del Día" y solo listaba pagos de hoy.
import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('../pdf/pdfLogo', () => ({ cargarLogo: vi.fn(async () => null) }))
vi.mock('jspdf', async (importOriginal) => {
  const mod = await importOriginal()
  class JsPdfEspia extends mod.jsPDF {
    constructor(...a) {
      super(...a)
      const originalText = this.text
      this.text = (t, ...r) => {
        ;(globalThis.__h6Textos ||= []).push(Array.isArray(t) ? t.join(' ') : String(t))
        return originalText.call(this, t, ...r)
      }
      this.save = name => { globalThis.__h6Nombre = name; return this }
    }
  }
  return { ...mod, jsPDF: JsPdfEspia }
})

import { generarReporteCxCPDF } from '../pdf/cxcPDF'
import { construirReportePeriodoCxC } from '../../utils/cxcPeriodReport'
import { rangoTodasLasDeudas } from '../../utils/cxcVistaSimple'

const AHORA = new Date('2026-11-28T12:00:00-04:00')
const datos = rango => construirReportePeriodoCxC({
  clientes: [
    { id: 'A', nombre: 'CLIENTE VIEJO', saldo_pendiente: 400 },
    { id: 'E', nombre: 'CLIENTE PAGADO', saldo_pendiente: 0 },
  ],
  transacciones: [
    { id: 'a1', cliente_id: 'A', tipo: 'cargo', monto_usd: 500, creado_en: '2026-08-10T10:00:00-04:00', fecha_vencimiento: '2026-08-25' },
    { id: 'a2', cliente_id: 'A', tipo: 'abono', monto_usd: 100, creado_en: '2026-11-10T10:00:00-04:00', forma_pago_abono: 'Efectivo $' },
    { id: 'e1', cliente_id: 'E', tipo: 'cargo', monto_usd: 80, creado_en: '2026-11-01T10:00:00-04:00' },
    { id: 'e2', cliente_id: 'E', tipo: 'abono', monto_usd: 80, creado_en: '2026-11-05T10:00:00-04:00', forma_pago_abono: 'Zelle' },
  ],
  rango,
  ahora: AHORA,
})
const textos = () => globalThis.__h6Textos.join(' | ')

describe('H6 · PDF CxC en modo "Todas las deudas"', () => {
  beforeEach(() => {
    globalThis.__h6Textos = []
    globalThis.__h6Nombre = ''
  })

  it('titula "Todas las deudas", lista los cobros de los 30 días (no solo hoy) y nombra el archivo', async () => {
    const rango = rangoTodasLasDeudas('2026-11-28')
    await generarReporteCxCPDF({ data: datos(rango), config: { nombre_negocio: 'CONSTRUACERO' }, tipo: 'detallado', rango })
    const t = textos()
    expect(t).toContain('Todas las deudas al')
    expect(t).toContain('COBRADO EN LOS ÚLTIMOS 30 DÍAS')
    expect(t.toUpperCase()).not.toContain('COBRANZA DEL DÍA')
    expect(t).toContain('TOTAL COBRANZA (2 abonos)')
    expect(t).toContain('CLIENTE VIEJO')
    expect(globalThis.__h6Nombre).toBe('Reporte_CxC_DETALLADO_TODAS_AL_2026-11-28.pdf')
  })

  it('sin modo "todas", un rango normal sale igual que antes', async () => {
    const rango = { from: '2026-10-30', to: '2026-11-28' }
    await generarReporteCxCPDF({ data: datos(rango), config: {}, tipo: 'resumen', rango })
    const t = textos()
    expect(t).toContain('COBRANZA DEL PERÍODO')
    expect(t.toUpperCase()).not.toContain('TODAS LAS DEUDAS')
    expect(globalThis.__h6Nombre).toBe('Reporte_CxC_RESUMEN_2026-10-30_2026-11-28.pdf')
  })
})
