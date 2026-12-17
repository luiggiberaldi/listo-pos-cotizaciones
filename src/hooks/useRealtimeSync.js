// src/hooks/useRealtimeSync.js
// Sincronización entre dispositivos de la misma cuenta.
//
// Dos mecanismos complementarios:
//  • "cuenta-{cuentaId}" (broadcast) — sync INSTANTÁNEO (~50-150ms). Las mutations
//    emiten broadcastEntidad(entidad) y aquí invalidamos la query correspondiente
//    sin debounce. Canal con nombre estable por cuenta → lo comparten todos los
//    dispositivos/operadores de la misma cuenta.
//  • "db-changes-N" (postgres_changes) — RESPALDO. Cubre cambios hechos fuera de
//    la app (ediciones directas en DB, clientes que no emiten broadcast). Más
//    lento (WAL + debounce) pero garantiza consistencia eventual.
//
// Resiliencia:
//  • Reconexión automática si el WebSocket se cae (móvil en fondo, cambio de red)
//  • visibilitychange → refetch de inventario al volver de fondo
import { useEffect, useCallback, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import supabase from '../services/supabase/client'
import useAuthStore from '../store/useAuthStore'
import { INVENTARIO_KEY } from './useInventario'
import { DESPACHOS_KEY } from './useDespachos'
import { COMISIONES_KEY } from './useComisiones'
import {
  REALTIME_EV,
  setRealtimeChannel,
} from '../services/supabase/realtimeBus'

const COTIZACIONES_KEY = ['cotizaciones']
const CLIENTES_KEY     = ['clientes']
const CONFIG_KEY       = ['config_negocio']
const USUARIOS_KEY     = ['usuarios']

// Mapa entidad (broadcast) → query keys a invalidar de inmediato
const DASHBOARD_KEY = ['dashboard_metrics']
const STOCK_POR_APROBAR_KEY = ['stock_por_aprobar']
// OP-2026-143: 'despachos' ya no arrastra INVENTARIO_KEY por defecto (328 KB); solo las
// mutaciones que de verdad mueven stock (aprobar, devolver, anular aprobado, venta rápida,
// ingresos/ajustes) emiten 'inventario'. Crear un despacho pendiente solo mueve stock_por_aprobar.
export const ENTIDAD_KEYS = {
  inventario:  [INVENTARIO_KEY, STOCK_POR_APROBAR_KEY, DASHBOARD_KEY],
  despachos:   [DESPACHOS_KEY, STOCK_POR_APROBAR_KEY, DASHBOARD_KEY],
  cotizaciones:[COTIZACIONES_KEY, DASHBOARD_KEY],
  clientes:    [CLIENTES_KEY, ['clientes-cuarentena'], ['clientes-cuarentena-avisos'], DASHBOARD_KEY],
  comisiones:  [COMISIONES_KEY, DASHBOARD_KEY],
  config:      [CONFIG_KEY],
  cuentas:     [['cuentas-cobrar'], DASHBOARD_KEY],
}

const CXC_KEY          = ['cuentas-cobrar']

// Ventana en la que un postgres_changes repetido tras un broadcast reciente se omite
// para evitar descargar dos veces la misma tabla en menos de 1 segundo (OP-2026-143).
export const BROADCAST_DEDUP_MS = 3000

export function claveRaizQuery(queryKey) {
  return Array.isArray(queryKey) ? String(queryKey[0] ?? '') : String(queryKey ?? '')
}

export function debeOmitirPorBroadcastReciente(registro, queryKey, ahora = Date.now(), ventanaMs = BROADCAST_DEDUP_MS) {
  const k = claveRaizQuery(queryKey)
  const ultimo = registro?.[k]
  return typeof ultimo === 'number' && (ahora - ultimo) >= 0 && (ahora - ultimo) < ventanaMs
}

// Determina si un evento de postgres_changes en notas_despacho pudo haber cambiado stock_actual.
// Crear un despacho ('INSERT' pendiente) o editar notas/transportista/pago sin cambiar estado
// no toca stock_actual; solo mover estado (aprobar/reabrir/anular) o devoluciones lo altera.
export function despachoCambioStock(payload) {
  if (!payload || !payload.eventType) return false
  if (payload.eventType === 'INSERT') {
    const estado = payload.new?.estado
    return Boolean(estado && estado !== 'pendiente')
  }
  if (payload.eventType === 'DELETE') return true
  if (payload.eventType === 'UPDATE') {
    const prevEstado = payload.old?.estado
    const nextEstado = payload.new?.estado
    if (prevEstado && nextEstado && prevEstado !== nextEstado) {
      // despachada → entregada ya descontó stock al aprobarse
      if (prevEstado === 'despachada' && nextEstado === 'entregada') return false
      return true
    }
    if (payload.new?.tiene_devoluciones && !payload.old?.tiene_devoluciones) return true
    return false
  }
  return false
}

export const TABLAS_LAZY = [
  // OP-2026-135: 'comisiones' se quitó de postgres_changes porque no está en la publicación
  // supabase_realtime (y ya se actualiza al instante vía broadcastEntidad('comisiones')).
  { tabla: 'usuarios',   keys: [USUARIOS_KEY],   debounceMs: 500 },
]

export const TABLAS_INMEDIATAS = [
  { tabla: 'configuracion_negocio', keys: [CONFIG_KEY],                    debounceMs: 500 },
  { tabla: 'cotizaciones',          keys: [COTIZACIONES_KEY],              debounceMs: 500 },
  // OP-2026-143: notas_despacho no invalida INVENTARIO_KEY a ciegas; solo si despachoCambioStock(payload) es true.
  { tabla: 'notas_despacho',        keys: [DESPACHOS_KEY, STOCK_POR_APROBAR_KEY], debounceMs: 500 },
  // OP-2026-061: la deuda de un cliente y su historial se ven al instante en las pantallas abiertas,
  // aunque el cambio venga de otra computadora o de una corrección hecha directo en la base.
  // (Antes 'clientes' solo marcaba el dato como viejo y la pantalla seguía mostrando la deuda anterior.)
  // OP-2026-138: un abono actualiza cuentas_por_cobrar y la ficha abierta (cliente-fresco),
  // mientras que el saldo en la lista de clientes se parchea en memoria desde el evento UPDATE
  // de clientes (0 bytes extra en vez de re-descargar 1,26 MB en cada dispositivo).
  { tabla: 'clientes',              keys: [CLIENTES_KEY, ['clientes-cuarentena'], ['clientes-cuarentena-avisos']], debounceMs: 1000 },
  { tabla: 'cuentas_por_cobrar',    keys: [CXC_KEY, ['cliente-fresco']], debounceMs: 1000 },
]

// OP-2026-138: actualiza en caché un solo cliente ante un UPDATE de postgres_changes
// sin volver a descargar los 1.370+ clientes (1,26 MB por dispositivo).
export function parchearClienteEnLista(lista, nuevo) {
  if (!Array.isArray(lista) || !nuevo?.id) return lista
  let cambio = false
  const siguiente = lista.map((c) => {
    if (!c || c.id !== nuevo.id) return c
    cambio = true
    return {
      ...c,
      ...(nuevo.nombre !== undefined ? { nombre: nuevo.nombre } : {}),
      ...(nuevo.rif_cedula !== undefined ? { rif_cedula: nuevo.rif_cedula } : {}),
      ...(nuevo.telefono !== undefined ? { telefono: nuevo.telefono } : {}),
      ...(nuevo.activo !== undefined ? { activo: nuevo.activo } : {}),
      ...(nuevo.saldo_pendiente !== undefined ? { saldo_pendiente: nuevo.saldo_pendiente } : {}),
      ...(nuevo.saldo_a_favor !== undefined ? { saldo_a_favor: nuevo.saldo_a_favor } : {}),
      ...(nuevo.pendiente_revision_duplicado !== undefined ? { pendiente_revision_duplicado: nuevo.pendiente_revision_duplicado } : {}),
      ...(nuevo.revision_duplicado_motivo !== undefined ? { revision_duplicado_motivo: nuevo.revision_duplicado_motivo } : {}),
      ...(nuevo.tipo_cliente !== undefined ? { tipo_cliente: nuevo.tipo_cliente } : {}),
    }
  })
  return cambio ? siguiente : lista
}

// OP-2026-135: espera progresiva (5s → 15s → 30s → 60s) con límite de intentos
// para evitar bucles infinitos de SocketJoinRateLimitReached en Supabase Realtime.
export const RECONNECT_BACKOFF_MS = [5000, 15000, 30000, 60000]
export const MAX_RECONNECT_ATTEMPTS = 5

export function computeReconnectDelay(attempt, jitterFn = Math.random) {
  const idx = Math.min(Math.max(0, attempt), RECONNECT_BACKOFF_MS.length - 1)
  const base = RECONNECT_BACKOFF_MS[idx]
  // Variación ±20 % para evitar que varias computadoras reconecten en el mismo milisegundo
  return Math.round(base * (0.8 + jitterFn() * 0.4))
}

// Contador global: garantiza nombre de canal único por reconexión del canal de DB
let _chSeq = 0

export function useRealtimeSync() {
  const qc       = useQueryClient()
  // Una sola cuenta de negocio vive en auth.users; los operadores se distinguen
  // por PIN. Por eso el id de cuenta compartido entre TODOS los dispositivos es
  // user.id (el auth user), no el perfil del operador.
  const cuentaId = useAuthStore(useCallback(s => s.user?.id, []))
  const perfilId = useAuthStore(useCallback(s => s.perfil?.id, []))
  const timers            = useRef({})
  const lastBroadcastAt   = useRef({})
  const dbCh              = useRef(null)
  const busCh             = useRef(null)
  const reconnectTimers   = useRef({})
  const reconnectAttempts = useRef({ db: 0, bus: 0 })
  const pausedChannels    = useRef({ db: false, bus: false })

  useEffect(() => {
    if (!cuentaId || !perfilId) return

    function debouncedInvalidate(key, queryKeys, refetchType, ms, { desdeBroadcast = false } = {}) {
      if (timers.current[key]) clearTimeout(timers.current[key])
      timers.current[key] = setTimeout(() => {
        const ahora = Date.now()
        for (const k of queryKeys) {
          if (desdeBroadcast) {
            lastBroadcastAt.current[claveRaizQuery(k)] = ahora
          } else if (debeOmitirPorBroadcastReciente(lastBroadcastAt.current, k, ahora)) {
            continue
          }
          qc.invalidateQueries({ queryKey: k, refetchType })
        }
        delete timers.current[key]
      }, ms)
    }

    function teardownChannel(refObj, isBus = false) {
      const prev = refObj.current
      if (!prev) return
      // Limpiar la referencia ANTES de removeChannel: si el cierre dispara CLOSED
      // síncronamente, ch !== refObj.current evita programar otro reintento.
      refObj.current = null
      if (isBus) setRealtimeChannel(null)
      try { supabase.removeChannel(prev) } catch { /* noop */ }
    }

    function scheduleReconnect(label, createFn) {
      if (reconnectTimers.current[label]) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        pausedChannels.current[label] = true
        return
      }
      const attempt = reconnectAttempts.current[label] || 0
      if (attempt >= MAX_RECONNECT_ATTEMPTS) {
        pausedChannels.current[label] = true
        return
      }
      reconnectAttempts.current[label] = attempt + 1
      const delay = computeReconnectDelay(attempt)
      reconnectTimers.current[label] = setTimeout(() => {
        delete reconnectTimers.current[label]
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          pausedChannels.current[label] = true
          return
        }
        createFn()
      }, delay)
    }

    // ── Canal 1: postgres_changes (RESPALDO) ─────────────────────────────────
    function createDbChannel() {
      teardownChannel(dbCh, false)

      const name = `db-changes-${++_chSeq}-${Math.random().toString(36).substring(2, 9)}`
      const ch   = supabase.channel(name)

      for (const { tabla, keys, debounceMs } of TABLAS_LAZY) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table: tabla },
          () => debouncedInvalidate(tabla, keys, 'none', debounceMs))
      }
      for (const { tabla, keys, debounceMs } of TABLAS_INMEDIATAS) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table: tabla }, (payload) => {
          // OP-2026-138: en UPDATE de clientes (ej. cambio de saldo por un abono), parchear
          // el registro en memoria en lugar de re-descargar toda la tabla (1,26 MB).
          if (tabla === 'clientes' && payload?.eventType === 'UPDATE' && payload?.new?.id) {
            qc.setQueriesData({ queryKey: CLIENTES_KEY }, (old) => parchearClienteEnLista(old, payload.new))
            qc.invalidateQueries({ queryKey: ['cliente-fresco', payload.new.id], refetchType: 'active' })
            debouncedInvalidate('clientes-cuarentena', [['clientes-cuarentena'], ['clientes-cuarentena-avisos']], 'active', debounceMs)
            return
          }
          if (tabla === 'notas_despacho' && despachoCambioStock(payload)) {
            debouncedInvalidate('notas_despacho_inv', [INVENTARIO_KEY], 'active', debounceMs)
          }
          debouncedInvalidate(tabla, keys, 'active', debounceMs)
        })
      }

      dbCh.current = ch
      ch.subscribe((status) => {
        if (ch !== dbCh.current) return
        if (status === 'SUBSCRIBED') {
          reconnectAttempts.current.db = 0
          pausedChannels.current.db = false
          return
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          scheduleReconnect('db', createDbChannel)
        }
      })
    }

    // ── Canal 2: broadcast por cuenta (INSTANTÁNEO) ──────────────────────────
    // Nombre estable → todos los dispositivos de la cuenta comparten el canal
    function createBusChannel() {
      teardownChannel(busCh, true)

      const ch = supabase
        .channel(`cuenta-${cuentaId}`, { config: { broadcast: { self: false } } })
        .on('broadcast', { event: REALTIME_EV }, (msg) => {
          const entidades = msg?.payload?.entidades || []
          // Debounce corto (400ms): coalesce ráfagas de ediciones en lote
          // sin sacrificar la sensación de sync instantáneo
          for (const entidad of entidades) {
            const keys = ENTIDAD_KEYS[entidad]
            if (!keys) continue
            debouncedInvalidate(`bus-${entidad}`, keys, 'active', 400, { desdeBroadcast: true })
          }
        })

      busCh.current = ch
      setRealtimeChannel(ch) // registrar para que las mutations puedan emitir
      ch.subscribe((status) => {
        if (ch !== busCh.current) return
        if (status === 'SUBSCRIBED') {
          reconnectAttempts.current.bus = 0
          pausedChannels.current.bus = false
          setRealtimeChannel(ch)
          return
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeChannel(null)
          scheduleReconnect('bus', createBusChannel)
        }
      })
    }

    function resumePausedChannels() {
      if (pausedChannels.current.db) {
        pausedChannels.current.db = false
        reconnectAttempts.current.db = 0
        if (reconnectTimers.current.db) {
          clearTimeout(reconnectTimers.current.db)
          delete reconnectTimers.current.db
        }
        createDbChannel()
      }
      if (pausedChannels.current.bus) {
        pausedChannels.current.bus = false
        reconnectAttempts.current.bus = 0
        if (reconnectTimers.current.bus) {
          clearTimeout(reconnectTimers.current.bus)
          delete reconnectTimers.current.bus
        }
        createBusChannel()
      }
    }

    createDbChannel()
    createBusChannel()
    const refreshAuthorized = () => qc.invalidateQueries({ queryKey: DASHBOARD_KEY, refetchType: 'active' })
    window.addEventListener('construacero-refresh-authorized', refreshAuthorized)
    window.addEventListener('online', resumePausedChannels)

    // Refetch al volver de fondo (cubre caso de móvil en background)
    // Solo si estuvo >3 min oculta — el canal realtime ya cubre ausencias cortas,
    // y sin este umbral cada cambio de pestaña recargaba inventario+despachos completos
    let hiddenAt = 0
    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        return
      }
      if (document.visibilityState === 'visible') {
        resumePausedChannels()
        const ocultoMs = hiddenAt ? (Date.now() - hiddenAt) : 0
        if (hiddenAt && ocultoMs < 3 * 60 * 1000) return
        qc.invalidateQueries({ queryKey: INVENTARIO_KEY, refetchType: 'active' })
        qc.invalidateQueries({ queryKey: DESPACHOS_KEY, refetchType: 'active' })
        qc.invalidateQueries({ queryKey: CXC_KEY, refetchType: 'active' })
        // OP-2026-138: solo re-descargar la lista entera de clientes si la app estuvo >15 min oculta.
        if (!hiddenAt || ocultoMs >= 15 * 60 * 1000) {
          qc.invalidateQueries({ queryKey: CLIENTES_KEY, refetchType: 'active' })
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      Object.values(timers.current).forEach(clearTimeout)
      timers.current = {}
      Object.values(reconnectTimers.current).forEach(clearTimeout)
      reconnectTimers.current = {}
      reconnectAttempts.current = { db: 0, bus: 0 }
      pausedChannels.current = { db: false, bus: false }
      teardownChannel(dbCh, false)
      teardownChannel(busCh, true)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', resumePausedChannels)
      window.removeEventListener('construacero-refresh-authorized', refreshAuthorized)
    }
  }, [cuentaId, perfilId, qc])
}
