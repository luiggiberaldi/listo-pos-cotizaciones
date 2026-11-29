// src/services/pdf/cxcPDF.js
// Generador de PDF profesional para Reporte de Cuentas por Cobrar (CxC)
import { jsPDF } from 'jspdf'
import { cargarLogo } from './pdfLogo'
import { LOGO_LISTA_PRECIOS } from './logoListaPreciosBase64'
import {
  PAGE_W, PAGE_H, MARGIN, CONTENT_W,
  C_DARK, C_WHITE, C_EMERALD, C_AMBER, C_RED, C_GRAY,
  fmtUsd, fmtFecha, fechaArchivoCaracas, hexToRgb, drawWatermark, checkPage,
  C_PRIMARY, C_ACCENT, drawPremiumHeader, drawSimplifiedHeader, drawPremiumFooter
} from './pdfShared'

// Color primario del reporte CxC heredado del corporate design
const C_CXC_PRIMARY = C_PRIMARY
const C_CXC_ACCENT = [241, 245, 249] // slate soft bg

// Helper para formatear forma_pago_abono (que puede venir como JSON array o string)
function formatMetodoPago(val, fallback = '—') {
  if (!val) return fallback
  try {
    if (Array.isArray(val)) {
      const parts = val.map(p => p.metodo || p.metodo_pago || p.formaPago).filter(Boolean)
      return parts.length > 0 ? parts.join(', ') : fallback
    }
    if (typeof val === 'object') {
      return val.metodo || val.metodo_pago || val.formaPago || fallback
    }
    if (typeof val === 'string') {
      const trimmed = val.trim()
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          const parts = parsed.map(p => p.metodo || p.metodo_pago || p.formaPago).filter(Boolean)
          return parts.length > 0 ? parts.join(', ') : fallback
        } else if (parsed && typeof parsed === 'object') {
          return parsed.metodo || parsed.metodo_pago || parsed.formaPago || fallback
        }
      }
      return val || fallback
    }
  } catch (e) {
    // Ignore and fallback
  }
  return String(val) || fallback
}

