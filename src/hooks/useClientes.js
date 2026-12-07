// src/hooks/useClientes.js
// Queries y mutations para la tabla public.clientes
// RLS se encarga del aislamiento: vendedor solo ve sus clientes
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import supabase from '../services/supabase/client'
import useAuthStore from '../store/useAuthStore'
import { sanitizePostgrestSearch } from '../utils/format'
import { authFetch } from '../services/authFetch'
import { broadcastEntidad } from '../services/supabase/realtimeBus'

// ─── Keys de caché ────────────────────────────────────────────────────────────
export const CLIENTES_KEY = ['clientes']

// ─── Consulta principal: listar clientes ─────────────────────────────────────
// Todos los usuarios ven todos los clientes (via worker API que bypasea RLS)
export function useClientes(busqueda = '') {
  const perfil = useAuthStore(useCallback(s => s.perfil, []))

  return useQuery({
    queryKey: [...CLIENTES_KEY, perfil?.id || '', busqueda],
    queryFn: async () => {
      const params = new URLSearchParams()
      if (busqueda.trim()) params.set('busqueda', busqueda.trim())

      const res = await authFetch(`/api/clientes?${params}`)
      if (!res.ok) throw new Error('Error al cargar clientes')
      return await res.json()
    },
    enabled: !!perfil,
    // OP-2026-138: 30 min en caché para evitar re-descargar 1,26 MB innecesariamente;
    // los cambios reales se reflejan al instante por broadcastEntidad y parcheo en memoria.
    staleTime: 1000 * 60 * 30,
    gcTime: 1000 * 60 * 60,
  })
}

// ─── Consulta: obtener un cliente por ID ──────────────────────────────────────
export function useCliente(id) {
  return useQuery({
    queryKey: [...CLIENTES_KEY, id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clientes')
        .select(`
          id, codigo_cliente, nombre, rif_cedula, telefono, email,
          direccion, estado, ciudad, notas, tipo_cliente, activo,
          vendedor_id, asignado_en, saldo_pendiente, creado_en,
          vendedor:usuarios!clientes_vendedor_id_fkey(id, nombre, telefono, markup_pct, es_externo, codigo)
        `)
        .eq('id', id)
        .single()

      if (error) throw error
      return data
    },
    enabled: !!id,
    staleTime: 1000 * 30,
    gcTime: 1000 * 60 * 5,
  })
}

// ─── Mutation: crear cliente ──────────────────────────────────────────────────
// El vendedor_id se auto-asigna al usuario actual (validado también en RLS)
export function useCrearCliente() {
  const qc = useQueryClient()
  const perfil = useAuthStore(useCallback(s => s.perfil, []))

  return useMutation({
    mutationFn: async (campos) => {
      const res = await authFetch('/api/clientes/crear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre:      campos.nombre.trim(),
          rif_cedula:  campos.rif_cedula?.trim() || null,
          telefono:    campos.telefono?.trim() || null,
          email:       campos.email?.trim()     || null,
          direccion:   campos.direccion?.trim() || null,
          estado:      campos.estado?.trim()    || null,
          ciudad:      campos.ciudad?.trim()    || null,
          notas:       campos.notas?.trim()     || null,
          tipo_cliente: campos.tipo_cliente || 'natural',
          categoria:    campos.categoria?.trim() || null,
          vendedor_id:  campos.vendedor_id || perfil.id,
        })
      })

      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al crear cliente')
      return result
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: CLIENTES_KEY })
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      broadcastEntidad('clientes')
    },
  })
}

