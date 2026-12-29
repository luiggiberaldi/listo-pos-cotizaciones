// src/utils/__tests__/donacionReportesOp153.test.js
// OP-2026-153: verifica que las donaciones se excluyen del monto final en todos los
// reportes de ventas (y Caja Real) y se muestran en una línea informativa aparte.
import { describe, it, expect } from 'vitest'
import {
  esMetodoDonacion,
  desglosarDonacionDespacho,
  separarDonacionesFormaPago,
  montoDonadoPagos,
} from '../donacionReportes.js'
import { construirVentasDia } from '../ventasDia.js'
import { construirReporteMisVentas } from '../misVentas.js'

describe('OP-2026-153 — donacionReportes (regla única)', () => {
  it('reconoce Donación con o sin tilde y mayúsculas', () => {
    expect(esMetodoDonacion('Donación')).toBe(true)
    expect(esMetodoDonacion('donacion')).toBe(true)
    expect(esMetodoDonacion(' DONACIÓN ')).toBe(true)
    expect(esMetodoDonacion('Zelle')).toBe(false)
    expect(esMetodoDonacion('Cruce')).toBe(false)
  })

  it('desglosa venta normal, donación 100 % y pago mixto', () => {
    expect(desglosarDonacionDespacho(200, [{ metodo: 'Zelle', monto: 200 }])).toEqual({
      fraccion: 0, vendidoUsd: 200, donadoUsd: 0, esDonacionTotal: false, tieneDonacion: false,
    })

    expect(desglosarDonacionDespacho(200, [{ metodo: 'Donación', monto: 200 }])).toEqual({
      fraccion: 1, vendidoUsd: 0, donadoUsd: 200, esDonacionTotal: true, tieneDonacion: true,
    })

    expect(desglosarDonacionDespacho(200, 'Donación')).toEqual({
      fraccion: 1, vendidoUsd: 0, donadoUsd: 200, esDonacionTotal: true, tieneDonacion: true,
    })

    expect(desglosarDonacionDespacho(200, [
      { metodo: 'Donación', monto: 50 },
      { metodo: 'Efectivo $', monto: 150 },
    ])).toEqual({
      fraccion: 0.25, vendidoUsd: 150, donadoUsd: 50, esDonacionTotal: false, tieneDonacion: true,
    })
  })

  it('montoDonadoPagos usa la misma cifra que el grupo Donación de Formas de pago', () => {
    expect(montoDonadoPagos([{ metodo: 'Donación', monto: 40 }, { metodo: 'Zelle', monto: 60 }])).toBe(40)
    expect(montoDonadoPagos('[{"metodo":"donacion","monto":25.5}]')).toBe(25.5)
    expect(montoDonadoPagos('Donación', 90)).toBe(90)
    expect(montoDonadoPagos([{ metodo: 'Efectivo $', monto: 10 }])).toBe(0)
    expect(montoDonadoPagos(null)).toBe(0)
  })

  it('separa Donación de porFormaPago para que no infle Total Recaudado ni Caja Real', () => {
    const res = separarDonacionesFormaPago([
      { formaPago: 'Efectivo $', count: 2, totalUsd: 300, pagos: [{ numero: 1, monto: 300 }] },
      { formaPago: 'Donación', count: 1, totalUsd: 120, pagos: [{ numero: 2, monto: 120, cliente: 'Fundación' }] },
      { formaPago: 'Cta por cobrar', count: 1, totalUsd: 80, pagos: [{ numero: 3, monto: 80 }] },
    ])
    expect(res.formasVenta.map(f => f.formaPago)).toEqual(['Efectivo $', 'Cta por cobrar'])
    expect(res.totalRecaudadoUsd).toBe(380)
    expect(res.totalDonacionesUsd).toBe(120)
    expect(res.countDonaciones).toBe(1)
    expect(res.pagosDonacion).toHaveLength(1)
  })
})

