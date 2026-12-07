// src/hooks/useAvisosCuarentena.js
// OP-2026-137: avisos en vivo dentro de la app para:
//  - Administración y Jefe: badge en menú "Clientes" + campanita/toast cuando entra un cliente en cuarentena.
//  - Vendedores (creadores): campanita/toast cuando Administración o Jefe aprueban o descartan su cliente.
import { useEffect } from 'react'
import useAuthStore from '../store/useAuthStore'
import { useCuarentenaClientes, useAvisosCuarentenaVendedor } from './useClientes'
import { NOTIF_TYPES, notificarLocalCuarentena } from '../services/notificationService'
import { showToast } from '../components/ui/Toast'

const SEEN_ADMIN_KEY = 'op137_cuarentena_admin_vistos'
const SEEN_VEND_KEY = 'op137_cuarentena_vend_vistos'

function readSeen(key) {
  try {
    const raw = localStorage.getItem(key)
    const arr = JSON.parse(raw || '[]')
    return new Set(Array.isArray(arr) ? arr : [])
  } catch {
    return new Set()
  }
}

function writeSeen(key, set) {
  try {
    localStorage.setItem(key, JSON.stringify([...set].slice(-100)))
  } catch { /* sin espacio */ }
}

export function useAvisosCuarentena() {
  const { perfil } = useAuthStore()
  const rol = perfil?.rol
  const esAdminOJefe = rol === 'administracion' || rol === 'jefe'
  const activoVendedor = !!perfil?.id && !esAdminOJefe

  const { data: cuarentenaData } = useCuarentenaClientes(esAdminOJefe)
  const { data: avisosData } = useAvisosCuarentenaVendedor(activoVendedor)

  // 1. Avisos a Administración y Jefe cuando entra un nuevo cliente en cuarentena
  useEffect(() => {
    if (!esAdminOJefe || !perfil?.id) return
    const items = cuarentenaData?.items || []
    if (!items.length) return

    const storageKey = `${SEEN_ADMIN_KEY}_${perfil.id}`
    const vistos = readSeen(storageKey)
    let cambio = false

    for (const { nuevo, existente } of items) {
      if (!nuevo?.id || vistos.has(nuevo.id)) continue
      vistos.add(nuevo.id)
      cambio = true
      const titulo = 'Cliente en cuarentena por revisar'
      const cuerpo = `${nuevo.creado_por_nombre || 'Un vendedor'} registró "${nuevo.nombre}" (${nuevo.rif_cedula || 'sin doc.'}), mismo número que "${existente?.nombre || 'otro cliente'}" (${existente?.rif_cedula || ''}).`
      notificarLocalCuarentena({
        type: NOTIF_TYPES.CLIENTE_CUARENTENA,
        title: titulo,
        body: cuerpo,
        meta: { clienteId: nuevo.id, url: '/clientes' },
      })
      showToast(`Cliente por revisar: "${nuevo.nombre}" (${nuevo.rif_cedula || 'sin doc.'})`, 'warning')
    }
    if (cambio) writeSeen(storageKey, vistos)
  }, [esAdminOJefe, perfil?.id, cuarentenaData])

  // 2. Avisos al vendedor cuando Administración o Jefe aprueban o descartan su cliente
  useEffect(() => {
    if (!activoVendedor || !perfil?.id) return
    const avisos = avisosData?.avisos || []
    if (!avisos.length) return

    const storageKey = `${SEEN_VEND_KEY}_${perfil.id}`
    const vistos = readSeen(storageKey)
    let cambio = false

    for (const a of avisos) {
      if (!a?.id || vistos.has(a.id)) continue
      vistos.add(a.id)
      cambio = true
      const aprobado = a.accion === 'aprobado'
      const titulo = aprobado ? 'Cliente aprobado y activado' : 'Cliente descartado por duplicado'
      const cuerpo = aprobado
        ? `${a.decidido_por} aprobó tu cliente "${a.cliente_nombre}" (${a.rif_cedula || 'sin doc.'}). Ya está activo para cotizar y despachar.${a.motivo ? ` Nota: ${a.motivo}` : ''}`
        : `${a.decidido_por} descartó "${a.cliente_nombre}" (${a.rif_cedula || 'sin doc.'}) porque ya existe en el sistema.${a.motivo ? ` Nota: ${a.motivo}` : ''}`

      notificarLocalCuarentena({
        type: aprobado ? NOTIF_TYPES.CLIENTE_CUARENTENA_APROBADO : NOTIF_TYPES.CLIENTE_CUARENTENA_DESCARTADO,
        title: titulo,
        body: cuerpo,
        meta: { vendedorId: perfil.id, url: '/clientes' },
      })
      showToast(cuerpo, aprobado ? 'success' : 'warning')
    }
    if (cambio) writeSeen(storageKey, vistos)
  }, [activoVendedor, perfil?.id, avisosData])

  return { totalCuarentena: esAdminOJefe ? (cuarentenaData?.total || 0) : 0 }
}