// Helper para dibujar títulos de sección estilizados
function drawSectionTitle(doc, text, y) {
  doc.setFillColor(...C_CXC_PRIMARY)
  doc.rect(MARGIN, y, CONTENT_W, 6.5, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(...C_WHITE)
  doc.text(text.toUpperCase(), MARGIN + 3, y + 4.5)
  return y + 10
}

// Helper para dibujar cabecera de tablas
function drawTableHeader(doc, cols, y) {
  doc.setFillColor(248, 250, 252) // slate-50
  doc.rect(MARGIN, y, CONTENT_W, 6.5, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.5)
  doc.setTextColor(71, 85, 105) // slate-600
  cols.forEach(({ label, x, align }) => {
    doc.text(label, x, y + 4.5, { align: align || 'left' })
  })
  return y + 8
}

// Clasificación de riesgo de cliente por días sin pago (idéntico al frontend)
function obtenerRiesgo(dias) {
  if (dias <= 30) return { label: 'Al día', color: [16, 185, 129] } // emerald-500
  if (dias <= 60) return { label: 'Moderado', color: [245, 158, 11] } // amber-500
  if (dias <= 90) return { label: 'Alto', color: [239, 68, 68] } // red-500
  return { label: 'Crítico', color: [124, 58, 237] } // purple-600
}

export async function generarReporteCxCPDF({ data, config = {}, action = 'download', tipo = 'detallado', rango, printWindow = null }) {
  const { kpis = {}, clientesConDeuda = [], aging = [], abonos = [] } = data

  // Filtrar abonos según rango de fechas si se proporciona, sino mostrar hoy (hora Caracas)
  let abonosFiltrados = abonos
  const hoyCaracas = fechaArchivoCaracas()
  // OP-2026-114: modo "Todas las deudas" (rango de 30 días que termina hoy, con modo 'todas').
  // La deuda es al corte de hoy; los 30 días solo definen la cobranza que se lista.
  const modoTodas = rango?.modo === 'todas' && !!rango.from && !!rango.to
  const isTodayOnly = !modoTodas && (!rango || (rango.from === rango.to && rango.from === hoyCaracas))
  const abonosTitle = modoTodas
    ? `Cobrado en los últimos 30 días (${fmtFecha(rango.from)} al ${fmtFecha(rango.to)})`
    : isTodayOnly
      ? 'Cobranza del Día (Abonos Recibidos Hoy)'
      : `Cobranza del Período (${fmtFecha(rango.from)} al ${fmtFecha(rango.to)})`

  if (isTodayOnly && !rango) {
    abonosFiltrados = abonos.filter(a => a.creado_en && fechaArchivoCaracas(a.creado_en) === hoyCaracas)
  }
  const abonosDelDia = abonosFiltrados
  const fechaCorteIso = rango?.to || hoyCaracas
  const subtitleRango = modoTodas
    ? `Todas las deudas al ${fmtFecha(rango.to)} · Cobrado: ${fmtFecha(rango.from)} al ${fmtFecha(rango.to)} · Emitido: ${fmtFecha(new Date())}`
    : rango?.from && rango?.to
    ? `Período: ${fmtFecha(rango.from)} al ${fmtFecha(rango.to)} · Emitido: ${fmtFecha(new Date())}`
    : `Fecha de Emisión: ${fmtFecha(new Date())}`
  const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'portrait', compress: true })
  const logoData = LOGO_LISTA_PRECIOS
  let y = 0
  const HDR_H = 40 // Altura del header premium
  const nombreNeg = config.nombre_negocio || config.empresa || 'Mi Empresa'

  // Callback: header compacto en páginas de continuación (ahorra ~30mm por página)
  const onNewPage = (d) => {
    const y2 = drawSimplifiedHeader(d, logoData, config, 'Reporte CxC (Cont.)', [255, 255, 255], [0, 0, 0])
    drawWatermark(d)
    return y2
  }

  // ═══ CABECERA PRINCIPAL ══════════════════════════════════════════════════════
  y = drawPremiumHeader({
    doc,
    logoData,
    config,
    title: 'Reporte de Cuentas por Cobrar (CxC)',
    subtitle: subtitleRango,
    customBgColor:       [255, 255, 255],
    customAccentColor:   [0, 0, 0],
    customTextColor:     [0, 0, 0],
    customSubtitleColor: [0, 0, 0],
    customBorderColor:   [0, 0, 0],
    centerBusinessName:  true
  })

  drawWatermark(doc)

  // ═══ KPIs GENERALES (Resumen Ejecutivo) ══════════════════════════════════════
  const kpiBoxW = CONTENT_W / 4
  const kpiBoxH = 18
  const kpisData = [
    { label: 'Total por cobrar', value: fmtUsd(kpis.totalDeuda), color: C_CXC_PRIMARY },
    { label: 'Clientes con deuda', value: String(kpis.numClientesConDeuda), color: [146, 64, 14] }, // Amber oscuro
    { label: 'Deuda más antigua', value: `${kpis.diasMasAntiguo} días`, color: [30, 58, 138] }, // Navy oscuro
    { label: 'Promedio de deuda', value: fmtUsd(kpis.promedioDeuda), color: [4, 120, 87] }, // Emerald
  ]

  kpisData.forEach((kpi, i) => {
    const bx = MARGIN + i * kpiBoxW
    // Fondo blanco con borde gris
    doc.setFillColor(255, 255, 255)
    doc.setDrawColor(220, 220, 220)
    doc.setLineWidth(0.3)
    doc.roundedRect(bx + 1, y, kpiBoxW - 2, kpiBoxH, 2, 2, 'FD')

    // Barra de color pequeña superior como acento
    doc.setFillColor(...kpi.color)
    doc.roundedRect(bx + 1, y, kpiBoxW - 2, 1.5, 0.5, 0.5, 'F')

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.5)
    doc.setTextColor(100, 100, 100) // gris oscuro
    doc.text(kpi.label, bx + 4, y + 7)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10.5)
    doc.setTextColor(20, 20, 20) // negro
    doc.text(kpi.value, bx + 4, y + 14)
  })

  y += kpiBoxH + 5

  // ═══ RESUMEN DEL PERÍODO (si viene del reporte por período) ═════════════════
  if (kpis.saldoInicial !== undefined || kpis.totalCargos !== undefined) {
    y = checkPage(doc, y, 14, onNewPage, 35)
    doc.setFillColor(245, 248, 255)
    doc.setDrawColor(199, 210, 254)
    doc.setLineWidth(0.3)
    doc.roundedRect(MARGIN, y, CONTENT_W, 11, 1.5, 1.5, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(...C_CXC_PRIMARY)
    doc.text('RESUMEN DEL PERÍODO:', MARGIN + 3, y + 4.3)
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(...C_DARK)
    const lineaPeriodo = [
      `Saldo inicial: ${fmtUsd(kpis.saldoInicial || 0)}`,
      `+ Cargos: ${fmtUsd(kpis.totalCargos || 0)}`,
      `- Abonos: ${fmtUsd(kpis.totalAbonos || 0)}`,
      `= CxC al cierre: ${fmtUsd(kpis.totalDeuda || 0)}`,
    ].join('   |   ')
    doc.text(lineaPeriodo, MARGIN + 34, y + 4.3)
    doc.setFontSize(6)
    doc.setTextColor(71, 85, 105)
    const desgloseAbonos = [
      `Cobros en dinero: ${fmtUsd(kpis.totalCobrado || 0)}`,
      `Cruces / Saldo a favor: ${fmtUsd(kpis.totalAbonosSaldoFavor || 0)}`,
      ...(Number(kpis.totalAbonosAjuste || 0) > 0 ? [`Devoluciones/Ajustes: ${fmtUsd(kpis.totalAbonosAjuste)}`] : []),
    ].join('   ·   ')
    doc.text(desgloseAbonos, MARGIN + 3, y + 8.7)
    y += 14
  } else {
    y += 3
  }

  // ═══ TABLA DE ANTIGÜEDAD (AGING BREAKDOWN) ══════════════════════════════════
  y = drawSectionTitle(doc, 'Análisis de Antigüedad de Deuda', y)

  const agingCols = [
    { label: 'Rango de Antigüedad', x: MARGIN + 4,   align: 'left' },
    { label: 'Cargos Activos',     x: MARGIN + 60,  align: 'center' },
    { label: 'Monto Pendiente',    x: MARGIN + 110, align: 'right' },
    { label: '% del Total',        x: MARGIN + 160, align: 'right' },
  ]
  y = drawTableHeader(doc, agingCols, y)

  const totalAgingUsd = aging.reduce((s, a) => s + (a.totalUsd || 0), 0) || 1

  aging.forEach((a, idx) => {
    // Zebra striping
    if (idx % 2 === 0) {
      doc.setFillColor(250, 251, 255)
      doc.rect(MARGIN, y - 1, CONTENT_W, 6.5, 'F')
    }

    const pct = ((a.totalUsd || 0) / totalAgingUsd) * 100
    
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7)
    doc.setTextColor(...C_DARK)
    doc.text(a.rango, MARGIN + 4, y + 3.5)

    doc.setFont('helvetica', 'normal')
    doc.text(String(a.count), MARGIN + 60, y + 3.5, { align: 'center' })
    doc.text(fmtUsd(a.totalUsd), MARGIN + 110, y + 3.5, { align: 'right' })
    doc.text(`${pct.toFixed(1)}%`, MARGIN + 160, y + 3.5, { align: 'right' })

    // Barra de progreso mini para visualizar el peso
    const barW = 20
    const barFill = (pct / 100) * barW
    doc.setFillColor(226, 232, 240)
    doc.roundedRect(MARGIN + 164, y + 1.2, barW, 2, 0.4, 0.4, 'F')
    if (barFill > 0) {
      // Color progresivo de verde a morado
      const colors = [[16, 185, 129], [245, 158, 11], [239, 68, 68], [124, 58, 237]]
      doc.setFillColor(...colors[idx])
      doc.roundedRect(MARGIN + 164, y + 1.2, Math.max(barFill, 1), 2, 0.4, 0.4, 'F')
    }

    y += 6.5
  })

  y += 6

  // ═══ TABLA DE RESUMEN POR CLIENTES ══════════════════════════════════════════
  y = drawSectionTitle(doc, 'Resumen Consolidado de Créditos por Cliente', y)

  const clientesCols = [
    { label: '#',           x: MARGIN + 2.5, align: 'right' },
    { label: 'Cliente / RIF',x: MARGIN + 8,   align: 'left' },
    { label: 'Vendedor',    x: MARGIN + 65,  align: 'left' },
    { label: 'Riesgo',      x: MARGIN + 105, align: 'center' },
    { label: 'Antigüedad',  x: MARGIN + 126, align: 'center' },
    { label: 'Días Rest.',  x: MARGIN + 154, align: 'center' },
    { label: 'Saldo USD',   x: MARGIN + 185, align: 'right' },
  ]
  y = drawTableHeader(doc, clientesCols, y)

  const maxSaldo = Math.max(...clientesConDeuda.map(c => Number(c.saldo_pendiente || 0)), 1)

  clientesConDeuda.forEach((c, idx) => {
    y = checkPage(doc, y, 9, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)

    if (idx % 2 === 0) {
      doc.setFillColor(250, 251, 255)
      doc.rect(MARGIN, y - 1, CONTENT_W, 8.5, 'F')
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(...C_GRAY)
    doc.text(String(idx + 1), MARGIN + 2.5, y + 4.5, { align: 'right' })

    // Cliente y RIF (identifica personal/empleados)
    doc.setTextColor(...C_DARK)
    doc.setFont('helvetica', 'bold')
    const nombreConTag = c.tipo_cliente === 'personal'
      ? `${(c.nombre || '—').substring(0, 24).toUpperCase()} [PERSONAL]`
      : (c.nombre || '—').substring(0, 34).toUpperCase()
    doc.text(nombreConTag, MARGIN + 8, y + 3)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(5.5)
    doc.setTextColor(...C_GRAY)
    doc.text(c.rif_cedula || 'S/D', MARGIN + 8, y + 6.5)

    // Barra de saldo mini
    const sUsd = Number(c.saldo_pendiente || 0)
    const sPct = (sUsd / maxSaldo) * 20
    doc.setFillColor(241, 245, 249)
    doc.rect(MARGIN + 8, y + 7.5, 20, 0.5, 'F')
    if (sPct > 0) {
      doc.setFillColor(...C_CXC_PRIMARY)
      doc.rect(MARGIN + 8, y + 7.5, Math.max(sPct, 0.8), 0.5, 'F')
    }

    // Vendedor
    doc.setFontSize(6.5)
    doc.setTextColor(...C_DARK)
    if (c.vendedor) {
      // Dibujar circulito de color del vendedor
      const vColor = hexToRgb(c.vendedor.color || '#64748b')
      doc.setFillColor(...vColor)
      doc.circle(MARGIN + 66, y + 4, 1.2, 'F')
      doc.setFont('helvetica', 'bold')
      doc.text((c.vendedor.nombre || '—').substring(0, 18), MARGIN + 69, y + 4.5)
    } else {
      doc.setFont('helvetica', 'normal')
      doc.text('—', MARGIN + 69, y + 4.5)
    }

    // Riesgo
    const riesgo = obtenerRiesgo(c.diasSinPago)
    doc.setFillColor(...riesgo.color)
    doc.roundedRect(MARGIN + 92, y + 2, 22, 4.2, 1, 1, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5.5)
    doc.setTextColor(...C_WHITE)
    doc.text(riesgo.label.toUpperCase(), MARGIN + 103, y + 5, { align: 'center' })

    // Antigüedad (días sin pago)
    doc.setFontSize(7)
    doc.setTextColor(...C_DARK)
    doc.setFont('helvetica', 'bold')
    doc.text(`${c.diasSinPago ?? 0}d`, MARGIN + 126, y + 4.5, { align: 'center' })

    // Días restantes (con badge)
    if (c.diasRestantes === null) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7)
      doc.setTextColor(...C_GRAY)
      doc.text('—', MARGIN + 154, y + 4.5, { align: 'center' })
    } else {
      let restLabel = ''
      let restColor = [0, 0, 0]
      let restBg = [240, 240, 240]
      
      if (c.diasRestantes < 0) {
        restLabel = `VENCIDO (${Math.abs(c.diasRestantes)}d)`
        restColor = [185, 28, 28] // red-700
        restBg = [254, 226, 226] // red-100
      } else if (c.diasRestantes === 0) {
        restLabel = 'VENCE HOY'
        restColor = [146, 64, 14] // amber-700
        restBg = [254, 243, 199] // amber-100
      } else {
        restLabel = `${c.diasRestantes}d REST.`
        restColor = [4, 120, 87] // emerald-700
        restBg = [209, 250, 229] // emerald-100
      }

      doc.setFillColor(...restBg)
      doc.roundedRect(MARGIN + 141, y + 2.3, 26, 3.8, 0.8, 0.8, 'F')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(5.2)
      doc.setTextColor(...restColor)
      doc.text(restLabel, MARGIN + 154, y + 5, { align: 'center' })
    }

    // Saldo USD
    doc.setFontSize(7.5)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...C_RED)
    doc.text(fmtUsd(c.saldo_pendiente), MARGIN + 185, y + 4.5, { align: 'right' })

    y += 9
  })

  // Subtotal Clientes vs Personal si existen empleados con deuda
  const personalConDeuda = clientesConDeuda.filter(c => c.tipo_cliente === 'personal')
  if (personalConDeuda.length > 0) {
    const deudaPersonal = personalConDeuda.reduce((s, c) => s + Number(c.saldo_pendiente || 0), 0)
    const deudaComercial = Math.max(0, Number(kpis.totalDeuda || 0) - deudaPersonal)
    y = checkPage(doc, y, 7, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.5)
    doc.setTextColor(71, 85, 105)
    doc.text(
      `Desglose: Clientes comerciales (${clientesConDeuda.length - personalConDeuda.length}): ${fmtUsd(deudaComercial)}   |   Personal (${personalConDeuda.length}): ${fmtUsd(deudaPersonal)}`,
      MARGIN + 8,
      y + 3
    )
    y += 6
  }

  // Total consolidado
  y = checkPage(doc, y, 9, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)
  doc.setLineWidth(0.4)
  doc.setDrawColor(...C_CXC_PRIMARY)
  doc.line(MARGIN, y - 1, MARGIN + CONTENT_W, y - 1)
  doc.setFillColor(248, 250, 252)
  doc.rect(MARGIN, y - 1, CONTENT_W, 7, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7)
  doc.setTextColor(...C_CXC_PRIMARY)
  doc.text('TOTAL CONSOLIDADO', MARGIN + 8, y + 3.8)
  doc.setFontSize(8)
  doc.setTextColor(...C_RED)
  doc.text(fmtUsd(kpis.totalDeuda), MARGIN + 185, y + 3.8, { align: 'right' })

  y += 12

  // ═══ DESGLOSE DETALLADO POR FACTURAS (Reporte Analítico) ════════════════════
  if (tipo === 'detallado') {
    clientesConDeuda.forEach((c) => {
      const cargosActivos = c.cargosActivos || []
      if (cargosActivos.length === 0) return

      y = checkPage(doc, y, 22, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)

      // Divisor elegante para el cliente
      doc.setFillColor(241, 245, 249) // slate-100
      doc.rect(MARGIN, y, CONTENT_W, 6.5, 'F')
      
      const vColor = c.vendedor ? hexToRgb(c.vendedor.color || '#3b82f6') : C_CXC_PRIMARY
      doc.setFillColor(...vColor)
      doc.rect(MARGIN, y, 2.5, 6.5, 'F') // Indicador de color

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(7.5)
      doc.setTextColor(...C_DARK)
      doc.text(`${c.nombre?.toUpperCase()} (${c.rif_cedula || 'S/D'})`, MARGIN + 5, y + 4.5)

      y += 8.5

      // Sub-tabla de facturas pendientes
      const detCols = [
        { label: 'Fecha Emisión',  x: MARGIN + 4,   align: 'left' },
        { label: 'Fecha Vencim.', x: MARGIN + 35,  align: 'left' },
        { label: 'Estatus / Plazo',x: MARGIN + 68,  align: 'left' },
        { label: 'Monto Original', x: MARGIN + 140, align: 'right' },
        { label: 'Saldo Pendiente',x: MARGIN + 185, align: 'right' },
      ]
      y = drawTableHeader(doc, detCols, y)

      cargosActivos.forEach((car, cIdx) => {
        y = checkPage(doc, y, 7.5, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)

        if (cIdx % 2 === 0) {
          doc.setFillColor(252, 252, 253)
          doc.rect(MARGIN, y - 0.8, CONTENT_W, 6, 'F')
        }

        doc.setFont('helvetica', 'normal')
        doc.setFontSize(6.5)
        doc.setTextColor(...C_DARK)
        doc.text(fmtFecha(car.creado_en), MARGIN + 4, y + 3.2)
        doc.text(fmtFecha(car.fecha_vencimiento), MARGIN + 35, y + 3.2)

        // Calcular estatus / plazo
        let estatusStr = '—'
        let estColor = C_DARK
        const esCOD = car.metodo_pago === 'cod' || (car.descripcion && car.descripcion.includes('(COD)'));
        
        if (esCOD) {
          estatusStr = 'COD (Cobro a destino)'
          estColor = C_CXC_PRIMARY
        } else if (car.fecha_vencimiento) {
          // Calcular contra la fecha de corte (rango.to) en hora Caracas, nunca contra new Date() UTC
          const corteMs = new Date(`${fechaCorteIso}T12:00:00-04:00`).getTime()
          const fvIso = String(car.fecha_vencimiento).length === 10
            ? String(car.fecha_vencimiento)
            : fechaArchivoCaracas(car.fecha_vencimiento)
          const fvMs = new Date(`${fvIso}T12:00:00-04:00`).getTime()
          const diffDays = Math.round((fvMs - corteMs) / (1000 * 60 * 60 * 24))
          
          if (diffDays < 0) {
            estatusStr = `Vencido hace ${Math.abs(diffDays)} días`
            estColor = C_RED
          } else if (diffDays === 0) {
            estatusStr = 'Vence hoy'
            estColor = C_AMBER
          } else {
            estatusStr = `Vence en ${diffDays} días`
            estColor = C_EMERALD
          }
        }
        doc.setFont('helvetica', 'bold')
        doc.setTextColor(...estColor)
        doc.text(estatusStr, MARGIN + 68, y + 3.2)

        doc.setFont('helvetica', 'normal')
        doc.setTextColor(...C_DARK)
        doc.text(fmtUsd(car.monto_usd), MARGIN + 140, y + 3.2, { align: 'right' })
        
        doc.setFont('helvetica', 'bold')
        doc.setTextColor(...C_RED)
        doc.text(fmtUsd(car.saldo_usd), MARGIN + 185, y + 3.2, { align: 'right' })

        y += 6
      })

      // ═══ ABONOS Y COBROS DEL PERIODO PARA EL CLIENTE ═══
      const abonosEnRango = c.abonosEnRango || []
      if (abonosEnRango.length > 0) {
        y = checkPage(doc, y, 15, onNewPage, 22)
        
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(7)
        doc.setTextColor(16, 185, 129) // Emerald
        doc.text('ABONOS Y COBROS REGISTRADOS EN EL PERIODO:', MARGIN + 4, y + 4)
        y += 6

        const abonoCols = [
          { label: 'Fecha Pago',            x: MARGIN + 4,   align: 'left' },
          { label: 'Método / Forma de Pago', x: MARGIN + 40,  align: 'left' },
          { label: 'Referencia / Descripción', x: MARGIN + 90,  align: 'left' },
          { label: 'Monto Recibido',        x: MARGIN + 185, align: 'right' },
        ]
        y = drawTableHeader(doc, abonoCols, y)

        abonosEnRango.forEach((ab, aIdx) => {
          const refDesc = [
            ab.referencia ? `Ref: ${ab.referencia}` : '',
            ab.descripcion || ''
          ].filter(Boolean).join(' - ')

          const maxRefWidth = 75
          const lines = doc.splitTextToSize(refDesc, maxRefWidth)
          const lineHeight = 3.0
          const rowHeight = 6.0 + (lines.length - 1) * lineHeight
          const rectHeight = 6.0 + (lines.length - 1) * lineHeight

          y = checkPage(doc, y, rowHeight + 1.5, onNewPage, 22)

          if (aIdx % 2 === 0) {
            doc.setFillColor(244, 252, 248) // soft green zebra striping
            doc.rect(MARGIN, y - 0.8, CONTENT_W, rectHeight, 'F')
          }

          doc.setFont('helvetica', 'normal')
          doc.setFontSize(6.5)
          doc.setTextColor(...C_DARK)

          const fPago = ab.creado_en 
            ? new Date(ab.creado_en).toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
            : '—'
          doc.text(fPago, MARGIN + 4, y + 3.2)
          
          doc.text(formatMetodoPago(ab.forma_pago_abono || ab.metodo_pago), MARGIN + 40, y + 3.2)

          // Dibujar líneas de la Referencia / Descripción
          lines.forEach((line, i) => {
            doc.text(line, MARGIN + 90, y + 3.2 + (i * lineHeight))
          })

          doc.setFont('helvetica', 'bold')
          doc.setTextColor(16, 185, 129)
          doc.text(`+${fmtUsd(ab.monto_usd)}`, MARGIN + 185, y + 3.2, { align: 'right' })
          
          doc.setTextColor(...C_DARK)
          y += rowHeight
        })
      }

      // Sub-total del cliente
      y = checkPage(doc, y, 7.5, onNewPage, 22)
      doc.setLineWidth(0.2)
      doc.setDrawColor(226, 232, 240)
      doc.line(MARGIN, y - 0.5, MARGIN + CONTENT_W, y - 0.5)
      
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(6.5)
      doc.setTextColor(...C_GRAY)
      doc.text(`TOTAL ${c.nombre?.toUpperCase()}`, MARGIN + 4, y + 3.5)
      
      // Mostrar la suma total de abonos del cliente si tiene alguno
      const totalAbonosClient = abonosEnRango.reduce((sum, ab) => sum + Number(ab.monto_usd || 0), 0)
      if (totalAbonosClient > 0) {
        doc.setFontSize(6.5)
        doc.setTextColor(16, 185, 129)
        doc.text(`Total Abonos: +${fmtUsd(totalAbonosClient)}`, MARGIN + 120, y + 3.5, { align: 'right' })
      }

      doc.setFontSize(7)
      doc.setTextColor(...C_RED)
      doc.text(fmtUsd(c.saldo_pendiente), MARGIN + 185, y + 3.5, { align: 'right' })

      y += 10
    })
  }

  // ═══ HISTORIAL DE COBRANZA (ABONOS DE HOY) ═══════════════════════════════════
  if (abonosDelDia && abonosDelDia.length > 0) {
    y = checkPage(doc, y, 20, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)
    y = drawSectionTitle(doc, abonosTitle, y)

    const abonosCols = [
      { label: 'Fecha / Hora',            x: MARGIN + 4,   align: 'left' },
      { label: 'Cliente',                 x: MARGIN + 40,  align: 'left' },
      { label: 'Método de Pago',          x: MARGIN + 95,  align: 'center' },
      { label: 'Referencia / Descripción', x: MARGIN + 125, align: 'left' },
      { label: 'Monto USD',               x: MARGIN + 185, align: 'right' },
    ]
    y = drawTableHeader(doc, abonosCols, y)

    abonosDelDia.forEach((a, idx) => {
      const refDesc = [
        a.referencia ? `Ref: ${a.referencia}` : '',
        a.descripcion || ''
      ].filter(Boolean).join(' - ')

      const maxRefWidth = 48
      const lines = doc.splitTextToSize(refDesc, maxRefWidth)
      const lineHeight = 3.0
      const rowHeight = 6.0 + (lines.length - 1) * lineHeight
      const rectHeight = 6.0 + (lines.length - 1) * lineHeight

      y = checkPage(doc, y, rowHeight + 2, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)

      if (idx % 2 === 0) {
        doc.setFillColor(250, 251, 255)
        doc.rect(MARGIN, y - 0.8, CONTENT_W, rectHeight, 'F')
      }

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.5)
      doc.setTextColor(...C_DARK)

      // Fecha
      const fechaStr = a.creado_en 
        ? new Date(a.creado_en).toLocaleDateString('es-VE', { 
            day: '2-digit', month: '2-digit', year: 'numeric', 
            hour: '2-digit', minute: '2-digit' 
          })
        : '—'
      doc.text(fechaStr, MARGIN + 4, y + 3.2)

      // Cliente
      const clienteNombre = a.cliente?.nombre || 'Desconocido'
      doc.setFont('helvetica', 'bold')
      doc.text(clienteNombre.substring(0, 24).toUpperCase(), MARGIN + 40, y + 3.2)
      doc.setFont('helvetica', 'normal')

      // Método
      const metodo = formatMetodoPago(a.forma_pago_abono || a.metodo_pago)
      doc.text(metodo, MARGIN + 95, y + 3.2, { align: 'center' })

      // Referencia / Descripción
      lines.forEach((line, i) => {
        doc.text(line, MARGIN + 125, y + 3.2 + (i * lineHeight))
      })

      // Monto
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(16, 185, 129) // Emerald-500
      doc.text(`+${fmtUsd(a.monto_usd)}`, MARGIN + 185, y + 3.2, { align: 'right' })
      doc.setTextColor(...C_DARK) // Reset color

      y += rowHeight
    })

    // Fila TOTAL COBRANZA
    const totalCobranzaPdf = abonosDelDia.reduce((s, a) => s + Number(a.monto_usd || 0), 0)
    y = checkPage(doc, y, 9, onNewPage, doc.internal.getNumberOfPages() === 1 ? 35 : 22)
    doc.setDrawColor(...C_CXC_PRIMARY)
    doc.setLineWidth(0.35)
    doc.line(MARGIN, y, MARGIN + CONTENT_W, y)
    doc.setFillColor(244, 252, 248)
    doc.rect(MARGIN, y, CONTENT_W, 6.5, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7)
    doc.setTextColor(...C_CXC_PRIMARY)
    doc.text(`TOTAL COBRANZA (${abonosDelDia.length} ${abonosDelDia.length === 1 ? 'abono' : 'abonos'})`, MARGIN + 4, y + 4.2)
    doc.setTextColor(16, 185, 129)
    doc.text(`+${fmtUsd(totalCobranzaPdf)}`, MARGIN + 185, y + 4.2, { align: 'right' })
    y += 9
  }

  // ═══ FOOTER EN TODAS LAS PÁGINAS ════════════════════════════════════════════
  drawPremiumFooter(doc, config, [255, 255, 255], [0, 0, 0], [0, 0, 0], `Generado: ${new Date().toLocaleString('es-VE', { timeZone: 'America/Caracas' })} — CONFIDENCIAL`)

  // Guardar o imprimir según acción
  const rangoNombre = modoTodas
    ? `TODAS_AL_${rango.to}`
    : rango?.from && rango?.to ? `${rango.from}_${rango.to}` : fechaArchivoCaracas()
  const safeName = `Reporte_CxC_${tipo.toUpperCase()}_${rangoNombre}.pdf`
  
  if (action === 'print') {
    doc.autoPrint()
    const blob = doc.output('bloburl')
    // OP-2026-062: la pantalla ya abrió una ventana en el clic (para que el navegador
    // no la bloquee); se usa esa en vez de abrir otra y dejar la primera en blanco.
    if (printWindow && !printWindow.closed) printWindow.location.href = blob
    else window.open(blob, '_blank')
  } else {
    doc.save(safeName)
  }
}
