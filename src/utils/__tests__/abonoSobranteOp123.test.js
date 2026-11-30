// src/utils/__tests__/abonoSobranteOp123.test.js
// OP-2026-123: Arnés de pruebas matemáticas para partición al centavo de abonos
// con sobrante, pagos mixtos, vista previa de despachos y recibo de WhatsApp.
import { describe, expect, it } from 'vitest'
import {
  analizarPagoAbono,
  partirLineasPago,
  simularRepartoDespachos,
  construirTextoReciboWhatsApp,
  esMetodoMonetarioReal,
} from '../abonoSobrante.js'
import { validarDetallePago } from '../../../api/handlers/cxc.js'
import { construirReportePeriodoCxC } from '../cxcPeriodReport.js'

describe('OP-2026-123 · abonoSobrante (partición exacta, reparto y WhatsApp)', () => {
  it('detecta el caso exacto de $370 sobre $113.98 ($32.38 + $81.60) y parte al centavo', () => {
    const pendientes = [
      { id: 'c1', despacho_id: 'd1', numero: 4841, pendiente: 32.38 },
      { id: 'c2', despacho_id: 'd2', numero: 4844, pendiente: 81.60 },
    ]
    const analisis = analizarPagoAbono({
      lineas: [{ metodo: 'Efectivo $', monto: '370', referencia: 'BILLETES' }],
      saldoDeuda: 113.98,
      pendientes,
    })

    expect(analisis.tieneExcedente).toBe(true)
    expect(analisis.montoAbono).toBe(113.98)
    expect(analisis.excedente).toBe(256.02)
    expect(analisis.puedePasarASaldoFavor).toBe(true)
    expect(analisis.lineasAbono).toEqual([{ metodo: 'Efectivo $', monto: 113.98, referencia: 'BILLETES' }])
    expect(analisis.lineasExcedente).toEqual([{ metodo: 'Efectivo $', monto: 256.02, referencia: 'BILLETES' }])
    expect(analisis.despachosCubiertos).toEqual([
      expect.objectContaining({ etiqueta: '#4841', aplicado: 32.38, quedaSaldado: true }),
      expect.objectContaining({ etiqueta: '#4844', aplicado: 81.60, quedaSaldado: true }),
    ])
  })

  it('parte pagos combinados (2 o 3 formas de pago) sin descuadrar ni validarDetallePago ni cxcPeriodReport', () => {
    const lineas = [
      { metodo: 'Efectivo $', monto: '80.15', referencia: '' },
      { metodo: 'Zelle', monto: '100.00', referencia: 'Z-9988' },
      { metodo: 'Transf. / Pago Móvil', monto: '189.85', referencia: 'PM-1122' },
    ]
    const { lineasAbono, lineasExcedente, sumaAbono, sumaExcedente } = partirLineasPago(lineas, 113.98)

    expect(sumaAbono).toBe(113.98)
    expect(sumaExcedente).toBe(256.02)
    expect(lineasAbono).toEqual([
      { metodo: 'Efectivo $', monto: 80.15, referencia: '' },
      { metodo: 'Zelle', monto: 33.83, referencia: 'Z-9988' },
    ])
    expect(lineasExcedente).toEqual([
      { metodo: 'Zelle', monto: 66.17, referencia: 'Z-9988' },
      { metodo: 'Transf. / Pago Móvil', monto: 189.85, referencia: 'PM-1122' },
    ])

    // Guardarraíl G4: el servidor y el reporte de CxC validan ambos tramos sin caer en "sinClasificar"
    expect(validarDetallePago(JSON.stringify(lineasAbono), 113.98)).toEqual({ ok: true })
    expect(validarDetallePago(JSON.stringify(lineasExcedente), 256.02)).toEqual({ ok: true })

    const rep = construirReportePeriodoCxC({
      clientes: [{ id: 'cli-1', nombre: 'Ferretería Prueba', saldo_pendiente: 0 }],
      transacciones: [
        { id: 't1', cliente_id: 'cli-1', tipo: 'cargo', monto_usd: 113.98, creado_en: '2026-11-30T10:00:00-04:00' },
        { id: 't2', cliente_id: 'cli-1', tipo: 'abono', monto_usd: 113.98, forma_pago_abono: JSON.stringify(lineasAbono), creado_en: '2026-11-30T11:00:00-04:00' },
      ],
      rango: { from: '2026-11-30', to: '2026-11-30' },
    })
    expect(rep.kpis.totalCobrado).toBe(113.98)
    expect(rep.kpis.totalAbonosSinClasificar).toBe(0)
    expect(rep.kpis.totalPagadoDeMas).toBe(0)
  })

  it('bloquea generar saldo a favor o vuelto si hay un Cruce u otro método no monetario (G3)', () => {
    expect(esMetodoMonetarioReal('Efectivo $')).toBe(true)
    expect(esMetodoMonetarioReal('Zelle')).toBe(true)
    expect(esMetodoMonetarioReal('Cruce')).toBe(false)
    expect(esMetodoMonetarioReal('Saldo a favor')).toBe(false)
    expect(esMetodoMonetarioReal('Ajuste de cuenta')).toBe(false)

    const analisis = analizarPagoAbono({
      lineas: [{ metodo: 'Cruce', monto: '200', referencia: '' }],
      saldoDeuda: 113.98,
    })
    expect(analisis.tieneExcedente).toBe(true)
    expect(analisis.usaMetodoNoMonetario).toBe(true)
    expect(analisis.puedePasarASaldoFavor).toBe(false)
    expect(analisis.puedeDarVuelto).toBe(false)
  })

  it('prioriza el despacho elegido en la simulación de reparto y pasa el resto al más antiguo', () => {
    const pendientes = [
      { id: 'c1', despacho_id: 'd-viejo', numero: 4841, pendiente: 32.38 },
      { id: 'c2', despacho_id: 'd-elegido', numero: 4844, pendiente: 81.60 },
    ]
    const sim = simularRepartoDespachos(pendientes, 100, 'd-elegido')
    expect(sim[0]).toMatchObject({ etiqueta: '#4844', aplicado: 81.60, quedaSaldado: true })
    expect(sim[1]).toMatchObject({ etiqueta: '#4841', aplicado: 18.40, nuevoPendiente: 13.98, quedaSaldado: false })
  })

  it('genera el comprobante de WhatsApp claro con despachos saldados y nuevo saldo a favor', () => {
    const txt = construirTextoReciboWhatsApp({
      clienteNombre: 'Inversiones El Acero',
      totalRecibido: 370,
      montoAbono: 113.98,
      excedente: 256.02,
      destinoExcedente: 'saldo_a_favor',
      lineas: [{ metodo: 'Zelle', monto: 370, referencia: '991122' }],
      despachosCubiertos: [
        { etiqueta: '#4841', aplicado: 32.38, quedaSaldado: true, nuevoPendiente: 0 },
        { etiqueta: '#4844', aplicado: 81.60, quedaSaldado: true, nuevoPendiente: 0 },
      ],
      deudaRestante: 0,
      saldoFavorTotal: 256.02,
    })
    expect(txt).toContain('*Construacero — Comprobante de pago*')
    expect(txt).toContain('Inversiones El Acero')
    expect(txt).toContain('Ref. 991122')
    expect(txt).toContain('#4841')
    expect(txt).toContain('#4844')
    expect(txt).toContain('Sobrante pasado a Saldo a Favor')
    expect(txt).toContain('256,02')
  })
})
