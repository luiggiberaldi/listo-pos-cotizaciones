// OP-2026-114 · Fase 0 · Arneses H1 (funciones), H2 (invariantes del dinero) y H4 (paridad con la pantalla actual).
import { describe, expect, it } from 'vitest'
import { construirReportePeriodoCxC } from '../cxcPeriodReport'
import {
  DIAS_POR_VENCER,
  estadoCliente,
  ordenarPorUrgencia,
  rangoTodasLasDeudas,
  resumenPorCobrar,
} from '../cxcVistaSimple'

// ── Datos de ejemplo fijos: "hoy" es 28-nov-2026 ─────────────────────────────
const HOY = '2026-11-28'
const AHORA = new Date('2026-11-28T12:00:00-04:00')
const mov = (id, clienteId, tipo, monto, creadoEn, extra = {}) => ({ id, cliente_id: clienteId, tipo, monto_usd: monto, creado_en: `${creadoEn}T10:00:00-04:00`, ...extra })
const efectivo = { forma_pago_abono: 'Efectivo $' }

const CLIENTES = [
  { id: 'A', nombre: 'A vencido viejo', saldo_pendiente: 400 },
  { id: 'B', nombre: 'B por vencer', saldo_pendiente: 300 },
  { id: 'C', nombre: 'C al día', saldo_pendiente: 200 },
  { id: 'D', nombre: 'D sin fecha', saldo_pendiente: 50 },
  { id: 'E', nombre: 'E pagó todo', saldo_pendiente: 0 },
  { id: 'F', nombre: 'F nota joven pero vencida', saldo_pendiente: 120 },
]
const TRANSACCIONES = [
  mov('a1', 'A', 'cargo', 500, '2026-08-10', { fecha_vencimiento: '2026-08-25' }),
  mov('a2', 'A', 'abono', 100, '2026-11-10', efectivo),
  mov('b1', 'B', 'cargo', 300, '2026-11-20', { fecha_vencimiento: '2026-11-30' }),
  mov('c1', 'C', 'cargo', 200, '2026-11-15', { fecha_vencimiento: '2026-12-23' }),
  mov('d1', 'D', 'cargo', 50, '2026-10-01'),
  mov('e1', 'E', 'cargo', 80, '2026-11-01', { fecha_vencimiento: '2026-11-08' }),
  mov('e2', 'E', 'abono', 80, '2026-11-05', efectivo),
  mov('f1', 'F', 'cargo', 120, '2026-11-01', { fecha_vencimiento: '2026-11-16' }),
]
const reporte = rango => construirReportePeriodoCxC({ clientes: CLIENTES, transacciones: TRANSACCIONES, rango, ahora: AHORA })

// ── H1 · Funciones ───────────────────────────────────────────────────────────
describe('H1 · estadoCliente (un solo semáforo)', () => {
  it('clasifica por vencimiento, con límites exactos', () => {
    expect(estadoCliente(-1)).toBe('vencido')
    expect(estadoCliente(-40)).toBe('vencido')
    expect(estadoCliente(0)).toBe('porVencer')
    expect(estadoCliente(DIAS_POR_VENCER)).toBe('porVencer')
    expect(estadoCliente(DIAS_POR_VENCER + 1)).toBe('alDia')
    expect(estadoCliente(null)).toBe('sinFecha')
    expect(estadoCliente(undefined)).toBe('sinFecha')
  })

  it('un cliente con nota de 27 días pero vencida hace 12 días sale VENCIDO (antes salía "Al día")', () => {
    const f = reporte(rangoTodasLasDeudas(HOY)).clientesConDeuda.find(c => c.id === 'F')
    expect(f.diasSinPago).toBe(27) // edad de la nota: la columna vieja "Riesgo" decía "Al día" (≤ 30)
    expect(f.diasNotaMasVieja).toBe(27) // nombre nuevo del mismo dato (Fase 1)
    expect(f.diasRestantes).toBe(-12)
    expect(estadoCliente(f.diasRestantes)).toBe('vencido')
  })
})

describe('H1 · ordenarPorUrgencia', () => {
  it('vencidos (más atrasado primero) → por vencer → al día → sin fecha', () => {
    const orden = ordenarPorUrgencia(reporte(rangoTodasLasDeudas(HOY)).clientesConDeuda).map(c => c.id)
    expect(orden).toEqual(['A', 'F', 'B', 'C', 'D'])
  })

  it('a igual estado y días, mayor deuda primero; no modifica la lista original', () => {
    const lista = [
      { id: 'x', saldo_pendiente: 10, diasRestantes: null },
      { id: 'y', saldo_pendiente: 90, diasRestantes: null },
    ]
    expect(ordenarPorUrgencia(lista).map(c => c.id)).toEqual(['y', 'x'])
    expect(lista.map(c => c.id)).toEqual(['x', 'y'])
  })
})

