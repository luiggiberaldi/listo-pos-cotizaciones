// src/views/ClientesView.jsx
// Vista principal del módulo de Clientes
// — Vendedor: ve y gestiona sus propios clientes
// — Supervisor: ve todos los clientes · Reasignar: solo administración/jefe/desarrollador
import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Users, Plus, Search, RefreshCw, X, Filter, ChevronDown, Check, AlertCircle, Trash2, UserCheck, FileText, Printer, Handshake, DollarSign, ClipboardList } from 'lucide-react'
import useAuthStore from '../store/useAuthStore'
import { useClientes, useVendedores, useBorrarCliente, useActivarCliente, useCuarentenaClientes } from '../hooks/useClientes'
import { filtrarClientes, resumenFiltrosClientes } from '../utils/clientesListado'
import { limpiarVistaListaGuardada } from '../utils/vistaCuadricula'
import { useConfigNegocio } from '../hooks/useConfigNegocio'
import ClienteCard       from '../components/clientes/ClienteCard'
import ClienteForm       from '../components/clientes/ClienteForm'
import ReasignacionModal from '../components/clientes/ReasignacionModal'
import FichaClienteModal from '../components/clientes/FichaClienteModal'
import PromocionPersonalModal from '../components/clientes/PromocionPersonalModal'
import RevisionClientesModal from '../components/clientes/RevisionClientesModal'
import CuarentenaClientesModal from '../components/clientes/CuarentenaClientesModal'
import { Modal }         from '../components/ui/Modal'
import ConfirmModal      from '../components/ui/ConfirmModal'
import EmptyState        from '../components/ui/EmptyState'
import Skeleton          from '../components/ui/Skeleton'
import Pagination        from '../components/ui/Pagination'
import PageHeader        from '../components/ui/PageHeader'
import ToggleVistaPersonal from '../components/ui/ToggleVistaPersonal'

const ITEMS_POR_PAGINA = 12

// ─── Dropdown custom (reemplaza <select> nativo) ────────────────────────────
function Dropdown({ value, onChange, placeholder, options }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    function handleClick(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const selected = options.find(o => o.value === value)

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={`flex items-center gap-2 text-sm font-semibold border rounded-xl pl-3 pr-2.5 py-2 cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-primary-focus focus:border-primary ${
          value ? 'bg-primary-light border-primary/30 text-primary' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
        }`}
      >
        <span>{selected ? selected.label : placeholder}</span>
        <ChevronDown size={14} className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute z-50 mt-1.5 min-w-[180px] bg-white border border-slate-200 rounded-xl shadow-lg shadow-slate-200/50 py-1 overflow-hidden animate-in fade-in slide-in-from-top-1 duration-150">
          <button
            type="button"
            onClick={() => { onChange(''); setOpen(false) }}
            className={`w-full flex items-center gap-2 text-left text-sm px-3 py-2 transition-colors ${
              !value ? 'bg-primary-light text-primary font-semibold' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            {!value && <Check size={14} className="text-primary" />}
            <span className={!value ? '' : 'pl-[22px]'}>{placeholder}</span>
          </button>
          {options.map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => { onChange(opt.value); setOpen(false) }}
              className={`w-full flex items-center gap-2 text-left text-sm px-3 py-2 transition-colors ${
                value === opt.value ? 'bg-primary-light text-primary font-semibold' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {value === opt.value && <Check size={14} className="text-primary" />}
              <span className={value === opt.value ? '' : 'pl-[22px]'}>{opt.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Skeleton de carga ────────────────────────────────────────────────────────
function SkeletonClientes() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <Skeleton className="h-5 w-3/4 rounded-lg" />
          <Skeleton className="h-3.5 w-1/2 rounded-lg" />
          <Skeleton className="h-3.5 w-2/3 rounded-lg" />
        </div>
      ))}
    </div>
  )
}

