// src/utils/donacionReportes.js
// OP-2026-153: regla única para excluir donaciones del monto final de los reportes
// de ventas (y de Caja Real) y reportarlas en una línea informativa aparte.
// Reutiliza fraccionDonada() de donacionDevolucion.js para manejar tanto
// donaciones totales (100%) como pagos mixtos (ej. 50% Donación + 50% Zelle).
import { fraccionDonada } from './donacionDevolucion.js'

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100

/** Reconoce el método de pago "Donación" con o sin tilde / mayúsculas. */
export function esMetodoDonacion(metodo) {
  const m = String(metodo || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase()
  return m === 'donacion'
}

/**
 * Separa un monto base (venta neta, total despacho o flete) entre la parte
 * efectivamente vendida y la parte donada según la forma de pago.
 * @returns {{ fraccion: number, vendidoUsd: number, donadoUsd: number, esDonacionTotal: boolean, tieneDonacion: boolean }}
 */
export function desglosarDonacionDespacho(montoBase, formaPago) {
  const base = Number(montoBase) || 0
  const fraccion = fraccionDonada(formaPago)
  if (fraccion <= 0 || base <= 0) {
    return {
      fraccion: fraccion > 0 ? fraccion : 0,
      vendidoUsd: r2(base),
      donadoUsd: 0,
      esDonacionTotal: fraccion >= 1,
      tieneDonacion: fraccion > 0,
    }
  }
  if (fraccion >= 1) {
    return {
      fraccion: 1,
      vendidoUsd: 0,
      donadoUsd: r2(base),
      esDonacionTotal: true,
      tieneDonacion: true,
    }
  }
  const donadoUsd = r2(base * fraccion)
  const vendidoUsd = r2(Math.max(base - donadoUsd, 0))
  return {
    fraccion,
    vendidoUsd,
    donadoUsd,
    esDonacionTotal: false,
    tieneDonacion: true,
  }
}

/**
 * Suma de lo pagado con método "Donación" en la forma de pago del despacho.
 * Es el MISMO número que aparece en el grupo "Donación" de Formas de pago, así la
 * línea informativa muestra siempre la misma cifra en tarjetas, formas de pago y PDF.
 * Si la forma de pago es el texto simple "Donación" (sin montos), usa `montoSiTexto`.
 */
export function montoDonadoPagos(formaPago, montoSiTexto = 0) {
  let lista = formaPago
  if (typeof lista === 'string') {
    const t = lista.trim()
    if (esMetodoDonacion(t)) return r2(montoSiTexto)
    try { lista = JSON.parse(t) } catch { return 0 }
  }
  if (!Array.isArray(lista)) return 0
  return r2(lista.reduce((s, f) => s + (esMetodoDonacion(f?.metodo) ? (Number(f?.monto) || 0) : 0), 0))
}

/**
 * Separa la lista porFormaPago en:
 * - formasVenta: todas las formas de pago reales (sin Donación), con su total recaudado
 * - donaciones: el grupo de Donación (si existe), con su total informativo y conteo
 */
export function separarDonacionesFormaPago(porFormaPago = []) {
  const formasVenta = []
  let totalDonacionesUsd = 0
  let countDonaciones = 0
  const pagosDonacion = []

  for (const fp of (porFormaPago || [])) {
    if (esMetodoDonacion(fp?.formaPago)) {
      totalDonacionesUsd += Number(fp.totalUsd || 0)
      countDonaciones += Number(fp.count || 0)
      if (Array.isArray(fp.pagos)) pagosDonacion.push(...fp.pagos)
    } else {
      formasVenta.push(fp)
    }
  }

  return {
    formasVenta,
    totalRecaudadoUsd: r2(formasVenta.reduce((s, fp) => s + Number(fp.totalUsd || 0), 0)),
    totalDonacionesUsd: r2(totalDonacionesUsd),
    countDonaciones,
    pagosDonacion,
  }
}
