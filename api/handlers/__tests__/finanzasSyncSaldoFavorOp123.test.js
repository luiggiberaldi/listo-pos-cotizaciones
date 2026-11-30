// api/handlers/__tests__/finanzasSyncSaldoFavorOp123.test.js
// OP-2026-123: Arnés del Cierre Diario (finanzas-sync.js) para pagos combinados,
// saldo a favor monetario en ficha y guardarraíl G5 anti-doble-conteo.
import { describe, expect, it } from 'vitest'
import { procesarMovimientosCxcCierre, esCreditoLiquidoEnFicha } from '../finanzas-sync.js'

describe('OP-2026-123 · Cierre Diario (finanzas-sync) con pagos combinados y saldo a favor', () => {
  it('desglosa al centavo un pago dividido de $370 ($200 Efectivo $ + $170 Pago Móvil) entre abono y saldo a favor', () => {
    const tasaBcv = 50
    const movs = [
      {
        id: 'ab-1',
        tipo: 'abono',
        monto_usd: 113.98,
        despacho_id: null,
        forma_pago_abono: JSON.stringify([{ metodo: 'Efectivo $', monto: 113.98 }]),
      },
      {
        id: 'cr-1',
        tipo: 'credito',
        monto_usd: 256.02,
        despacho_id: null,
        forma_pago_abono: JSON.stringify([
          { metodo: 'Efectivo $', monto: 86.02 },
          { metodo: 'Transf. / Pago Móvil', monto: 170.00 },
        ]),
        descripcion: 'Sobrante a saldo a favor (de pago total $370.00)',
      },
    ]

    const res = procesarMovimientosCxcCierre(movs, tasaBcv)
    expect(res.cobrosCxcLiquidosUsd).toBe(113.98)
    expect(res.anticiposSaldoFavorUsd).toBe(256.02)
    expect(res.desglose.efectivo_usd).toBeCloseTo(200.00, 2)
    expect(res.desglose.pago_movil_ves).toBeCloseTo(170 * tasaBcv, 2)
  })

  it('G5 · NO cuenta dos veces créditos de devoluciones, excedentes de despacho ni consumos posteriores', () => {
    const movs = [
      // 1) Crédito nacido de devolución/intercambio -> NO entró dinero
      {
        id: 'cr-dev',
        tipo: 'credito',
        monto_usd: 45,
        despacho_id: '11111111-1111-4111-8111-111111111111',
        forma_pago_abono: null,
        descripcion: 'Saldo a favor por excedente en intercambio — Despacho #400',
      },
      // 2) Excedente en despacho -> el dinero ya entró en notas_despacho
      {
        id: 'cr-desp',
        tipo: 'credito',
        monto_usd: 20,
        despacho_id: '22222222-2222-4222-8222-222222222222',
        forma_pago_abono: 'Zelle',
        descripcion: 'Excedente de pago en Despacho #401',
      },
      // 3) Cruce de saldo a favor contra deuda (con referencia personalizada) -> NO entró efectivo hoy
      {
        id: 'ab-cruce-sf',
        tipo: 'abono',
        monto_usd: 80,
        despacho_id: null,
        forma_pago_abono: 'Saldo a favor',
        referencia: 'Autorizado por gerencia',
      },
      // 4) Consumo de saldo a favor en una compra posterior -> NO vuelve a sumar
      {
        id: 'cons-1',
        tipo: 'consumo_credito',
        monto_usd: 60,
        despacho_id: '33333333-3333-4333-8333-333333333333',
        forma_pago_abono: 'Saldo a favor',
      },
      // 5) Depósito real directo en ficha -> SÍ suma una única vez
      {
        id: 'cr-real',
        tipo: 'credito',
        monto_usd: 150,
        despacho_id: null,
        forma_pago_abono: 'Zelle',
        descripcion: 'Anticipo para pedido de cabillas',
      },
    ]

    expect(esCreditoLiquidoEnFicha(movs[0])).toBe(false)
    expect(esCreditoLiquidoEnFicha(movs[1])).toBe(false)
    expect(esCreditoLiquidoEnFicha(movs[4])).toBe(true)

    const res = procesarMovimientosCxcCierre(movs, 40)
    expect(res.cobrosCxcLiquidosUsd).toBe(0)
    expect(res.anticiposSaldoFavorUsd).toBe(150)
    expect(res.desglose.zelle_usd).toBe(150)
    expect(res.desglose.efectivo_usd).toBe(0)
  })
})