// ─── Vista principal ──────────────────────────────────────────────────────────
export default function ClientesView() {
  const perfil = useAuthStore(useCallback(s => s.perfil, []))
  const navigate = useNavigate()
  const esSupervisor = (perfil?.rol === 'supervisor' || perfil?.rol === 'jefe')
  const esAdministracion = perfil?.rol === 'administracion'
  const esAdminOJefe = perfil?.rol === 'administracion' || perfil?.rol === 'jefe'
  const esDesarrollador = perfil?.rol === 'desarrollador'
  const esExterno = ['vendedor', 'vendedor_sin_comision'].includes(perfil?.rol) && Number(perfil?.markup_pct || 0) > 0
  const mostrarToggle = !esExterno && (esSupervisor || esDesarrollador || ['vendedor', 'vendedor_sin_comision'].includes(perfil?.rol))
  const puedePromover = ['administracion', 'jefe', 'desarrollador'].includes(perfil?.rol)

  // Búsqueda y filtros
  const [busqueda, setBusqueda] = useState('')
  const [textoBusqueda, setTextoBusqueda] = useState('')
  const [filtroTipo, setFiltroTipo]         = useState('')
  const [filtroVendedor, setFiltroVendedor] = useState('')
  const [filtroConDeuda, setFiltroConDeuda] = useState(false)
  const [filtroConPrestamo, setFiltroConPrestamo] = useState(false)
  const [filtroSaldoFavor, setFiltroSaldoFavor] = useState(false)
  const [filtroEstado, setFiltroEstado]     = useState('activos')
  const [verTodos, setVerTodos] = useState(false)
  const [pagina, setPagina] = useState(1)

  useEffect(() => {
    limpiarVistaListaGuardada('clientes_vista', perfil?.cuenta_id)
  }, [perfil?.cuenta_id])

  // Estados de modales
  const [modalFormOpen,    setModalFormOpen]    = useState(false)
  const [clienteEditando,  setClienteEditando]  = useState(null)
  const [clienteReasig,    setClienteReasig]    = useState(null)
  const [modalReasigOpen,  setModalReasigOpen]  = useState(false)
  const [revisionOpen, setRevisionOpen] = useState(false)   // OP-2026-113 Fase 7
  const [cuarentenaOpen, setCuarentenaOpen] = useState(false) // OP-2026-137 (solo admin y jefe)

  const [clienteFicha,     setClienteFicha]     = useState(null)
  const [fichaOpen,        setFichaOpen]        = useState(false)

  const [clienteBorrando,  setClienteBorrando]  = useState(null)
  const [confirmBorrarOpen, setConfirmBorrarOpen] = useState(false)

  const [clientePromocion, setClientePromocion] = useState(null)
  const [modalPromocionOpen, setModalPromocionOpen] = useState(false)

  // Data + mutations
  // La búsqueda se hace en pantalla (buscarClientes) sobre la lista ya cargada:
  // no se vuelve a pedir la lista completa al servidor en cada búsqueda.
  const { data: clientes = [], isLoading, isFetching, isError, refetch } = useClientes()
  const { data: cuarentenaData } = useCuarentenaClientes(esAdminOJefe)
  const totalCuarentena = cuarentenaData?.total || 0
  const { data: vendedores = [] } = useVendedores()
  const borrarCliente = useBorrarCliente()
  const activarCliente = useActivarCliente()
  const { data: config = {} } = useConfigNegocio()
  const [exportandoPDF, setExportandoPDF] = useState(false)
  const [imprimiendoPDF, setImprimiendoPDF] = useState(false)

  const opcionesFiltro = useMemo(() => ({
    esPersonal: false,
    mostrarToggle,
    verTodos,
    perfilId: perfil?.id,
    busqueda,
    filtroTipo,
    filtroVendedor,
    filtroConDeuda,
    filtroConPrestamo,
    filtroSaldoFavor,
    filtroEstado,
  }), [mostrarToggle, verTodos, perfil?.id, busqueda, filtroTipo, filtroVendedor, filtroConDeuda, filtroConPrestamo, filtroSaldoFavor, filtroEstado])

  async function exportarClientesPDF(accion = 'download') {
    if (accion === 'print') setImprimiendoPDF(true)
    else setExportandoPDF(true)
    try {
      let listaBase = clientes
      try {
        const fresh = await refetch()
        if (Array.isArray(fresh?.data)) listaBase = fresh.data
      } catch {
        // En modo offline se exporta con la lista ya cargada en pantalla
      }
      const itemsExport = filtrarClientes(listaBase, opcionesFiltro)
      const filtroResumen = resumenFiltrosClientes({ ...opcionesFiltro, vendedores, esExterno })
      const { generarClientesPDF } = await import('../services/pdf/clientesPDF')
      await generarClientesPDF({ items: itemsExport, config, action: accion, filtroResumen })
    } catch (err) {
      import('../components/ui/Toast').then(({ showToast }) =>
        showToast('Error al generar el PDF: ' + err.message, 'error')
      )
    } finally {
      setExportandoPDF(false)
      setImprimiendoPDF(false)
    }
  }

  // Filtrado local y ordenamiento (clientes con deuda o préstamos activos primero)
  const clientesFiltrados = useMemo(
    () => filtrarClientes(clientes, opcionesFiltro),
    [clientes, opcionesFiltro]
  )

  const hayFiltros = filtroTipo || filtroVendedor || filtroConDeuda || filtroConPrestamo || filtroSaldoFavor || filtroEstado !== 'activos'

  function limpiarFiltros() {
    setFiltroTipo('')
    setFiltroVendedor('')
    setFiltroConDeuda(false)
    setFiltroConPrestamo(false)
    setFiltroSaldoFavor(false)
    setFiltroEstado('activos')
    setPagina(1)
  }

  // Paginación (sobre clientes filtrados)
  const totalPaginas = Math.max(1, Math.ceil(clientesFiltrados.length / ITEMS_POR_PAGINA))
  const clientesPaginados = useMemo(() => {
    const inicio = (pagina - 1) * ITEMS_POR_PAGINA
    return clientesFiltrados.slice(inicio, inicio + ITEMS_POR_PAGINA)
  }, [clientesFiltrados, pagina])

  // Debounce: actualizar búsqueda real 300ms después de dejar de teclear
  useEffect(() => {
    const timer = setTimeout(() => {
      setBusqueda(textoBusqueda)
      setPagina(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [textoBusqueda])

  // ── Handlers ────────────────────────────────────────────────────────────────
  function limpiarBusqueda() {
    setTextoBusqueda('')
    setBusqueda('')
    setPagina(1)
  }

  function abrirCrear() {
    setClienteEditando(null)
    setModalFormOpen(true)
  }

  function abrirEditar(cliente) {
    setClienteEditando(cliente)
    setModalFormOpen(true)
  }

  function abrirReasignar(cliente) {
    setClienteReasig(cliente)
    setModalReasigOpen(true)
  }

  function abrirFicha(cliente) {
    setClienteFicha(cliente)
    setFichaOpen(true)
  }

  function abrirPromocionPersonal(cliente) {
    setClientePromocion(cliente)
    setModalPromocionOpen(true)
  }

  function cotizarCliente(cliente) {
    navigate(`/cotizaciones?nueva=1&cliente=${cliente.id}`)
  }

  function abrirBorrar(cliente) {
    setClienteBorrando(cliente)
    setConfirmBorrarOpen(true)
  }

  async function handleBorrar() {
    if (!clienteBorrando) return
    try {
      const result = await borrarCliente.mutateAsync(clienteBorrando.id)
      if (result.accion === 'eliminado') {
        // showToast is not in scope here — the hook's onSuccess handles cache, toast from component
        import('../components/ui/Toast').then(({ showToast }) =>
          showToast(`"${result.nombre}" eliminado permanentemente`, 'success')
        )
      } else {
        import('../components/ui/Toast').then(({ showToast }) =>
          showToast(`"${result.nombre}" desactivado (tiene historial)`, 'warning')
        )
      }
    } catch (err) {
      import('../components/ui/Toast').then(({ showToast }) =>
        showToast(err.message, 'error')
      )
    } finally {
      setConfirmBorrarOpen(false)
      setClienteBorrando(null)
    }
  }

  async function handleActivar(cliente) {
    try {
      await activarCliente.mutateAsync(cliente.id)
      import('../components/ui/Toast').then(({ showToast }) =>
        showToast(`"${cliente.nombre}" activado con éxito`, 'success')
      )
    } catch (err) {
      import('../components/ui/Toast').then(({ showToast }) =>
        showToast(err.message, 'error')
      )
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="p-3 sm:p-4 md:p-5 lg:p-6 space-y-3 sm:space-y-4 md:space-y-5">

      {/* ── Encabezado ─────────────────────────────────────────────────────── */}
      <PageHeader
        icon={Users}
        title="Clientes"
        subtitle={isLoading ? 'Cargando...' : `${clientesFiltrados.length} cliente${clientesFiltrados.length !== 1 ? 's' : ''}`}
        action={
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {esAdminOJefe && (
              <button
                onClick={() => setCuarentenaOpen(true)}
                data-testid="abrir-cuarentena-clientes"
                aria-label={totalCuarentena > 0 ? `Por revisar, ${totalCuarentena} pendientes` : 'Por revisar'}
                className={`relative flex items-center gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm px-3.5 py-2 sm:px-4 sm:py-2.5 min-h-[40px] rounded-xl transition-all active:scale-[0.98] whitespace-nowrap border ${
                  totalCuarentena > 0
                    ? 'bg-white hover:bg-rose-50/60 text-slate-800 border-rose-200 shadow-sm'
                    : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-200 shadow-xs'
                }`}
              >
                <AlertCircle size={15} className={totalCuarentena > 0 ? 'text-rose-600' : 'text-slate-400'} />
                Por revisar
                {totalCuarentena > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 inline-flex items-center justify-center min-w-[20px] h-5 rounded-full bg-rose-600 text-white px-1.5 text-[11px] font-black leading-none ring-2 ring-white shadow-sm">
                    {totalCuarentena > 99 ? '99+' : totalCuarentena}
                  </span>
                )}
              </button>
            )}
            {esDesarrollador && (   /* OP-2026-113: Revisión solo para el desarrollador (pedido del dueño, 2026-11-30) */
              <>
                <button
                  onClick={() => setRevisionOpen(true)}
                  data-testid="abrir-revision-clientes"
                  className="flex items-center gap-1.5 sm:gap-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs sm:text-sm px-3 py-2 sm:px-4 sm:py-2.5 min-h-9 rounded-xl transition-all shadow-lg active:scale-[0.98] whitespace-nowrap"
                >
                  <ClipboardList size={15} />
                  Revisión
                </button>
                <button 
                  onClick={() => exportarClientesPDF('print')} 
                  disabled={imprimiendoPDF || exportandoPDF || isLoading || isFetching || clientesFiltrados.length === 0}
                  className="flex items-center gap-1.5 sm:gap-2 bg-slate-700 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm px-3 py-2 sm:px-4 sm:py-2.5 min-h-9 rounded-xl transition-all shadow-lg active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                >
                  <Printer size={15} />
                  {imprimiendoPDF ? 'Imprimiendo...' : 'Imprimir'}
                </button>
                <button 
                  onClick={() => exportarClientesPDF('download')} 
                  disabled={imprimiendoPDF || exportandoPDF || isLoading || isFetching || clientesFiltrados.length === 0}
                  className="flex items-center gap-1.5 sm:gap-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs sm:text-sm px-3 py-2 sm:px-4 sm:py-2.5 min-h-9 rounded-xl transition-all shadow-lg active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                >
                  <FileText size={15} />
                  {exportandoPDF ? 'Generando...' : 'Descargar PDF'}
                </button>
              </>
            )}
            {!esAdministracion && (
              <button onClick={abrirCrear} className="flex items-center gap-1.5 sm:gap-2 text-white font-bold text-xs sm:text-sm px-3 py-2 sm:px-4 sm:py-2.5 min-h-9 rounded-xl transition-all shadow-lg active:scale-[0.98] whitespace-nowrap"
                style={{ background: 'linear-gradient(135deg, #1B365D, #B8860B)' }}>
                <Plus size={15} />Nuevo cliente
              </button>
            )}
          </div>
        }
      />

      {/* ── Barra de búsqueda ──────────────────────────────────────────────── */}
      <form onSubmit={e => { e.preventDefault(); setBusqueda(textoBusqueda); setPagina(1) }} className="flex gap-2">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={textoBusqueda}
            onChange={e => setTextoBusqueda(e.target.value)}
            placeholder="Buscar por nombre, código o RIF..."
            className="w-full pl-9 pr-9 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-focus focus:border-primary placeholder:text-slate-400"
          />
          {textoBusqueda && (
            <button
              type="button"
              onClick={limpiarBusqueda}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          title="Actualizar lista"
          className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition-colors"
        >
          <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
        </button>
      </form>

      {/* Chip de búsqueda activa */}
      {busqueda && (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary-light text-primary text-xs font-semibold border border-primary/20">
            Buscando: "{busqueda}"
            <button onClick={limpiarBusqueda} className="hover:text-primary/70 transition-colors">
              <X size={12} />
            </button>
          </span>
        </div>
      )}

      {/* ── Filtros ──────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400 uppercase tracking-wider">
          <Filter size={13} />
          Filtros:
        </div>

        {/* Toggle Mis datos / Todos — solo supervisor/dev */}
        {mostrarToggle && (
          <ToggleVistaPersonal value={verTodos} onChange={v => { setVerTodos(v); setFiltroVendedor(''); setPagina(1) }} />
        )}

        {/* Tipo */}
        <Dropdown
          value={filtroTipo}
          onChange={v => { setFiltroTipo(v); setPagina(1) }}
          placeholder="Todos los tipos"
          options={[
            { value: 'natural', label: 'Natural' },
            { value: 'juridico', label: 'Jurídico' },
          ]}
        />

        {/* Estado */}
        <Dropdown
          value={filtroEstado}
          onChange={v => { setFiltroEstado(v); setPagina(1) }}
          placeholder="Todos los estados"
          options={[
            { value: 'activos', label: 'Solo activos' },
            { value: 'desactivados', label: 'Solo desactivados' },
          ]}
        />

        {/* Vendedor — solo visible cuando "Todos" está activo o para admin */}
        {(!mostrarToggle || verTodos) && !esExterno && (
          <Dropdown
            value={filtroVendedor}
            onChange={v => { setFiltroVendedor(v); setPagina(1) }}
            placeholder="Todos los vendedores"
            options={vendedores.map(v => ({ value: v.id, label: v.nombre }))}
          />
        )}

        {/* Con deuda */}
        <button
          onClick={() => {
            setFiltroConDeuda(v => {
              const next = !v;
              if (next) {
                setFiltroConPrestamo(false);
                setFiltroSaldoFavor(false);
              }
              return next;
            });
            setPagina(1);
          }}
          className={`flex items-center gap-1.5 text-xs font-bold rounded-xl px-3 py-2.5 transition-all min-h-[44px] border ${
            filtroConDeuda
              ? 'bg-red-500 text-white border-red-500 shadow-sm'
              : 'bg-white text-slate-600 border-slate-200 hover:border-red-300 hover:text-red-600'
          }`}
        >
          <AlertCircle size={12} />
          Con deuda
        </button>

        {/* Con préstamo */}
        <button
          onClick={() => {
            setFiltroConPrestamo(v => {
              const next = !v;
              if (next) {
                setFiltroConDeuda(false);
                setFiltroSaldoFavor(false);
              }
              return next;
            });
            setPagina(1);
          }}
          className={`flex items-center gap-1.5 text-xs font-bold rounded-xl px-3 py-2.5 transition-all min-h-[44px] border ${
            filtroConPrestamo
              ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
              : 'bg-white text-slate-600 border-slate-200 hover:border-amber-300 hover:text-amber-600'
          }`}
        >
          <Handshake size={12} />
          Con préstamo
        </button>

        {/* Saldo a Favor */}
        <button
          onClick={() => {
            setFiltroSaldoFavor(v => {
              const next = !v;
              if (next) {
                setFiltroConDeuda(false);
                setFiltroConPrestamo(false);
              }
              return next;
            });
            setPagina(1);
          }}
          className={`flex items-center gap-1.5 text-xs font-bold rounded-xl px-3 py-2.5 transition-all min-h-[44px] border ${
            filtroSaldoFavor
              ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm'
              : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-600'
          }`}
        >
          <DollarSign size={12} />
          Saldo a Favor
        </button>

        {/* Limpiar filtros */}
        {hayFiltros && (
          <button
            onClick={limpiarFiltros}
            className="flex items-center gap-1.5 text-xs font-bold text-red-500 hover:text-white border border-red-200 hover:border-red-500 rounded-xl px-3 py-2.5 bg-red-50 hover:bg-red-500 transition-all min-h-[44px]"
          >
            <X size={12} />
            Limpiar
          </button>
        )}
      </div>

      {/* ── Contenido principal ────────────────────────────────────────────── */}
      {isLoading ? (
        <SkeletonClientes />
      ) : isError ? (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center text-red-700">
          <p className="font-semibold">Error al cargar los clientes</p>
          <button
            onClick={() => refetch()}
            className="mt-3 text-sm underline text-red-600 hover:text-red-800"
          >
            Intentar de nuevo
          </button>
        </div>
      ) : clientes.length === 0 ? (
        <EmptyState
          icon={Users}
          title={busqueda ? 'Sin resultados' : 'No hay clientes aún'}
          description={
            busqueda
              ? `No se encontraron clientes con "${busqueda}".`
              : esAdministracion ? 'No hay clientes registrados.' : 'Crea tu primer cliente con el botón "Nuevo cliente".'
          }
          actionLabel={busqueda ? 'Limpiar búsqueda' : !esAdministracion ? 'Nuevo cliente' : undefined}
          onAction={busqueda ? limpiarBusqueda : !esAdministracion ? abrirCrear : undefined}
        />
      ) : clientesFiltrados.length === 0 ? (
        <EmptyState
          icon={Filter}
          title="Sin resultados"
          description="No hay clientes que coincidan con los filtros aplicados."
          actionLabel="Limpiar filtros"
          onAction={limpiarFiltros}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3">
          {clientesPaginados.map(cliente => (
            <ClienteCard
              key={cliente.id}
              cliente={cliente}
              onEditar={abrirEditar}
              onReasignar={abrirReasignar}
              onCotizar={cotizarCliente}
              onVerFicha={abrirFicha}
              onBorrar={abrirBorrar}
              onActivar={handleActivar}
              onPromoverPersonal={puedePromover ? abrirPromocionPersonal : null}
            />
          ))}
        </div>
      )}

      {/* ── Paginación ───────────────────────────────────────────────────────── */}
      {!isLoading && clientesFiltrados.length > ITEMS_POR_PAGINA && (
        <Pagination
          paginaActual={pagina}
          totalPaginas={totalPaginas}
          onCambiarPagina={setPagina}
        />
      )}

      {/* ── Modal: Crear / Editar cliente ──────────────────────────────────── */}
      <Modal
        isOpen={modalFormOpen}
        onClose={() => setModalFormOpen(false)}
        title={clienteEditando ? 'Editar cliente' : 'Nuevo cliente'}
      >
        <ClienteForm
          cliente={clienteEditando}
          onSuccess={() => setModalFormOpen(false)}
          onCancel={() => setModalFormOpen(false)}
        />
      </Modal>

      {/* ── Modal: Reasignar (solo administración/jefe/desarrollador) ─────── */}
      <ReasignacionModal
        cliente={clienteReasig}
        isOpen={modalReasigOpen}
        onClose={() => { setModalReasigOpen(false); setClienteReasig(null) }}
      />

      {/* ── Modal: Ficha del cliente ─────────────────────────────────────── */}
      <FichaClienteModal
        cliente={clienteFicha}
        isOpen={fichaOpen}
        onClose={() => { setFichaOpen(false); setClienteFicha(null) }}
      />

      {/* ── Modal: Revisión de clientes (OP-2026-113 Fase 7; solo desarrollador) ── */}
      {revisionOpen && <RevisionClientesModal isOpen={revisionOpen} onClose={() => setRevisionOpen(false)} />}

      {/* ── Modal: Cuarentena de posibles duplicados por prefijo (OP-2026-137; solo admin y jefe) ── */}
      {esAdminOJefe && cuarentenaOpen && (
        <CuarentenaClientesModal isOpen={cuarentenaOpen} onClose={() => setCuarentenaOpen(false)} />
      )}

      {/* ── Modal: Promocionar a Personal ─────────────────────────────────── */}
      <PromocionPersonalModal
        cliente={clientePromocion}
        isOpen={modalPromocionOpen}
        onClose={() => { setModalPromocionOpen(false); setClientePromocion(null) }}
      />

      {/* ── Modal: Confirmar borrado ──────────────────────────────────────── */}
      <ConfirmModal
        isOpen={confirmBorrarOpen}
        onClose={() => { setConfirmBorrarOpen(false); setClienteBorrando(null) }}
        onConfirm={handleBorrar}
        loading={borrarCliente.isPending}
        title="Eliminar cliente"
        message={
          clienteBorrando
            ? Number(clienteBorrando.saldo_pendiente || 0) > 0
              ? `"${clienteBorrando.nombre}" tiene deuda activa y no puede eliminarse.`
              : `¿Eliminar a "${clienteBorrando.nombre}"? Si tiene historial de cotizaciones o despachos, quedará desactivado. Si no tiene historial, se borrará permanentemente.`
            : ''
        }
        confirmLabel="Eliminar"
        confirmVariant="danger"
      />

    </div>
  )
}