// ─── Mutation: actualizar cliente ─────────────────────────────────────────────
// Vendedor solo puede editar sus propios clientes (RLS lo valida)
// No puede cambiar vendedor_id — eso es responsabilidad de reasignar_cliente
export function useActualizarCliente() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, campos }) => {
      const res = await authFetch('/api/clientes/actualizar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          nombre:      campos.nombre.trim(),
          rif_cedula:  campos.rif_cedula?.trim() || null,
          telefono:    campos.telefono?.trim() || null,
          email:       campos.email?.trim()     || null,
          direccion:   campos.direccion?.trim() || null,
          estado:      campos.estado?.trim()    || null,
          ciudad:      campos.ciudad?.trim()    || null,
          notas:       campos.notas?.trim()     || null,
          tipo_cliente: campos.tipo_cliente || 'natural',
          categoria:    campos.categoria?.trim() || null,
        })
      })

      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al actualizar cliente')
      return result
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: CLIENTES_KEY })
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      broadcastEntidad('clientes')
    },
  })
}

// ─── Mutation: desactivar cliente (soft delete) ───────────────────────────────
export function useDesactivarCliente() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('clientes')
        .update({ activo: false })
        .eq('id', id)

      if (error) throw error
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: CLIENTES_KEY })
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      broadcastEntidad('clientes')
    },
  })
}

// ─── Mutation: borrar cliente (con lógica de 3 niveles en el Worker) ──────────
// Nivel 1 (limpio)     → DELETE físico en DB
// Nivel 2 (historial)  → soft delete (activo = false)
// Nivel 3 (deuda)      → 409 bloqueado
export function useBorrarCliente() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (id) => {
      const res = await authFetch('/api/clientes/borrar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al eliminar cliente')
      return result // { accion: 'eliminado' | 'desactivado', nombre }
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: CLIENTES_KEY })
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      broadcastEntidad('clientes')
    },
  })
}

// ─── Mutation: activar cliente ───────────────────────────────────────────────
export function useActivarCliente() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (id) => {
      const res = await authFetch('/api/clientes/activar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al activar cliente')
      return result
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: CLIENTES_KEY })
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      broadcastEntidad('clientes')
    },
  })
}


// ─── Mutation: reasignar cliente (solo supervisor, via Worker API) ───────────
export function useReasignarCliente() {
  const qc = useQueryClient()

  return useMutation({
    // OP-2026-113: motivo obligatorio y elección explícita de pasar (o no) las comisiones sin pagar.
    mutationFn: async ({ clienteId, nuevoVendedorId, motivo, moverComisiones }) => {
      const res = await authFetch('/api/clientes/reasignar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clienteId, nuevoVendedorId, motivo, moverComisiones }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al reasignar cliente')
      return result
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: CLIENTES_KEY })
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      broadcastEntidad('clientes')
    },
  })
}

// ─── Query: vista previa de comisiones que pasarían al reasignar (OP-2026-113) ──
export function usePreviewReasignacion(clienteId, nuevoVendedorId) {
  return useQuery({
    queryKey: ['reasignacion-preview', clienteId, nuevoVendedorId || null],
    enabled: !!clienteId,
    staleTime: 0,
    queryFn: async () => {
      const qs = new URLSearchParams({ clienteId })
      if (nuevoVendedorId) qs.set('nuevoVendedorId', nuevoVendedorId)
      const res = await authFetch(`/api/clientes/reasignar/preview?${qs}`)
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'No se pudo revisar las comisiones del cliente')
      return result
    },
  })
}

// ─── Query: listados de revisión (OP-2026-113 Fase 7; administración, jefe, desarrollador) ──
export function useRevisionClientes(activo) {
  return useQuery({
    queryKey: ['clientes-revision'],
    enabled: !!activo,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await authFetch('/api/clientes/revision')
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'No se pudieron cargar los listados de revisión')
      return result
    },
  })
}

// ─── Query: bandeja de cuarentena por prefijo de documento (OP-2026-137; solo admin y jefe) ──
export const CUARENTENA_CLIENTES_KEY = ['clientes-cuarentena']
export const CUARENTENA_AVISOS_KEY = ['clientes-cuarentena-avisos']

