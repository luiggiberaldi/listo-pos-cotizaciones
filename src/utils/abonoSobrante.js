// src/utils/abonoSobrante.js
// OP-2026-123: Lógica pura y determinista para:
//   1. Analizar un abono (simple o con sobrante sobre la deuda).
//   2. Partir formas de pago combinadas al centavo entre Abono y Saldo a Favor
//      (para que validarDetallePago y construirReportePeriodoCxC cuadren al 100 %).
//   3. Calcular la vista previa exacta de qué despachos pendientes se cubren.
//   4. Construir el texto de recibo listo para copiar y pegar en WhatsApp.

const METODOS_NO_MONETARIOS = new Set([
  '',
  'cruce',
  'cruce interno',
  'saldo a favor',
  'donación',
  'donacion',
  'devolución',
  'devolucion',
  'ajuste de cuenta',
  'cta por cobrar',
  'cuenta por cobrar',
  'cobro a destino',
  'cod',
  'crédito',
  'credito',
  'préstamo',
  'prestamo',
])

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

export function esMetodoMonetarioReal(metodo) {
  const m = String(metodo || '').trim().toLowerCase()
  return m.length > 0 && !METODOS_NO_MONETARIOS.has(m)
}

/**
 * Normaliza las líneas del formulario de abono filtrando montos vacíos o <= 0.
 */
export function normalizarLineasPago(lineas = []) {
  if (!Array.isArray(lineas)) return []
  return lineas
    .map(l => ({
      metodo: String(l?.metodo || '').trim(),
      monto: round2(parseFloat(l?.monto) || 0),
      referencia: String(l?.referencia || '').trim(),
    }))
    .filter(l => l.monto > 0)
}

/**
 * Parte una lista de líneas de pago en dos tramos exactos al centavo:
 *   - lineasAbono: suma exactamente `montoAbonoObjetivo`
 *   - lineasExcedente: suma exactamente `total - montoAbonoObjetivo`
 */
export function partirLineasPago(lineas = [], montoAbonoObjetivo = 0) {
  const limpias = normalizarLineasPago(lineas)
  const objetivo = Math.max(0, round2(montoAbonoObjetivo))
  let faltaAbono = objetivo

  const lineasAbono = []
  const lineasExcedente = []

  for (const l of limpias) {
    if (faltaAbono <= 0.0001) {
      lineasExcedente.push({ ...l })
      continue
    }
    if (l.monto <= faltaAbono + 0.0001) {
      const m = round2(Math.min(l.monto, faltaAbono))
      if (m > 0) lineasAbono.push({ ...l, monto: m })
      faltaAbono = round2(faltaAbono - m)
    } else {
      const parteAbono = round2(faltaAbono)
      const parteExcedente = round2(l.monto - parteAbono)
      if (parteAbono > 0) lineasAbono.push({ ...l, monto: parteAbono })
      if (parteExcedente > 0) lineasExcedente.push({ ...l, monto: parteExcedente })
      faltaAbono = 0
    }
  }

  return {
    lineasAbono,
    lineasExcedente,
    sumaAbono: round2(lineasAbono.reduce((s, x) => s + x.monto, 0)),
    sumaExcedente: round2(lineasExcedente.reduce((s, x) => s + x.monto, 0)),
  }
}

/**
 * Simula qué cargos pendientes del cliente se cubren con `montoAbono`:
 *  1) Primero el despacho elegido (si se seleccionó uno).
 *  2) El remanente a los cargos pendientes más antiguos en orden.
 */
export function simularRepartoDespachos(pendientes = [], montoAbono = 0, despachoId = '') {
  let restante = Math.max(0, round2(montoAbono))
  if (restante <= 0 || !Array.isArray(pendientes) || pendientes.length === 0) return []

  const elegidos = despachoId
    ? [
        ...pendientes.filter(p => p.despacho_id === despachoId),
        ...pendientes.filter(p => p.despacho_id !== despachoId),
      ]
    : [...pendientes]

  const cubiertos = []
  for (const p of elegidos) {
    if (restante <= 0.004) break
    const pend = round2(p?.pendiente || 0)
    if (pend <= 0) continue
    const aplicado = round2(Math.min(pend, restante))
    const nuevoPendiente = round2(Math.max(0, pend - aplicado))
    restante = round2(restante - aplicado)
    cubiertos.push({
      id: p.id,
      despacho_id: p.despacho_id || null,
      numero: p.numero ?? null,
      etiqueta: p.numero != null ? `#${p.numero}` : (p.descripcion || 'Cargo pendiente'),
      pendienteAntes: pend,
      aplicado,
      nuevoPendiente,
      quedaSaldado: nuevoPendiente <= 0.005,
    })
  }
  return cubiertos
}