describe('OP-2026-153 — Ventas del día excluye donaciones de TOTAL VENDIDO', () => {
  const DIA = '2026-12-28'
  const nota = (numero, pagos) => ({
    id: `d${numero}`, numero, cliente_id: 'c1', estado: 'entregada',
    creado_en: '2026-12-28T14:00:00Z', entregada_en: '2026-12-28T14:30:00Z',
    total_usd: pagos.reduce((s, p) => s + p.monto, 0),
    forma_pago: JSON.stringify(pagos),
  })

  it('excluye donación 100 % y donación mixta del total vendido y las deja en donacionesUsd', () => {
    const r = construirVentasDia({
      fecha: DIA,
      clientes: [{ id: 'c1', nombre: 'Cliente Prueba' }],
      despachos: [
        nota(1, [{ metodo: 'Efectivo $', monto: 100 }]),
        nota(2, [{ metodo: 'Donación', monto: 75 }]),
        nota(3, [{ metodo: 'Zelle', monto: 60 }, { metodo: 'Donación', monto: 40 }]),
        nota(4, [{ metodo: 'Cruce', monto: 30 }]),
      ],
    })
    expect(r.resumen.cobradoUsd).toBe(160)
    expect(r.resumen.otrosUsd).toBe(30)
    expect(r.resumen.donacionesUsd).toBe(115)
    expect(r.resumen.totalVendidoUsd).toBe(190)
    // la fila de la donación total muestra 0 vendido y conserva el registro en "Otros $"
    const filaDon = r.filas.find(f => f.numero === 2)
    expect(filaDon.vendidoUsd).toBe(0)
    expect(filaDon.donadoUsd).toBe(75)
    expect(filaDon.montos.otros).toBe(75)
  })

  it('"Otros (cruce…)" no queda negativo ni descuadrado si los pagos no suman exacto el total', () => {
    const r = construirVentasDia({
      fecha: DIA,
      despachos: [{ ...nota(9, [{ metodo: 'Donación', monto: 50 }, { metodo: 'Cruce', monto: 10 }]), total_usd: 55 }],
    })
    expect(r.resumen.otrosUsd).toBe(10)
    expect(r.resumen.totalVendidoUsd).toBe(9.17)
  })
})

describe('OP-2026-153 — Mis ventas excluye donaciones del total vendido', () => {
  it('excluye donación total y parcial del total vendido, por cliente y por artículo, reportándolas aparte', () => {
    const r = construirReporteMisVentas({
      despachos: [
        { id: 'd1', numero: 1, cliente_id: 'cl1', estado: 'entregada', creado_en: '2026-12-28T14:00:00Z', total_usd: 100, flete_usd: 0, descuento_total_usd: 0, forma_pago: JSON.stringify([{ metodo: 'Zelle', monto: 100 }]) },
        { id: 'd2', numero: 2, cliente_id: 'cl2', estado: 'entregada', creado_en: '2026-12-28T15:00:00Z', total_usd: 80, flete_usd: 0, descuento_total_usd: 0, forma_pago: JSON.stringify([{ metodo: 'Donación', monto: 80 }]) },
        { id: 'd3', numero: 3, cliente_id: 'cl1', estado: 'entregada', creado_en: '2026-12-28T16:00:00Z', total_usd: 100, flete_usd: 0, descuento_total_usd: 0, forma_pago: JSON.stringify([{ metodo: 'Efectivo $', monto: 50 }, { metodo: 'Donación', monto: 50 }]) },
      ],
      items: [
        { despacho_id: 'd1', codigo_snap: 'CAB', nombre_snap: 'Cabilla', unidad_snap: 'und', cantidad: 10, precio_unit_usd: 10, descuento_pct: 0, total_linea_usd: 100, orden: 1 },
        { despacho_id: 'd2', codigo_snap: 'CAB', nombre_snap: 'Cabilla', unidad_snap: 'und', cantidad: 8, precio_unit_usd: 10, descuento_pct: 0, total_linea_usd: 80, orden: 1 },
        { despacho_id: 'd3', codigo_snap: 'CAB', nombre_snap: 'Cabilla', unidad_snap: 'und', cantidad: 10, precio_unit_usd: 10, descuento_pct: 0, total_linea_usd: 100, orden: 1 },
      ],
      clientes: [
        { id: 'cl1', nombre: 'Cliente A', rif_cedula: 'J-1' },
        { id: 'cl2', nombre: 'Fundación B', rif_cedula: 'J-2' },
      ],
    })
    expect(r.resumen.totalUsd).toBe(150)
    expect(r.resumen.donacionesUsd).toBe(130)
    expect(r.porCliente.find(c => c.nombre === 'Cliente A')?.totalUsd).toBe(150)
    expect(r.porCliente.find(c => c.nombre === 'Fundación B')?.totalUsd).toBe(0)
    expect(r.porArticulo[0].totalUsd).toBe(150)
  })
})