export function useCuarentenaClientes(activo) {
  return useQuery({
    queryKey: CUARENTENA_CLIENTES_KEY,
    enabled: !!activo,
    // OP-2026-138: sin refetchInterval de 45s; se actualiza en vivo vía useRealtimeSync.
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const res = await authFetch('/api/clientes/cuarentena')
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'No se pudo cargar la bandeja de clientes por revisar')
      return result
    },
  })
}

export function useAvisosCuarentenaVendedor(activo) {
  return useQuery({
    queryKey: CUARENTENA_AVISOS_KEY,
    enabled: !!activo,
    // OP-2026-138: sin refetchInterval de 45s; se actualiza en vivo vía useRealtimeSync.
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const res = await authFetch('/api/clientes/cuarentena/avisos')
      if (!res.ok) return { avisos: [] }
      return res.json()
    },
  })
}

export function useResolverCuarentenaCliente() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ clienteId, accion, motivo }) => {
      const res = await authFetch('/api/clientes/cuarentena/resolver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clienteId, accion, motivo }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'No se pudo procesar la decisión')
      return result
    },
    onSuccess: async () => {
      await Promise.all([
        qc.cancelQueries({ queryKey: CLIENTES_KEY }),
        qc.cancelQueries({ queryKey: CUARENTENA_CLIENTES_KEY }),
      ])
      qc.invalidateQueries({ queryKey: CLIENTES_KEY, exact: false })
      qc.invalidateQueries({ queryKey: CUARENTENA_CLIENTES_KEY })
      broadcastEntidad('clientes')
    },
  })
}

// ─── Query: cotizaciones de un cliente (historial) ──────────────────────────
export function useCotizacionesCliente(clienteId) {
  return useQuery({
    queryKey: ['cotizaciones-cliente', clienteId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cotizaciones')
        .select(`
          id, numero, version, cotizacion_raiz_id, estado,
          total_usd, tasa_bcv_snapshot, total_bs_snapshot,
          creado_en, enviada_en,
          vendedor:usuarios!cotizaciones_vendedor_id_fkey(id, nombre)
        `)
        .eq('cliente_id', clienteId)
        .order('creado_en', { ascending: false })
        .limit(50)

      if (error) throw error
      return data ?? []
    },
    enabled: !!clienteId,
    staleTime: 1000 * 60 * 5,
  })
}

// ─── Query: lista de vendedores activos (para selector de reasignación) ───────
export function useVendedores() {
  return useQuery({
    queryKey: ['vendedores'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('usuarios')
        .select('id, nombre, rol, color, telefono, markup_pct, es_externo, codigo')
        .eq('activo', true)
        .order('nombre', { ascending: true })

      if (error) throw error
      // Ocultar cuenta "Super Admin" y usuarios "desarrollador" del sistema
      return (data ?? []).filter(u => u.nombre !== 'Super Admin' && u.rol?.toLowerCase() !== 'desarrollador' && u.nombre?.toLowerCase() !== 'desarrollador')
    },
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 30,
  })
}

// ─── Query: ventas/despachos aprobados de un cliente (historial de ventas) ───
export function useVentasCliente(clienteId) {
  return useQuery({
    queryKey: ['ventas-cliente', clienteId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notas_despacho')
        .select(`
          id, numero, estado, total_usd, flete_usd, corte_usd, descuento_total_usd, creado_en, forma_pago,
          vendedor:usuarios!notas_despacho_vendedor_id_fkey(id, nombre, color),
          items:notas_despacho_items(
            id, codigo_snap, nombre_snap, unidad_snap, cantidad, precio_unit_usd, total_linea_usd, es_prestamo
          )
        `)
        .or(`cliente_id.eq.${clienteId},cliente_factura_id.eq.${clienteId}`)
        .in('estado', ['despachada', 'entregada'])
        .order('creado_en', { ascending: false })
        .limit(50)

      if (error) throw error
      return data ?? []
    },
    enabled: !!clienteId,
    staleTime: 1000 * 60 * 5,
  })
}

