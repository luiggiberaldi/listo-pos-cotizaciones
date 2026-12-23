// src/components/reportes/DateRangeSelector.jsx
import IndicadorActualizando from './IndicadorActualizando'
import { useState, useMemo } from 'react'
import { Calendar } from 'lucide-react'
import { getDayRange, getWeekRange, getUltimoSabadoRange, getCorteSemanalRange, getMonthRange, getLocalISODate } from '../../utils/dateHelpers'

const PRESETS = [
  { id: 'today',     label: 'Hoy',           short: 'Hoy',       getRango: () => getDayRange(0),   getPrev: () => getDayRange(-1) },
  { id: 'yesterday', label: 'Ayer',          short: 'Ayer',      getRango: () => getDayRange(-1),  getPrev: () => getDayRange(-2) },
  { id: 'thisWeek',  label: 'Esta semana',   short: 'Semana',    getRango: () => getWeekRange(0),  getPrev: () => getWeekRange(-1) },
  { id: 'sabado',    label: 'Sábado',         short: 'Sáb',       getRango: () => getUltimoSabadoRange(0), getPrev: () => getUltimoSabadoRange(-1) },
  { id: 'commissionCut', label: 'Corte viernes–jueves', short: 'Corte', getRango: () => getCorteSemanalRange(0), getPrev: () => getCorteSemanalRange(-1) },
  { id: 'thisMonth', label: 'Este mes',      short: 'Mes',       getRango: () => getMonthRange(0), getPrev: () => getMonthRange(-1) },
  { id: 'lastMonth', label: 'Mes pasado',    short: 'Mes ant.',  getRango: () => getMonthRange(-1),getPrev: () => getMonthRange(-2) },
]

function mismoRango(a, b) {
  return a?.from === b?.from && a?.to === b?.to
}

