// src/components/clientes/CuarentenaClientesModal.jsx
// OP-2026-137: Bandeja de clientes en cuarentena (mismo número de documento, distinto prefijo).
// Solo visible y operable para Administración y Jefe. Dos acciones: Activar o Descartar.
import { useState } from 'react'
import { CheckCircle2, Trash2, Loader2, RefreshCw, ShieldAlert, Clock, UserCheck, Phone, FileText, MapPin } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { showToast } from '../ui/Toast'
import { useCuarentenaClientes, useResolverCuarentenaCliente } from '../../hooks/useClientes'
import { fmtUsd } from '../../utils/format'

function fmtFechaVE(iso) {
  if (!iso) return 'Sin fecha'
  try {
    return new Intl.DateTimeFormat('es-VE', {
      timeZone: 'America/Caracas',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function normTel(t) {
  const d = String(t || '').replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : d
}

function normTxt(s) {
  return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function resumenCoincidencias(existente, nuevo) {
  if (!existente || !nuevo) return null
  const pistas = ['mismo número de documento (otra letra)']
  const mismoNombre = normTxt(existente.nombre) && normTxt(existente.nombre) === normTxt(nuevo.nombre)
  const mismoTel = normTel(existente.telefono) && normTel(existente.telefono) === normTel(nuevo.telefono)
  const mismoDueno = existente.vendedor?.id && nuevo.vendedor?.id && existente.vendedor.id === nuevo.vendedor.id

  if (mismoNombre) pistas.push('mismo nombre')
  if (mismoTel) pistas.push('mismo teléfono')

  return {
    texto: pistas.join(' · '),
    mismoNombre,
    mismoTel,
    mismoDueno,
    distintoDueno: existente.vendedor?.nombre && nuevo.vendedor?.nombre && !mismoDueno,
  }
}

function FichaResumen({ esExistente, cliente, pistas }) {
  if (!cliente) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
        <p className="font-bold text-slate-700">1.º Creado (cliente existente)</p>
        <p className="mt-1">El cliente de referencia ya no existe en el sistema.</p>
      </div>
    )
  }

  const saldo = Number(cliente.saldo_pendiente || 0)
  const colorVendedor = cliente.vendedor?.color || (esExistente ? '#1B365D' : '#d97706')
  const nombreVendedor = cliente.vendedor?.nombre || 'Sin vendedor asignado'
  const registradoPor = cliente.creado_por_nombre || nombreVendedor
  const ubicacion = [cliente.ciudad, cliente.estado].filter(Boolean).join(', ')

  return (
    <div
      className={`rounded-xl border p-4 text-xs flex flex-col gap-2.5 ${
        esExistente
          ? 'border-slate-300 bg-white shadow-sm'
          : 'border-amber-300 bg-amber-50/40 shadow-sm'
      }`}
    >
      {/* Encabezado de orden cronológico */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold whitespace-nowrap ${
            esExistente
              ? 'bg-slate-800 text-white'
              : 'bg-amber-500 text-white'
          }`}
        >
          {esExistente ? '1.º Creado · Más antiguo' : '2.º Nuevo · En espera'}
        </span>
        {cliente.activo === false && (
          <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700 whitespace-nowrap">
            DESACTIVADO
          </span>
        )}
      </div>

      {/* Bloque destacado de DUEÑO (fácil de detectar de un vistazo) */}
      <div
        className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2"
        style={{
          borderColor: `${colorVendedor}40`,
          backgroundColor: `${colorVendedor}12`,
        }}
      >
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {esExistente ? 'Dueño actual' : 'Solicitado para'}
          </p>
          <p className="text-sm font-black truncate" style={{ color: colorVendedor }}>
            {nombreVendedor}
          </p>
        </div>
        <UserCheck size={18} style={{ color: colorVendedor }} className="shrink-0" />
      </div>

      {/* Fecha y quién lo registró */}
      <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-2 space-y-1 text-[11px] text-slate-600">
        <div className="flex items-center gap-1.5">
          <Clock size={12} className="shrink-0 text-slate-400" />
          <span>
            <strong className="text-slate-700">Creado:</strong> {fmtFechaVE(cliente.creado_en)}
          </span>
        </div>
        <div className="pl-[18px]">
          <strong className="text-slate-700">Registrado por:</strong> {registradoPor}
        </div>
      </div>

      {/* Datos del cliente con resaltado de diferencias */}
      <div className="space-y-1.5 pt-0.5">
        <p className="text-sm font-bold text-slate-900 break-words leading-snug">
          {cliente.nombre}
          {pistas?.mismoNombre && (
            <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 align-middle">
              igual
            </span>
          )}
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-md bg-amber-100/80 border border-amber-200 px-2 py-1 font-mono text-xs font-bold text-slate-900">
            <FileText size={12} className="text-amber-700 shrink-0" />
            {cliente.rif_cedula || 'Sin documento'}
          </div>
          {cliente.codigo_cliente && (
            <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-1 font-mono text-[11px] font-bold text-slate-600">
              #{cliente.codigo_cliente}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-slate-700">
          <Phone size={12} className="text-slate-400 shrink-0" />
          <span>{cliente.telefono || 'Sin teléfono'}</span>
          {pistas?.mismoTel && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
              igual
            </span>
          )}
        </div>

        {ubicacion && (
          <div className="flex items-center gap-1.5 text-slate-500">
            <MapPin size={12} className="text-slate-400 shrink-0" />
            <span>{ubicacion}</span>
          </div>
        )}
      </div>

      {/* Historial del cliente existente */}
      {esExistente && (
        <div className="mt-auto pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
            {cliente.total_despachos > 0 || cliente.total_cotizaciones > 0
              ? `${cliente.total_despachos || 0} desp. · ${cliente.total_cotizaciones || 0} cot.`
              : 'Sin ventas aún'}
          </span>
          {saldo > 0 && (
            <span className="rounded-md bg-rose-50 border border-rose-200 px-2 py-0.5 font-bold text-rose-700">
              Debe {fmtUsd(saldo)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

export default function CuarentenaClientesModal({ isOpen, onClose }) {
  const { data, isLoading, isError, error, refetch, isFetching } = useCuarentenaClientes(isOpen)
  const resolver = useResolverCuarentenaCliente()
  const [notas, setNotas] = useState({})
  const [procesandoId, setProcesandoId] = useState(null)
  const [confirmando, setConfirmando] = useState(null) // { clienteId, accion: 'aprobar' | 'descartar' }

  const items = data?.items || []

  async function decidir(clienteId, nombre, accion) {
    setProcesandoId(clienteId)
    try {
      await resolver.mutateAsync({
        clienteId,
        accion,
        motivo: notas[clienteId] || '',
      })
      showToast(
        accion === 'aprobar'
          ? `"${nombre}" aprobado y activado. Se avisó al vendedor.`
          : `"${nombre}" descartado por duplicado. Se avisó al vendedor.`,
        accion === 'aprobar' ? 'success' : 'warning'
      )
      setConfirmando(null)
    } catch (err) {
      showToast(err.message || 'No se pudo completar la acción', 'error')
    } finally {
      setProcesandoId(null)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Clientes por revisar (posibles duplicados)"
      className="sm:max-w-3xl"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={16} className="shrink-0 text-amber-600 mt-0.5" />
            <span>
              Estos clientes tienen el <strong>mismo número de documento</strong> que otro cliente, pero con <strong>otra letra</strong> (ej. V vs. J). Nacieron desactivados hasta que decidas quién es el dueño real.
            </span>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw size={12} className={isFetching ? 'animate-spin' : ''} />
            Actualizar
          </button>
        </div>

        {isLoading && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 size={18} className="animate-spin" />
            Cargando clientes pendientes...
          </div>
        )}

        {isError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error?.message || 'No se pudo cargar la lista.'}
          </div>
        )}

        {!isLoading && !isError && items.length === 0 && (
          <div className="py-10 text-center text-sm text-slate-500">
            No hay clientes esperando revisión. Todo está al día.
          </div>
        )}

        {!isLoading && !isError && items.length > 0 && (
          <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
            {items.map(({ nuevo, existente }) => {
              const ocupado = procesandoId === nuevo.id
              const pistas = resumenCoincidencias(existente, nuevo)
              return (
                <div
                  key={nuevo.id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3"
                  data-testid={`cuarentena-item-${nuevo.id}`}
                >
                  {/* Franja de pistas automáticas */}
                  {pistas && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs">
                      <span className="text-slate-700">
                        <strong className="text-slate-900">Coincidencias:</strong> {pistas.texto}
                      </span>
                      {pistas.distintoDueno && (
                        <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800 whitespace-nowrap">
                          Distinto vendedor
                        </span>
                      )}
                      {pistas.mismoDueno && (
                        <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800 whitespace-nowrap">
                          Mismo vendedor
                        </span>
                      )}
                    </div>
                  )}

                  {/* Comparación lado a lado */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <FichaResumen esExistente={true} cliente={existente} pistas={pistas} />
                    <FichaResumen esExistente={false} cliente={nuevo} pistas={pistas} />
                  </div>

                  {/* Nota opcional + 2 botones con confirmación antes de ejecutar */}
                  <div className="space-y-2.5 pt-1">
                    <input
                      type="text"
                      value={notas[nuevo.id] || ''}
                      onChange={e => setNotas(prev => ({ ...prev, [nuevo.id]: e.target.value }))}
                      placeholder="Nota opcional para el vendedor (ej. el cliente ya pertenece a Luis)..."
                      disabled={ocupado}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
                    />
                    {confirmando?.clienteId === nuevo.id ? (
                      <div
                        className={`rounded-xl border p-3 space-y-2.5 text-xs ${
                          confirmando.accion === 'aprobar'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                            : 'border-rose-300 bg-rose-50 text-rose-950'
                        }`}
                      >
                        <p className="font-semibold leading-snug">
                          {confirmando.accion === 'aprobar'
                            ? `¿Confirmas ACTIVAR a "${nuevo.nombre}" (${nuevo.rif_cedula || 'sin doc.'}) como cliente independiente? Se le enviará aviso al vendedor.`
                            : `¿Confirmas DESCARTAR y eliminar el borrador "${nuevo.nombre}" (${nuevo.rif_cedula || 'sin doc.'})? El cliente existente "${existente?.nombre || 'original'}" quedará intacto y se le enviará aviso al vendedor.`}
                        </p>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => setConfirmando(null)}
                            className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => decidir(nuevo.id, nuevo.nombre, confirmando.accion)}
                            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50 ${
                              confirmando.accion === 'aprobar'
                                ? 'bg-emerald-600 hover:bg-emerald-700'
                                : 'bg-rose-600 hover:bg-rose-700'
                            }`}
                          >
                            {ocupado && <Loader2 size={14} className="animate-spin" />}
                            {confirmando.accion === 'aprobar' ? 'Sí, confirmar y activar' : 'Sí, confirmar y descartar'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => setConfirmando({ clienteId: nuevo.id, accion: 'descartar' })}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-600 hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <Trash2 size={14} />
                          Sí es duplicado · Descartar borrador
                        </button>
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => setConfirmando({ clienteId: nuevo.id, accion: 'aprobar' })}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <CheckCircle2 size={14} />
                          No es duplicado · Activar cliente
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