/**
 * Analiza el estado completo del pago ingresado frente a la deuda del cliente.
 */
export function analizarPagoAbono({ lineas = [], saldoDeuda = 0, pendientes = [], despachoId = '' } = {}) {
  const limpias = normalizarLineasPago(lineas)
  const totalIngresado = round2(limpias.reduce((s, l) => s + l.monto, 0))
  const deuda = Math.max(0, round2(saldoDeuda))

  // Igual que en la base (tolerancia de 1.5 centavos de redondeo)
  const diferenciaBruta = round2(totalIngresado - deuda)
  const tieneExcedente = deuda > 0 && diferenciaBruta >= 0.02
  const montoAbono = tieneExcedente ? deuda : totalIngresado
  const excedente = tieneExcedente ? round2(totalIngresado - deuda) : 0

  const usaMetodoNoMonetario = limpias.some(l => !esMetodoMonetarioReal(l.metodo))
  const puedePasarASaldoFavor = tieneExcedente && !usaMetodoNoMonetario
  const puedeDarVuelto = tieneExcedente && !usaMetodoNoMonetario

  const { lineasAbono, lineasExcedente } = partirLineasPago(limpias, montoAbono)
  const despachosCubiertos = simularRepartoDespachos(pendientes, montoAbono, despachoId)

  return {
    lineasLimpias: limpias,
    totalIngresado,
    deuda,
    tieneExcedente,
    montoAbono,
    excedente,
    usaMetodoNoMonetario,
    puedePasarASaldoFavor,
    puedeDarVuelto,
    lineasAbono,
    lineasExcedente,
    despachosCubiertos,
    faltanteParaSaldar: round2(Math.max(0, deuda - totalIngresado)),
  }
}

function fmtMoneda(n) {
  return `$${round2(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * Construye un comprobante corto y claro en español listo para WhatsApp.
 */
export function construirTextoReciboWhatsApp({
  clienteNombre = 'Cliente',
  totalRecibido = 0,
  montoAbono = 0,
  excedente = 0,
  destinoExcedente = null, // 'saldo_a_favor' | 'vuelto_entregado' | null
  lineas = [],
  despachosCubiertos = [],
  deudaRestante = 0,
  saldoFavorTotal = 0,
} = {}) {
  const limpias = normalizarLineasPago(lineas)
  const detalleMetodos = limpias
    .map(l => `${l.metodo} ${fmtMoneda(l.monto)}${l.referencia ? ` (Ref. ${l.referencia})` : ''}`)
    .join(' + ')

  const partes = [
    `*Construacero — Comprobante de pago*`,
    `Cliente: *${clienteNombre}*`,
    `Monto recibido: *${fmtMoneda(totalRecibido)}*${detalleMetodos ? ` — ${detalleMetodos}` : ''}`,
    `Abonado a cuenta: *${fmtMoneda(montoAbono)}*`,
  ]

  if (Array.isArray(despachosCubiertos) && despachosCubiertos.length > 0) {
    const listaDesp = despachosCubiertos
      .map(d => `${d.etiqueta}: ${fmtMoneda(d.aplicado)} (${d.quedaSaldado ? 'pagado' : `resta ${fmtMoneda(d.nuevoPendiente)}`})`)
      .join(' · ')
    partes.push(`Despachos: ${listaDesp}`)
  }

  if (excedente >= 0.02 && destinoExcedente === 'saldo_a_favor') {
    partes.push(`Sobrante pasado a Saldo a Favor: *+${fmtMoneda(excedente)}*`)
  } else if (excedente >= 0.02 && destinoExcedente === 'vuelto_entregado') {
    partes.push(`Vuelto entregado: *${fmtMoneda(excedente)}*`)
  }

  partes.push(`Deuda pendiente actual: *${fmtMoneda(deudaRestante)}*`)
  if (round2(saldoFavorTotal) > 0) {
    partes.push(`Saldo a favor disponible: *${fmtMoneda(saldoFavorTotal)}*`)
  }

  return partes.join('\n')
}
