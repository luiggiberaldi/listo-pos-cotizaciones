// Vista simple de "Por cobrar" (OP-2026-114, Fase 0).
// Solo LEE el resultado de construirReportePeriodoCxC (cxcPeriodReport.js) y lo
// resume en lo que la pantalla nueva muestra. Aquí no se calcula dinero nuevo:
// si una cifra no cuadra con el reporte, la prueba de paridad lo detecta.

/** Días antes del vencimiento en que una nota pasa a "por vencer" (igual que las alertas). */
export const DIAS_POR_VENCER = 3

/** Días de cobros que se muestran en el modo "Todas las deudas". */
export const DIAS_COBRADO_MODO_TODAS = 30

const redondear = n => Math.round((Number(n) || 0) * 100) / 100

/**
 * Rango que usa el modo "Todas las deudas".
 * La deuda se calcula al corte de HOY (incluye todas las deudas vivas, sin
 * importar su fecha), y el rango de 30 días solo define qué se muestra como
 * "Cobrado". Así no se pasa rango vacío al PDF (que lo trataría como "solo hoy").
 * @param {string} hoyISO fecha civil de Caracas, 'AAAA-MM-DD'
 */
export function rangoTodasLasDeudas(hoyISO) {
  const [a, m, d] = hoyISO.split('-').map(Number)
  const inicio = new Date(Date.UTC(a, m - 1, d - (DIAS_COBRADO_MODO_TODAS - 1)))
  return { from: inicio.toISOString().slice(0, 10), to: hoyISO, modo: 'todas' }
}

/**
 * Estado (semáforo) de un cliente según su vencimiento más cercano.
 * Reemplaza la columna "Riesgo", que miraba la edad de la nota y podía
 * decir "Al día" a un cliente vencido.
 * @returns {'vencido'|'porVencer'|'alDia'|'sinFecha'}
 */
export function estadoCliente(diasRestantes) {
  if (diasRestantes === null || diasRestantes === undefined || Number.isNaN(Number(diasRestantes))) return 'sinFecha'
  const dias = Number(diasRestantes)
  if (dias < 0) return 'vencido'
  if (dias <= DIAS_POR_VENCER) return 'porVencer'
  return 'alDia'
}

const ORDEN_ESTADO = { vencido: 0, porVencer: 1, alDia: 2, sinFecha: 3 }

/** Vencidos primero (el más atrasado arriba), luego por vencer, al día y sin fecha; a igualdad, mayor deuda primero. */
export function ordenarPorUrgencia(clientes = []) {
  return [...clientes].sort((a, b) => {
    const ea = ORDEN_ESTADO[estadoCliente(a.diasRestantes)]
    const eb = ORDEN_ESTADO[estadoCliente(b.diasRestantes)]
    if (ea !== eb) return ea - eb
    if (ea <= 2 && a.diasRestantes !== b.diasRestantes) return Number(a.diasRestantes) - Number(b.diasRestantes)
    return (Number(b.saldo_pendiente) || 0) - (Number(a.saldo_pendiente) || 0)
  })
}

/**
 * Los números grandes de la pantalla "Por cobrar".
 * @param {object} cxcData resultado de useReportePeriodoCxC / construirReportePeriodoCxC
 */
export function resumenPorCobrar(cxcData) {
  const kpis = cxcData?.kpis || {}
  const clientes = cxcData?.clientesConDeuda || []
  const alertas = cxcData?.alertasVencimiento || []
  const vencidas = alertas.filter(a => Number(a.diasRestantes) < 0)
  const porVencer = alertas.filter(a => Number(a.diasRestantes) >= 0 && Number(a.diasRestantes) <= DIAS_POR_VENCER)
  const aging = cxcData?.aging || []
  return {
    teDeben: redondear(kpis.totalDeuda),
    clientesConDeuda: clientes.length,
    vencido: redondear(vencidas.reduce((s, a) => s + (Number(a.saldo_usd) || 0), 0)),
    clientesVencidos: new Set(vencidas.map(a => a.cliente_id)).size,
    notasVencidas: vencidas.length,
    porVencer: redondear(porVencer.reduce((s, a) => s + (Number(a.saldo_usd) || 0), 0)),
    notasPorVencer: porVencer.length,
    clientesPorVencer: new Set(porVencer.map(a => a.cliente_id)).size,
    cobrado: redondear(kpis.totalCobrado),
    saldoAFavor: redondear(kpis.totalSaldoFavorClientes),
    pagadoDeMas: redondear(kpis.totalPagadoDeMas),
    antiguedad: aging.map(b => ({ rango: b.rango, totalUsd: redondear(b.totalUsd), notas: b.count })),
  }
}