describe('H1 · rangoTodasLasDeudas', () => {
  it('termina hoy y cubre 30 días de cobros, incluso cruzando meses y años', () => {
    expect(rangoTodasLasDeudas('2026-11-28')).toEqual({ from: '2026-10-30', to: '2026-11-28', modo: 'todas' })
    expect(rangoTodasLasDeudas('2027-01-10')).toEqual({ from: '2026-12-12', to: '2027-01-10', modo: 'todas' })
  })
})

// ── H2 · Invariantes del dinero ──────────────────────────────────────────────
describe('H2 · invariantes del dinero', () => {
  const datos = reporte(rangoTodasLasDeudas(HOY))
  const r = resumenPorCobrar(datos)
  const suma = xs => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100

  it('"Te deben" = suma de lo que debe cada cliente de la lista', () => {
    expect(r.teDeben).toBe(1070)
    expect(Math.abs(r.teDeben - suma(datos.clientesConDeuda.map(c => c.saldo_pendiente)))).toBeLessThanOrEqual(0.01)
    expect(r.clientesConDeuda).toBe(5)
  })

  it('"Vencido" ≤ "Te deben" y coincide con los clientes en rojo del semáforo', () => {
    expect(r.vencido).toBe(520)
    expect(r.vencido).toBeLessThanOrEqual(r.teDeben)
    const enRojo = datos.clientesConDeuda.filter(c => estadoCliente(c.diasRestantes) === 'vencido')
    expect(r.clientesVencidos).toBe(enRojo.length)
    expect(r.vencido).toBe(suma(enRojo.map(c => c.saldo_pendiente)))
  })

  it('cuenta aparte las notas vencidas y las que vencen en ≤ 3 días (el aviso ya no las mezcla)', () => {
    expect(r.notasVencidas).toBe(2) // A y F
    expect(r.clientesVencidos).toBe(2)
    expect(r.notasPorVencer).toBe(1) // B vence en 2 días
    expect(r.clientesPorVencer).toBe(1)
    expect(r.porVencer).toBe(300)
    expect(r.vencido + r.porVencer).toBe(820)
  })

  it('la antigüedad suma lo mismo que "Te deben"', () => {
    expect(suma(r.antiguedad.map(b => b.totalUsd))).toBe(r.teDeben)
  })

  it('"Cobrado" = cobros en dinero del reporte (últimos 30 días en modo Todas)', () => {
    expect(r.cobrado).toBe(datos.kpis.totalCobrado)
    expect(r.cobrado).toBe(180) // A $100 (10-nov) + E $80 (05-nov)
  })

  it('modo Todas (30 días) y sin rango dan la MISMA deuda y antigüedad: el rango no recorta deudas', () => {
    const sinRango = resumenPorCobrar(reporte(null))
    expect(sinRango.teDeben).toBe(r.teDeben)
    expect(sinRango.vencido).toBe(r.vencido)
    expect(sinRango.antiguedad).toEqual(r.antiguedad)
  })

  it('un mes viejo tampoco cambia la deuda de hoy si se pide hasta hoy', () => {
    const desdeAgosto = resumenPorCobrar(reporte({ from: '2026-08-01', to: HOY }))
    expect(desdeAgosto.teDeben).toBe(r.teDeben)
  })

  it('sin datos no falla y todo vale cero', () => {
    expect(resumenPorCobrar(undefined)).toMatchObject({ teDeben: 0, vencido: 0, cobrado: 0, clientesConDeuda: 0, clientesVencidos: 0 })
  })
})

// ── H4 · Paridad con lo que muestra hoy la pantalla (ReportesView, TabCredito) ─
describe('H4 · paridad con la pantalla actual', () => {
  const datos = reporte(rangoTodasLasDeudas(HOY))
  const r = resumenPorCobrar(datos)
  // Mismas expresiones que usa hoy TabCredito:
  const pantallaVieja = {
    cxcAlCierre: Number(datos.kpis.totalDeuda || 0),
    cobrosEnDinero: datos.kpis.totalCobrado || 0,
    montoAlertas: datos.alertasVencimiento.reduce((s, a) => s + Number(a.saldo_usd || 0), 0),
    totalAntiguedad: datos.aging.reduce((s, a) => s + a.totalUsd, 0),
  }

  it('"Te deben" = "CxC al cierre" y = total de "Antigüedad de deuda"', () => {
    expect(r.teDeben).toBe(pantallaVieja.cxcAlCierre)
    expect(r.teDeben).toBeCloseTo(pantallaVieja.totalAntiguedad, 2)
  })

  it('"Cobrado" = "Cobros en dinero"', () => {
    expect(r.cobrado).toBe(pantallaVieja.cobrosEnDinero)
  })

  it('el aviso naranja viejo (vencidas + por vencer) = "Vencido" + las notas por vencer', () => {
    const porVencer = datos.alertasVencimiento.filter(a => a.diasRestantes >= 0).reduce((s, a) => s + a.saldo_usd, 0)
    expect(r.vencido + porVencer).toBeCloseTo(pantallaVieja.montoAlertas, 2)
    expect(porVencer).toBe(300) // B vence en 2 días
  })
})
