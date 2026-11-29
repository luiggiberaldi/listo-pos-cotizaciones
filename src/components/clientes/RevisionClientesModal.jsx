// src/components/clientes/RevisionClientesModal.jsx
// OP-2026-113 Fase 7: listados de revisión para administración y jefe (solo lectura).
// Tres pestañas: comisiones a nombre de otro vendedor, posibles clientes duplicados y datos a corregir.
import { useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { useRevisionClientes } from '../../hooks/useClientes'
import { fmtUsd } from '../../utils/format'

const MOTIVO = { documento: 'mismo documento', telefono: 'mismo teléfono', nombre: 'mismo nombre', marcado: 'marcado al crearlo' }
const usd = fmtUsd

function Vacio({ texto }) {
  return <p className="py-8 text-center text-sm text-slate-500">{texto}</p>
}

function Inactivo({ activo }) {
  return activo === false ? <span className="ml-1 rounded bg-slate-200 px-1.5 text-[10px] font-bold text-slate-600">INACTIVO</span> : null
}

function TablaComisiones({ filas }) {
  if (!filas.length) return <Vacio texto="Todas las comisiones están a nombre del dueño del cliente (sin contar al vendedor de guardia del sábado)." />
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-slate-500">
        <tr><th className="py-1.5">Despacho</th><th>Cliente</th><th>Dueño actual</th><th>Comisión a nombre de</th><th>Estado</th><th className="text-right">Monto</th></tr>
      </thead>
      <tbody>
        {filas.map(f => (
          <tr key={f.comision_id} className="border-t border-slate-100">
            <td className="py-1.5 font-mono">DES-{String(f.despacho_numero).padStart(5, '0')}</td>
            <td>{f.cliente_nombre}</td>
            <td>{f.dueno_nombre || '—'}</td>
            <td className="font-semibold text-amber-700">{f.vendedor_comision_nombre || '—'}</td>
            <td>{f.estado}{f.tiene_pago ? ' · con pago' : ''}</td>
            <td className="text-right font-mono">{usd(f.monto)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Cliente({ nombre, rif, tel, vendedor, activo }) {
  return (
    <div>
      <p className="font-semibold text-slate-800">{nombre}<Inactivo activo={activo} /></p>
      <p className="text-slate-500">{[rif, tel, vendedor && `de ${vendedor}`].filter(Boolean).join(' · ')}</p>
    </div>
  )
}

function TablaDuplicados({ filas }) {
  if (!filas.length) return <Vacio texto="No hay clientes que se parezcan entre sí." />
  return (
    <ul className="divide-y divide-slate-100 text-xs">
      {filas.map(f => (
        <li key={`${f.cliente_a_id}-${f.cliente_b_id}`} className="grid grid-cols-1 gap-2 py-2 sm:grid-cols-[1fr_1fr_auto]">
          <Cliente nombre={f.cliente_a_nombre} rif={f.cliente_a_rif} tel={f.cliente_a_telefono} vendedor={f.cliente_a_vendedor} activo={f.cliente_a_activo} />
          <Cliente nombre={f.cliente_b_nombre} rif={f.cliente_b_rif} tel={f.cliente_b_telefono} vendedor={f.cliente_b_vendedor} activo={f.cliente_b_activo} />
          <div className="flex flex-wrap items-start gap-1">
            {(f.motivos || []).map(m => (
              <span key={m} className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${m === 'documento' ? 'bg-rose-100 text-rose-700' : m === 'marcado' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
                {MOTIVO[m] || m}
              </span>
            ))}
          </div>
        </li>
      ))}
    </ul>
  )
}

function TablaCorregir({ filas }) {
  if (!filas.length) return <Vacio texto="No hay datos de clientes por corregir." />
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-slate-500">
        <tr><th className="py-1.5">Cliente</th><th>Documento</th><th>Teléfono</th><th>Vendedor</th><th>Qué corregir</th></tr>
      </thead>
      <tbody>
        {filas.map(f => (
          <tr key={`${f.cliente_id}-${f.problema}`} className="border-t border-slate-100 align-top">
            <td className="py-1.5 font-semibold text-slate-800">{f.cliente_nombre}<Inactivo activo={f.activo} /></td>
            <td className="font-mono">{f.rif_cedula || '—'}</td>
            <td className="font-mono">{f.telefono || '—'}</td>
            <td>{f.vendedor_nombre || '—'}</td>
            <td className={f.problema === 'telefono_trabajador' ? 'text-rose-700' : 'text-amber-700'}>{f.detalle}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function RevisionClientesModal({ isOpen, onClose }) {
  const [pestana, setPestana] = useState('comisiones')
  const { data, isLoading, isFetching, error, refetch } = useRevisionClientes(isOpen)
  const r = data?.resumen
  const pestanas = [
    { id: 'comisiones', label: 'Comisiones de otro vendedor', n: r?.comisiones },
    { id: 'duplicados', label: 'Posibles duplicados', n: r?.duplicados },
    { id: 'corregir', label: 'Datos a corregir', n: r ? r.tipo_cruzado + r.telefono_trabajador : undefined },
  ]
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Revisión de clientes" className="sm:max-w-5xl">
      <div className="space-y-3" data-testid="revision-clientes">
        <p className="text-xs text-slate-500">
          Listados para revisar y corregir a mano. Esta ventana no cambia nada.
          {r && (
            <> Comisiones a nombre de otro vendedor: <b>{r.comisiones}</b> ({usd(r.comisiones_monto)}). Tipo cruzado con el documento: <b>{r.tipo_cruzado}</b>. Teléfono de un trabajador: <b>{r.telefono_trabajador}</b>.</>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {pestanas.map(p => (
            <button key={p.id} type="button" onClick={() => setPestana(p.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${pestana === p.id ? 'bg-primary text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              {p.label}{p.n !== undefined && <span className="ml-1.5 opacity-80">({p.n})</span>}
            </button>
          ))}
          <button type="button" onClick={() => refetch()} disabled={isFetching}
            className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-50">
            <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} /> Actualizar
          </button>
        </div>
        <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200 p-3">
          {error ? (
            <p className="py-6 text-center text-sm text-rose-600">{error.message}</p>
          ) : isLoading || !data ? (
            // Sin datos todavía (cargando o ventana cerrada): nunca leer las listas (falla N51).
            <div className="flex justify-center py-10"><Loader2 className="animate-spin text-slate-400" /></div>
          ) : pestana === 'comisiones' ? <TablaComisiones filas={data.comisiones} />
            : pestana === 'duplicados' ? <TablaDuplicados filas={data.duplicados} />
            : <TablaCorregir filas={data.corregir} />}
        </div>
      </div>
    </Modal>
  )
}
