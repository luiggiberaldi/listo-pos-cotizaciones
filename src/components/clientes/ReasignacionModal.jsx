// src/components/clientes/ReasignacionModal.jsx
// Modal para reasignar un cliente a otro vendedor (administración, jefe y desarrollador).
// OP-2026-113 Fase 3: motivo obligatorio (10+ letras) y, si el cliente tiene comisiones sin pagar del
// vendedor actual, se pregunta explícitamente si pasan al nuevo dueño (decisión D1). El servidor hace todo
// en una sola operación de la base (reasignar_cliente_atomico): o se completa entero, o no cambia nada.
import { useState } from 'react'
import { ArrowRightLeft, Loader2, AlertCircle, FileText, Wallet } from 'lucide-react'
import { Modal } from '../ui/Modal'
import CustomSelect from '../ui/CustomSelect'
import { useReasignarCliente, useVendedores, usePreviewReasignacion } from '../../hooks/useClientes'

const MIN_MOTIVO = 10
const usd = (n) => `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const letras = (s) => (s || '').replace(/\s/g, '').length

export default function ReasignacionModal({ cliente, isOpen, onClose }) {
  const [nuevoVendedorId, setNuevoVendedorId] = useState('')
  const [motivo, setMotivo] = useState('')
  const [moverComisiones, setMoverComisiones] = useState(null) // null = sin elegir
  const [error, setError] = useState('')
  const [resultado, setResultado] = useState(null)

  const { data: vendedores = [], isLoading: cargandoVendedores } = useVendedores()
  const reasignar = useReasignarCliente()
  const cargando = reasignar.isPending
  const preview = usePreviewReasignacion(isOpen ? cliente?.id : null, nuevoVendedorId || null)

  const opcionesVendedor = vendedores.filter(v => v.id !== cliente?.vendedor_id)
  const destinoObj = opcionesVendedor.find(v => v.id === nuevoVendedorId)
  const destinoSinComision = destinoObj?.rol === 'vendedor_sin_comision' && !destinoObj?.es_externo
  const p = preview.data
  const hayComisiones = !!(p?.disponible && p.movibles > 0)
  const noMovibles = p?.disponible ? (p.detalle || []).filter(d => !d.movible) : []
  const motivoOk = letras(motivo) >= MIN_MOTIVO
  const eleccionOk = !hayComisiones || destinoSinComision || moverComisiones !== null
  const puedeConfirmar = !!nuevoVendedorId && motivoOk && eleccionOk && !cargando && !preview.isFetching

  function handleClose() {
    if (cargando) return
    setNuevoVendedorId(''); setMotivo(''); setMoverComisiones(null); setError(''); setResultado(null)
    onClose()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    if (!nuevoVendedorId) { setError('Selecciona el vendedor destino'); return }
    if (!motivoOk) { setError(`Escribe el motivo (al menos ${MIN_MOTIVO} letras)`); return }
    if (!eleccionOk) { setError('Indica si las comisiones sin pagar pasan al nuevo dueño'); return }
    try {
      const r = await reasignar.mutateAsync({
        clienteId: cliente.id,
        nuevoVendedorId,
        motivo: motivo.trim(),
        moverComisiones: (hayComisiones && !destinoSinComision) ? moverComisiones : false,
      })
      setResultado(r || { ok: true })
    } catch (err) {
      setError(err.message ?? 'Error al reasignar. Intenta de nuevo.')
    }
  }

  if (!cliente) return null

  if (resultado) {
    const movidas = resultado.comisiones_movidas?.length || 0
    return (
      <Modal isOpen={isOpen} onClose={handleClose} title="Cliente reasignado">
        <div className="space-y-3 text-sm text-slate-700">
          <p><span className="font-semibold">{cliente.nombre}</span> ya pertenece al nuevo vendedor.</p>
          {movidas > 0
            ? <p className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-emerald-800">
                {movidas} comisión(es) sin pagar ({usd(resultado.monto_movido)}) pasaron al nuevo dueño.
              </p>
            : <p className="text-slate-500">No se movió ninguna comisión.</p>}
          {resultado.comisiones_no_movidas?.length > 0 && (
            <p className="text-xs text-slate-500">
              {resultado.comisiones_no_movidas.length} comisión(es) se quedaron con el vendedor anterior
              (pagadas, del vendedor de guardia o ya repartidas en ese despacho).
            </p>
          )}
          <button onClick={handleClose} className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-semibold">Listo</button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Reasignar cliente">

      {/* Info del cliente */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-5">
        <p className="text-sm font-semibold" style={{ color: cliente.vendedor?.color || '#92400e' }}>{cliente.nombre}</p>
        {cliente.rif_cedula && (
          <p className="text-xs text-amber-600 mt-0.5">{cliente.rif_cedula}</p>
        )}
        <p className="text-xs text-amber-600 mt-1">
          Vendedor actual: <span className="font-semibold">{cliente.vendedor?.nombre ?? '—'}</span>
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">

        {/* Selector de nuevo vendedor */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
            <ArrowRightLeft size={14} className="text-slate-400" />
            Reasignar a *
          </label>
          {cargandoVendedores
            ? <div className="h-10 bg-slate-100 rounded-xl animate-pulse" />
            : (
              <CustomSelect
                options={opcionesVendedor.map(v => ({
                  value: v.id,
                  label: v.nombre,
                  sub: v.rol === 'supervisor' ? 'Jefe de ventas' : 'Vendedor',
                }))}
                value={nuevoVendedorId}
                onChange={val => { setNuevoVendedorId(val); setMoverComisiones(null); setError('') }}
                placeholder="Seleccionar vendedor..."
                icon={ArrowRightLeft}
                disabled={cargando}
              />
            )
          }
        </div>

        {/* Motivo obligatorio */}
        <div className="space-y-1.5">
          <label htmlFor="reasig-motivo" className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
            <FileText size={14} className="text-slate-400" />
            Motivo *
          </label>
          <textarea
            id="reasig-motivo"
            value={motivo}
            onChange={e => { setMotivo(e.target.value); setError('') }}
            rows={2}
            disabled={cargando}
            placeholder="Ej: el cliente estaba mal asignado; el vendedor se retiró..."
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-sky-400/30 focus:border-sky-400 outline-none"
          />
          {!motivoOk && motivo.length > 0 && (
            <p className="text-xs text-slate-400">Faltan {MIN_MOTIVO - letras(motivo)} letra(s).</p>
          )}
        </div>

        {/* Comisiones sin pagar del vendedor actual (decisión D1) */}
        {nuevoVendedorId && preview.isFetching && (
          <div className="h-16 bg-slate-100 rounded-xl animate-pulse" />
        )}
        {nuevoVendedorId && !preview.isFetching && hayComisiones && destinoSinComision && (
          <div className="border border-slate-200 bg-slate-50 rounded-xl px-4 py-3 text-xs text-slate-600">
            <p className="flex items-start gap-2">
              <Wallet size={15} className="shrink-0 mt-0.5 text-slate-500" />
              <span>
                Este cliente tiene <strong>{p.movibles} comisión(es) sin pagar ({usd(p.monto_movible)})</strong> del vendedor actual, pero{' '}
                <strong>{destinoObj?.nombre || 'EMPRESA'}</strong> no genera comisiones: se quedarán con el vendedor anterior y nunca se transfieren.
              </span>
            </p>
          </div>
        )}
        {nuevoVendedorId && !preview.isFetching && hayComisiones && !destinoSinComision && (
          <div className="border border-sky-200 bg-sky-50 rounded-xl px-4 py-3 space-y-2.5" role="group" aria-label="Comisiones sin pagar">
            <p className="flex items-start gap-2 text-sm text-sky-900">
              <Wallet size={15} className="shrink-0 mt-0.5" />
              <span>
                Este cliente tiene <strong>{p.movibles} comisión(es) sin pagar ({usd(p.monto_movible)})</strong> del vendedor actual.
                ¿Pasarlas al nuevo dueño?
              </span>
            </p>
            <div className="flex gap-2">
              {[{ v: true, t: 'Sí, pasarlas' }, { v: false, t: 'No, se quedan' }].map(o => (
                <button
                  key={String(o.v)} type="button" disabled={cargando}
                  onClick={() => { setMoverComisiones(o.v); setError('') }}
                  aria-pressed={moverComisiones === o.v}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${moverComisiones === o.v
                    ? 'bg-sky-500 text-white border-sky-500'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                >{o.t}</button>
              ))}
            </div>
            {noMovibles.length > 0 && (
              <p className="text-xs text-sky-700">
                {noMovibles.length} comisión(es) no se pueden pasar (pagadas, del vendedor de guardia o ya repartidas en ese despacho) y se quedarán donde están.
              </p>
            )}
          </div>
        )}
        {nuevoVendedorId && !preview.isFetching && p?.disponible && !hayComisiones && (
          <p className="text-xs text-slate-500">Este cliente no tiene comisiones sin pagar del vendedor actual.</p>
        )}
        {preview.isError && (
          <p className="text-xs text-red-600">{preview.error?.message}</p>
        )}

        {/* Error */}
        {error && (
          <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            {error}
          </div>
        )}

        {/* Botones */}
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={handleClose}
            disabled={cargando}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!puedeConfirmar}
            className="flex-[2] py-2.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-semibold text-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {cargando
              ? <><Loader2 size={15} className="animate-spin" /> Reasignando...</>
              : 'Confirmar reasignación'
            }
          </button>
        </div>

      </form>
    </Modal>
  )
}
