// src/components/comisiones/SelectorVendedoresPdfModal.jsx
// Modal reutilizable para elegir qué vendedores incluir en el PDF de comisiones (Detallado o Resumido).
import { useEffect, useMemo, useState } from 'react'
import { X, Search, CheckSquare, Square, Download, Printer, Users } from 'lucide-react'
import { fmtUsd } from '../../utils/format'

export function esVendedorExterno(vendedor) {
  return !!vendedor?.es_externo || (vendedor?.markup_pct != null && Number(vendedor.markup_pct) > 0)
}

export default function SelectorVendedoresPdfModal({
  isOpen,
  onClose,
  vendedores = [],
  accion = 'descargar', // 'descargar' | 'imprimir'
  formato = 'detallado', // 'detallado' | 'resumido'
  tipoTasaLabel = 'Euro BCV',
  exportando = false,
  onConfirm,
}) {
  const [busqueda, setBusqueda] = useState('')
  const [seleccionados, setSeleccionados] = useState(() => new Set())

  useEffect(() => {
    if (!isOpen) return
    setBusqueda('')
    setSeleccionados(new Set(vendedores.map(v => v.id)))
  }, [isOpen, vendedores])

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    if (!q) return vendedores
    return vendedores.filter(v =>
      String(v.nombre || '').toLowerCase().includes(q) ||
      String(v.codigo || '').toLowerCase().includes(q),
    )
  }, [vendedores, busqueda])

  const totalSeleccionados = seleccionados.size
  const internosIds = useMemo(() => vendedores.filter(v => !esVendedorExterno(v)).map(v => v.id), [vendedores])
  const externosIds = useMemo(() => vendedores.filter(v => esVendedorExterno(v)).map(v => v.id), [vendedores])

  if (!isOpen) return null

  function toggleVendedor(id) {
    setSeleccionados(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function seleccionarLista(ids) {
    setSeleccionados(new Set(ids))
  }

  function handleConfirmar() {
    if (totalSeleccionados === 0 || exportando) return
    const ids = vendedores.filter(v => seleccionados.has(v.id)).map(v => v.id)
    onConfirm?.(ids)
  }

  const esImprimir = accion === 'imprimir'
  const formatoLabel = formato === 'resumido' ? 'Resumido' : 'Detallado'

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md flex flex-col max-h-[85vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
              <Users size={16} className="text-indigo-600 shrink-0" />
              Elegir vendedores para el PDF
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Formato <b className="text-slate-700">{formatoLabel}</b> · Tasa <b className="text-slate-700">{tipoTasaLabel}</b>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </div>

        {/* Atajos y búsqueda */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => seleccionarLista(vendedores.map(v => v.id))}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white border border-slate-200 text-slate-700 hover:bg-indigo-50 hover:border-indigo-200 hover:text-indigo-700 transition-colors"
            >
              Todos ({vendedores.length})
            </button>
            {internosIds.length > 0 && (
              <button
                type="button"
                onClick={() => seleccionarLista(internosIds)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white border border-slate-200 text-indigo-700 hover:bg-indigo-50 hover:border-indigo-200 transition-colors"
              >
                Internos ({internosIds.length})
              </button>
            )}
            {externosIds.length > 0 && (
              <button
                type="button"
                onClick={() => seleccionarLista(externosIds)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white border border-slate-200 text-amber-700 hover:bg-amber-50 hover:border-amber-200 transition-colors"
              >
                Externos ({externosIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => seleccionarLista([])}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white border border-slate-200 text-slate-500 hover:bg-slate-100 transition-colors"
            >
              Ninguno
            </button>
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
              placeholder="Buscar vendedor por nombre o código..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
            />
          </div>
        </div>

        {/* Lista de vendedores */}
        <div className="flex-1 overflow-y-auto px-3 py-2 divide-y divide-slate-100">
          {filtrados.length === 0 ? (
            <p className="text-center text-xs text-slate-400 py-8">No se encontraron vendedores.</p>
          ) : (
            filtrados.map(v => {
              const checked = seleccionados.has(v.id)
              const externo = esVendedorExterno(v)
              const monto = Number(v.totalUsd ?? v.totalGenerado ?? v.total ?? 0)
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => toggleVendedor(v.id)}
                  className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-left transition-colors ${
                    checked ? 'bg-indigo-50/50 hover:bg-indigo-50' : 'hover:bg-slate-50'
                  }`}
                >
                  {checked ? (
                    <CheckSquare size={17} className="text-indigo-600 shrink-0" />
                  ) : (
                    <Square size={17} className="text-slate-300 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-800 truncate">{v.nombre}</span>
                      {v.codigo && (
                        <span className="text-[10px] font-mono font-bold text-slate-400 shrink-0">#{v.codigo}</span>
                      )}
                    </div>
                    <span className={`inline-block text-[10px] font-bold mt-0.5 ${externo ? 'text-amber-600' : 'text-indigo-600'}`}>
                      {externo ? 'Externo' : 'Interno'}
                    </span>
                  </div>
                  {monto > 0 && (
                    <span className="text-xs font-mono font-bold text-slate-700 shrink-0">
                      {fmtUsd(monto)}
                    </span>
                  )}
                </button>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-3">
          <span className="text-[11px] font-bold text-slate-500">
            {totalSeleccionados} de {vendedores.length} seleccionados
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={totalSeleccionados === 0 || exportando}
              onClick={handleConfirmar}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white shadow-md transition-all active:scale-[0.98] disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg, #1B365D, #0d1f3c)' }}
            >
              {esImprimir ? <Printer size={13} /> : <Download size={13} />}
              {exportando
                ? 'Generando...'
                : `${esImprimir ? 'Imprimir' : 'Descargar'} (${totalSeleccionados})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