// presetsExtra (OP-2026-114): botones propios de una pantalla que van ANTES de los comunes,
// p. ej. "Todas las deudas" en Reportes → Por cobrar. Pásalo como constante (fuera del componente).
export default function DateRangeSelector({ value, onChange, ocultarPresets, presetsExtra, envolverPresets = false, actualizando = false }) {
  const [showCustom, setShowCustom] = useState(false)
  const presetsVisibles = useMemo(
    () => [...(presetsExtra || []), ...PRESETS.filter(p => !ocultarPresets?.includes(p.id))],
    [ocultarPresets, presetsExtra]
  )
  const [activePresetId, setActivePresetId] = useState(() => {
    return presetsVisibles.find(p => mismoRango(value, p.getRango()))?.id || ''
  })

  // Estado local para los campos del rango personalizado
  const [localFrom, setLocalFrom] = useState(value?.from || '')
  const [localTo, setLocalTo] = useState(value?.to || '')

  const rangoPresetActual = presetsVisibles.find(p => mismoRango(value, p.getRango()))?.id || ''
  const presetSeleccionado = presetsVisibles.some(p => p.id === activePresetId && mismoRango(value, p.getRango()))
  const presetActivoId = presetSeleccionado ? activePresetId : rangoPresetActual
  const rangoPersonalizado = !rangoPresetActual
  const customActivo = showCustom || rangoPersonalizado

  function selectPreset(preset) {
    setShowCustom(false)
    setActivePresetId(preset.id)
    const rango = preset.getRango()
    setLocalFrom(rango.from)
    setLocalTo(rango.to)
    const prev = preset.getPrev()
    onChange({ from: rango.from, to: rango.to, ...(rango.modo ? { modo: rango.modo } : {}), prevFrom: prev.from, prevTo: prev.to })
  }

  function applyCustom() {
    if (!localFrom || !localTo) return

    let nextFrom = localFrom
    let nextTo = localTo

    // Auto-corrección: si desde > hasta, ajustamos "hasta" para que sea igual a "desde"
    const pFrom = nextFrom.split('-')
    const pTo = nextTo.split('-')
    const fromD = new Date(pFrom[0], pFrom[1] - 1, pFrom[2])
    const toD = new Date(pTo[0], pTo[1] - 1, pTo[2])

    if (fromD > toD) {
      nextTo = nextFrom
      setLocalTo(nextFrom)
    }

    // Recalcular periodo anterior con los valores corregidos
    const pFromC = nextFrom.split('-')
    const pToC = nextTo.split('-')
    const fromDC = new Date(pFromC[0], pFromC[1] - 1, pFromC[2])
    const toDC = new Date(pToC[0], pToC[1] - 1, pToC[2])
    const diff = Math.max(toDC - fromDC, 0)
    const prevTo = new Date(fromDC.getTime() - 86400000)
    const prevFrom = new Date(prevTo.getTime() - diff)

    onChange({
      from: nextFrom,
      to: nextTo,
      prevFrom: getLocalISODate(prevFrom),
      prevTo: getLocalISODate(prevTo)
    })
  }

function fmtFechaCorta(iso) {
  if (!iso || typeof iso !== 'string') return ''
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}/${m}/${y}` : iso
}

  const hayCambiosSinAplicar = customActivo && (
    localFrom !== (value?.from || '') || localTo !== (value?.to || '')
  )
  const mostrarResumenActivo = Boolean(value?.from && value?.to && value?.modo !== 'todas')

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pb-0.5">
        <Calendar size={12} className="text-slate-400 shrink-0 sm:w-3.5 sm:h-3.5" />
        {presetsVisibles.map(p => (
          <button key={p.id}
            onClick={() => selectPreset(p)}
            className={`px-3 py-1.5 min-h-[36px] sm:min-h-0 rounded-full text-xs font-semibold transition-colors border whitespace-nowrap shrink-0 ${
              presetActivoId === p.id && !showCustom
                ? 'bg-primary text-white border-primary'
                : 'bg-white text-slate-600 border-slate-200 hover:border-primary-focus'
            }`}>
            <span className="sm:hidden">{p.short}</span>
            <span className="hidden sm:inline">{p.label}</span>
          </button>
        ))}
        <button
          onClick={() => {
            setShowCustom(true)
            setActivePresetId('')
            setLocalFrom(value?.from || '')
            setLocalTo(value?.to || '')
          }}
          className={`px-3 py-1.5 min-h-[36px] sm:min-h-0 rounded-full text-xs font-semibold transition-colors border whitespace-nowrap shrink-0 ${
            customActivo
              ? 'bg-primary text-white border-primary'
              : 'bg-white text-slate-600 border-slate-200 hover:border-primary-focus'
          }`}>
          <span className="sm:hidden">Rango</span>
          <span className="hidden sm:inline">Personalizado</span>
        </button>
        <IndicadorActualizando visible={actualizando} />
      </div>
      {mostrarResumenActivo && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 pl-0.5">
          <span>
            Período activo:{' '}
            <strong className="font-bold text-slate-700">
              {value.from === value.to
                ? fmtFechaCorta(value.from)
                : `${fmtFechaCorta(value.from)} → ${fmtFechaCorta(value.to)}`}
            </strong>
          </span>
          {hayCambiosSinAplicar && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
              Sin aplicar · pulsa Aceptar
            </span>
          )}
        </div>
      )}
      {customActivo && (
        <div className="flex flex-col sm:flex-row sm:items-end gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-100 mt-2 transition-all duration-300">
          <div className="flex flex-col flex-1 min-w-0">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1 ml-1">Desde</span>
            <input type="date" value={localFrom}
              max={localTo || undefined}
              onChange={e => setLocalFrom(e.target.value)}
              className="text-[11px] sm:text-xs px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 w-full transition-all" />
          </div>
          <span className="hidden sm:inline text-[10px] text-slate-400 shrink-0 mb-2.5">→</span>
          <div className="flex flex-col flex-1 min-w-0">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1 ml-1">Hasta</span>
            <input type="date" value={localTo}
              min={localFrom || undefined}
              onChange={e => setLocalTo(e.target.value)}
              className="text-[11px] sm:text-xs px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 w-full transition-all" />
          </div>
          <button
            onClick={applyCustom}
            disabled={!localFrom || !localTo}
            className={`h-[38px] w-full sm:w-auto px-5 rounded-xl text-xs font-bold transition-all flex items-center justify-center shadow-sm ${
              localFrom && localTo
                ? hayCambiosSinAplicar
                  ? 'bg-amber-600 text-white hover:bg-amber-700 active:scale-[0.98]'
                  : 'bg-indigo-600 text-white hover:bg-indigo-700 active:scale-[0.98]'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
          >
            {hayCambiosSinAplicar ? 'Aplicar rango' : 'Aceptar'}
          </button>
        </div>
      )}
    </div>
  )
}
