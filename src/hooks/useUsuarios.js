// src/hooks/useUsuarios.js
// Gestión de usuarios (solo supervisor)
// Las operaciones admin se hacen vía Worker backend (no se expone service key)
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import supabase from '../services/supabase/client'
import { adminAPI } from '../services/supabase/adminClient'
import useAuthStore from '../store/useAuthStore'

const KEY = ['usuarios']

// ─── Lista de usuarios ────────────────────────────────────────────────────────
export function useUsuarios() {
  const { perfil } = useAuthStore()
  return useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('usuarios')
        .select('id, nombre, rol, activo, creado_en, color, telefono, markup_pct, comision_pct, comision_pct_cabilla, es_externo, codigo, permisos')
        .order('nombre')
      if (error) throw error
      // Ocultar cuenta "Super Admin" y desarrolladores de todo el sistema
      return (data ?? []).filter(u => u.nombre !== 'Super Admin' && u.rol !== 'desarrollador')
    },
    enabled: (perfil?.rol === 'supervisor' || perfil?.rol === 'jefe') || perfil?.rol === 'desarrollador',
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 15,
  })
}

// ─── Crear usuario (vía Worker backend) ─────────────────────────────────────
export function useCrearUsuario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ nombre, pin, rol, color, telefono, es_externo, codigo, permisos }) => {
      await adminAPI.createUser({ nombre, pin, rol, color, telefono, es_externo, codigo, permisos })
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: KEY })
      qc.invalidateQueries({ queryKey: KEY, exact: false })
      qc.invalidateQueries({ queryKey: ['vendedores'], exact: false })
    },
  })
}

// ─── Actualizar nombre, rol y opcionalmente PIN ───────────────────────────────
export function useActualizarUsuario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, nombre, rol, pin, color, telefono, markup_pct, comision_pct, comision_pct_cabilla, es_externo, permisos }) => {
      // es_externo ya existe en BD (migración 155 aplicada); permisos en migración 332 (OP-2026-139)
      await adminAPI.updateUser(id, { nombre, rol, pin: pin || undefined, color, telefono, markup_pct, comision_pct, comision_pct_cabilla, es_externo, permisos })
      return { color }
    },
    onSuccess: async (result) => {
      qc.invalidateQueries({ queryKey: KEY, exact: false })
      qc.invalidateQueries({ queryKey: ['vendedores'], exact: false })
      if (result?.color !== undefined) {
        qc.invalidateQueries({ queryKey: ['cotizaciones'], exact: false })
        qc.invalidateQueries({ queryKey: ['clientes'], exact: false })
        qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      }
    },
  })
}

// ─── Eliminar usuario (vía Worker backend) ──────────────────────────────────
export function useEliminarUsuario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }) => {
      await adminAPI.deleteUser(id)
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: KEY })
      qc.invalidateQueries({ queryKey: KEY, exact: false })
      qc.invalidateQueries({ queryKey: ['vendedores'], exact: false })
    },
  })
}

export function useCambiarActivoUsuario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, activo }) => {
      await adminAPI.updateUser(id, { activo })
    },
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: KEY })
      qc.invalidateQueries({ queryKey: KEY, exact: false })
      qc.invalidateQueries({ queryKey: ['vendedores'], exact: false })
    },
  })
}
