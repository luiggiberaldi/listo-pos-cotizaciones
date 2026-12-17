// src/hooks/useCotizaciones.js
// Queries y mutations para cotizaciones + items
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import supabase from '../services/supabase/client'
import useAuthStore from '../store/useAuthStore'
import { apiUrl, getAuthHeaders, chunkIds, traerTodo, mapConLimite, lookupClientesPorIds } from '../services/apiBase'
import { getOperatorSessionHeaders, getOperatorSession } from '../services/operatorSession'
import { calcTotales } from '../utils/calcTotales'
import { round2 } from '../utils/dinero'
import {
  notifyCotizacionEnviada,
  notifyCotizacionAnulada,
  notifyCotizacionAceptadaDespacho,
  notifyClienteAjeno,
} from '../services/notificationService'
import { showToast } from '../components/ui/Toast'
import { sendPushNotification } from './usePushNotifications'
import { enqueue } from '../lib/mutationQueue'
import { broadcastEntidad } from '../services/supabase/realtimeBus'

export const COTIZACIONES_KEY = ['cotizaciones']

// ─── Lista de cotizaciones ────────────────────────────────────────────────────
export function useCotizaciones({ estado = '', clienteId = '', veTodos = false } = {}) {
  const perfil = useAuthStore(useCallback(s => s.perfil, []))
  const esSupervisor = (perfil?.rol === 'jefe')
  const esDesarrollador = perfil?.rol === 'desarrollador'
  const esAdmin = perfil?.rol === 'administracion'
  // Admin siempre ve todos; supervisor/dev solo si toggle activo
  const esPrivilegiado = esAdmin || esSupervisor || esDesarrollador
  const verTodosEfectivo = esAdmin || ((esSupervisor || esDesarrollador) && veTodos)

  return useQuery({
    queryKey: [...COTIZACIONES_KEY, estado, clienteId, esPrivilegiado, verTodosEfectivo, perfil?.id],
    queryFn: async () => {
      // Query cotizaciones (RLS and our logic will filter by vendedor_id)
      const tabla = 'cotizaciones'
      const selectCols = esPrivilegiado
        ? 'id, numero, version, estado, subtotal_usd, descuento_global_pct, descuento_usd, costo_envio_usd, corte_usd, total_usd, tasa_bcv_snapshot, total_bs_snapshot, creado_en, actualizado_en, enviada_en, notas_cliente, cliente_id, cliente_nombre_libre, vendedor_id, notas_internas, items_count:cotizacion_items(count), despacho:notas_despacho!notas_despacho_cotizacion_id_fkey(id, estado), seguimiento:seguimiento_operativo(id, prioridad, fijada)'
        : 'id, numero, version, cliente_id, cliente_nombre_libre, vendedor_id, estado, subtotal_usd, descuento_global_pct, descuento_usd, costo_envio_usd, corte_usd, total_usd, tasa_bcv_snapshot, total_bs_snapshot, notas_cliente, creado_en, actualizado_en, enviada_en, items_count:cotizacion_items(count), despacho:notas_despacho!notas_despacho_cotizacion_id_fkey(id, estado), seguimiento:seguimiento_operativo(id, prioridad, fijada)'

      let query = supabase
        .from(tabla)
        .select(selectCols)
        .order('actualizado_en', { ascending: false })
        .limit(200)

      if (!verTodosEfectivo) query = query.eq('vendedor_id', perfil.id)
      if (estado) query = query.eq('estado', estado)
      if (clienteId) query = query.eq('cliente_id', clienteId)

      const { data: rows, error } = await query
      if (error) throw error
      if (!rows?.length) return []

      // Fetch clientes via Worker API (service key, bypasses RLS)
      const clienteIds  = [...new Set(rows.map(r => r.cliente_id).filter(Boolean))]
      // Siempre cargar vendedores por separado (el join de Supabase puede fallar por RLS)
      const vendedorIds = [...new Set(rows.map(r => r.vendedor_id).filter(Boolean))]

      const session = (await supabase.auth.getSession()).data.session

      const VENDEDOR_COLS = 'id, nombre, color, telefono, rol, markup_pct, es_externo'

      // 1. Cargar clientes y vendedores de las cotizaciones EN PARALELO
      //    (antes era en serie: 3 viajes → ahora 1 tanda + 1 condicional)
      //    El lookup de clientes degrada a [] si falla: la lista se muestra
      //    con "cliente: —" en vez de fallar completa.
      const [clientesData, vendedoresCotRes] = await Promise.all([
        clienteIds.length
          ? fetch(apiUrl('/api/clientes/lookup'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session?.access_token}`,
                ...getOperatorSessionHeaders(),
              },
              body: JSON.stringify({ ids: clienteIds }),
            }).then(r => r.ok ? r.json() : []).catch(() => [])
          : Promise.resolve([]),
        vendedorIds.length
          ? supabase.from('usuarios').select(VENDEDOR_COLS).in('id', vendedorIds)
          : Promise.resolve({ data: [] }),
      ])

      const vendedoresMap = Object.fromEntries(
        (vendedoresCotRes.error ? [] : vendedoresCotRes.data ?? []).map(v => [v.id, v])
      )

      // 2. Vendedores adicionales referenciados por los clientes (solo los que falten)
      const vendedorIdsFaltantes = [...new Set(
        clientesData.map(c => c.vendedor_id || c.vendedor?.id).filter(Boolean)
      )].filter(id => !vendedoresMap[id])

      if (vendedorIdsFaltantes.length) {
        const extraRes = await supabase.from('usuarios').select(VENDEDOR_COLS).in('id', vendedorIdsFaltantes)
        for (const v of (extraRes.error ? [] : extraRes.data ?? [])) vendedoresMap[v.id] = v
      }

      // 3. Hidratar el vendedor dentro de cada cliente
      const clientesMap = Object.fromEntries((clientesData ?? []).map(c => {
        const vId = c.vendedor_id || c.vendedor?.id
        if (vId) {
          c.vendedor = vendedoresMap[vId] || c.vendedor
        }
        return [c.id, c]
      }))

      return rows.map(r => ({
        ...r,
        cliente: clientesMap[r.cliente_id] ?? r.cliente ?? null,
        vendedor: vendedoresMap[r.vendedor_id] ?? r.vendedor ?? null,
      }))
    },
    enabled: !!perfil,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 15,
  })
}

// ─── Búsqueda en servidor (histórico completo) ───────────────────────────────
// La lista principal solo trae las 200 más recientes; buscar una cotización
// vieja daba "sin resultados" sin explicación. Este hook busca en TODA la
// tabla por número o por cliente cuando el filtro local no encuentra nada.
export function useBuscarCotizaciones(busqueda, { enabled = true } = {}) {
  const perfil = useAuthStore(useCallback(s => s.perfil, []))
  const esSupervisor = (perfil?.rol === 'jefe')
  const esDesarrollador = perfil?.rol === 'desarrollador'
  const esAdmin = perfil?.rol === 'administracion'
  const esPrivilegiado = esAdmin || esSupervisor || esDesarrollador

  const q = (busqueda || '').trim()

  return useQuery({
    queryKey: [...COTIZACIONES_KEY, 'buscar-historico', q, esPrivilegiado, perfil?.id],
    queryFn: async () => {
      const selectCols = 'id, numero, version, cliente_id, cliente_nombre_libre, vendedor_id, estado, subtotal_usd, descuento_global_pct, descuento_usd, costo_envio_usd, corte_usd, total_usd, tasa_bcv_snapshot, total_bs_snapshot, notas_cliente, creado_en, actualizado_en, enviada_en, items_count:cotizacion_items(count), despacho:notas_despacho!notas_despacho_cotizacion_id_fkey(id, estado), seguimiento:seguimiento_operativo(id, prioridad, fijada)'
      const session = (await supabase.auth.getSession()).data.session
      const promises = []

      // 1. Por número (COT-00123, 123, etc.)
      const numberClean = q.replace(/^cot[.\-\s]*/i, '').replace(/^0+/, '')
      if (numberClean && !isNaN(numberClean)) {
        let byNum = supabase.from('cotizaciones').select(selectCols).eq('numero', parseInt(numberClean, 10)).limit(200)
        if (!esPrivilegiado) byNum = byNum.eq('vendedor_id', perfil.id)
        promises.push(byNum.then(r => r.data ?? []))
      }

      // 2. Por cliente (nombre/RIF/código via Worker)
      if (session?.access_token && q.length >= 2) {
        promises.push(
          fetch(apiUrl(`/api/clientes?busqueda=${encodeURIComponent(q)}&soloIds=1`), {
            // OP-2026-025: sin la sesión de operador el servidor responde 403 y la
            // búsqueda por cliente en el histórico no traía nada.
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
              ...getOperatorSessionHeaders(),
            },
          })
            .then(r => r.ok ? r.json() : [])
            .then(async clients => {
              const ids = (clients || []).map(c => c.id).filter(Boolean)
              if (!ids.length) return []
              // Sin tope de 60 (OP-2026-025): por lotes de 50 clientes (máx. 4 a la vez),
              // y cada lote completo aunque pase de 1000 cotizaciones.
              const lotes = await mapConLimite(chunkIds(ids, 50), 4, chunk => traerTodo(() => {
                let byCliente = supabase.from('cotizaciones').select(selectCols)
                  .in('cliente_id', chunk)
                  .order('actualizado_en', { ascending: false })
                  .order('id')
                if (!esPrivilegiado) byCliente = byCliente.eq('vendedor_id', perfil.id)
                return byCliente
              }).catch(() => []))
              return lotes.flat()
            })
            .catch(() => [])
        )
      }

      // 2b. Por nombre rápido libre (cotizaciones sin cliente, OP-2026-141)
      if (q.length >= 2) {
        let byLibre = supabase.from('cotizaciones').select(selectCols).ilike('cliente_nombre_libre', `%${q}%`).limit(100)
        if (!esPrivilegiado) byLibre = byLibre.eq('vendedor_id', perfil.id)
        promises.push(byLibre.then(r => r.data ?? []).catch(() => []))
      }

      const results = (await Promise.all(promises)).flat()
      // Dedupe por id; más recientes primero (los lotes llegan por separado)
      const rows = [...new Map(results.map(r => [r.id, r])).values()]
        .sort((a, b) => String(b.actualizado_en || '').localeCompare(String(a.actualizado_en || '')))
      if (!rows.length) return []

      // Enriquecer con clientes + vendedores (misma vía que la lista)
      const clienteIds = [...new Set(rows.map(r => r.cliente_id).filter(Boolean))]
      const vendedorIds = [...new Set(rows.map(r => r.vendedor_id).filter(Boolean))]
      const [clientesData, vendedoresRes] = await Promise.all([
        // En tandas de 200: el servidor rechaza más (OP-2026-025)
        lookupClientesPorIds(clienteIds, {
          Authorization: `Bearer ${session?.access_token}`,
          ...getOperatorSessionHeaders(),
        }),
        vendedorIds.length
          ? supabase.from('usuarios').select('id, nombre, color, telefono, rol, markup_pct, es_externo').in('id', vendedorIds)
          : Promise.resolve({ data: [] }),
      ])
      const vendedoresMap = Object.fromEntries((vendedoresRes.error ? [] : vendedoresRes.data ?? []).map(v => [v.id, v]))
      const clientesMap = Object.fromEntries((clientesData ?? []).map(c => [c.id, c]))

      return rows.map(r => ({
        ...r,
        cliente: clientesMap[r.cliente_id] ?? null,
        vendedor: vendedoresMap[r.vendedor_id] ?? null,
      }))
    },
    enabled: enabled && !!perfil && q.length >= 2,
    staleTime: 1000 * 60,
    gcTime: 1000 * 60 * 5,
  })
}

// ─── Cotización individual con items ─────────────────────────────────────────
export function useCotizacion(id) {
  const perfil = useAuthStore(useCallback(s => s.perfil, []))
  const esSupervisor = (perfil?.rol === 'jefe')

  return useQuery({
    queryKey: [...COTIZACIONES_KEY, id],
    queryFn: async () => {
      const tabla = 'cotizaciones'

      // Columnas planas (sin FK joins — cliente y vendedor se buscan por separado)
      const selectFields = 'id, numero, version, cotizacion_raiz_id, cliente_id, cliente_nombre_libre, vendedor_id, transportista_id, vehiculo_id, estado, subtotal_usd, descuento_global_pct, descuento_usd, costo_envio_usd, corte_usd, total_usd, tasa_bcv_snapshot, total_bs_snapshot, notas_cliente, creado_en, actualizado_en, enviada_en, exportada_en'

      const [cotRes, itemsRes] = await Promise.all([
        supabase
          .from(tabla)
          .select(selectFields)
          .eq('id', id)
          .maybeSingle(),
        supabase
          .from('cotizacion_items')
          .select('producto_id, codigo_snap, nombre_snap, unidad_snap, cantidad, precio_unit_usd, precio_personalizado, precio_lista_usd, descuento_pct, total_linea_usd, orden, origen')
          .eq('cotizacion_id', id)
          .order('orden'),
      ])
      if (cotRes.error) throw cotRes.error
      if (itemsRes.error) throw itemsRes.error

      let cot = cotRes.data
      // Cotización eliminada u oculta por RLS — retornar null limpio
      // (la vista muestra "no encontrada" en vez de un TypeError)
      if (!cot) return null

      // Fetch cliente y vendedor por separado (evita problemas de RLS con joins)
      const session = (await supabase.auth.getSession()).data.session
      const lookups = await Promise.all([
        cot.cliente_id
          ? fetch(apiUrl('/api/clientes/lookup'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session?.access_token}`,
                ...getOperatorSessionHeaders(),
              },
              body: JSON.stringify({ ids: [cot.cliente_id] }),
            }).then(r => r.ok ? r.json() : []).catch(() => [])
          : [],
        cot.vendedor_id
          ? supabase.from('usuarios').select('id, nombre, color, telefono, rol, markup_pct, es_externo').eq('id', cot.vendedor_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      const clienteRaw = lookups[0]?.[0] ?? null
      let vendedorCliente = clienteRaw?.vendedor || null

      // Si el cliente tiene vendedor pero no tiene teléfono/rol en el objeto anidado, lo hidratamos
      const vId = clienteRaw?.vendedor_id || clienteRaw?.vendedor?.id
      if (vId && !vendedorCliente?.telefono) {
        const { data: vData } = await supabase
          .from('usuarios')
          .select('id, nombre, color, telefono, rol')
          .eq('id', vId)
          .maybeSingle()
        if (vData) vendedorCliente = vData
      }

      cot = {
        ...cot,
        cliente: clienteRaw ? { ...clienteRaw, vendedor: vendedorCliente } : null,
        vendedor: lookups[1]?.data ?? null,
      }

      return { 
        ...cot, 
        items: (itemsRes.data ?? []).map(it => ({
          ...it,
          origen: it.producto_id ? (it.origen || 'inventario') : 'externo'
        }))
      }
    },
    enabled: !!id && !!perfil,
    staleTime: 1000 * 30,
    gcTime: 1000 * 60 * 5,
  })
}

// ─── Guardar borrador (crear o actualizar) ────────────────────────────────────
// Si cotizacionId es null → crea nueva. Si tiene ID → actualiza.
// OP-2026-069: una cotización nueva viaja con su propia identidad (nuevoId) desde el
// primer intento, para que un reintento o el reenvío desde el equipo no la duplique.
// Solo si NO hay internet se guarda en el equipo (cola) con un ID local temporal (local_XXXX).
// Con internet, si el servidor tarda o falla, se avisa el error y el borrador sigue en pantalla.
export const TIEMPO_ESPERA_GUARDAR_MS = 20000
export function useGuardarBorrador() {
  const qc = useQueryClient()
  const perfil = useAuthStore(useCallback(s => s.perfil, []))

  return useMutation({
    // OP-2026-069: sin conexión, la herramienta de la pantalla pausaba el guardado en silencio
    // (botón "pensando" sin aviso). Con "always" corre igual y, sin red, la cotización
    // queda PENDIENTE en el equipo con aviso claro y se sube sola al volver la conexión.
    networkMode: 'always',
    mutationFn: async ({ cotizacionId = null, nuevoId = null, campos, items }) => {
      // Calcular totales
      const { subtotal, descuentoUsd, totalUsd } = calcTotales(
        items, campos.descuentoGlobalPct, campos.costoEnvioUsd, campos.corteUsd
      )

      const headerData = {
        cliente_id:           campos.clienteId || null,
        cliente_nombre_libre: campos.clienteId ? null : (campos.clienteNombreLibre?.trim() || null),
        transportista_id:     campos.transportistaId || null,
        vehiculo_id:          campos.vehiculoId || null,
        vendedor_id:          campos.vendedorId || perfil.id,
        notas_cliente:        campos.notasCliente?.trim()  || null,
        notas_internas:       campos.notasInternas?.trim() || null,
        descuento_global_pct: 0,
        costo_envio_usd:      round2(Number(campos.costoEnvioUsd)      || 0),
        corte_usd:            round2(Number(campos.corteUsd)           || 0),
        subtotal_usd:         subtotal,
        descuento_usd:        0,
        total_usd:            totalUsd,
        canal_venta:          campos.canal_venta || 'interno',
      }

      const itemRows = items.map((it, idx) => ({
        producto_id:     it.productoId || null,
        codigo_snap:     it.codigoSnap || null,
        nombre_snap:     it.nombreSnap,
        unidad_snap:     it.unidadSnap  || 'und',
        cantidad:        it.cantidad,
        precio_unit_usd: it.precioUnitUsd,
        precio_personalizado: Boolean(it.precioPersonalizado),
        precio_lista_usd: it.precioPersonalizado && it.precioListaUsd != null ? Number(it.precioListaUsd) : null,
        descuento_pct:   0,
        total_linea_usd: round2(it.cantidad * it.precioUnitUsd),
        orden:           idx,
        origen:          it.productoId ? (it.origen || 'inventario') : 'externo', // Fix: usar productoId (camelCase)
      }))

      // Un ID local_ (pendiente en el equipo) no existe en el servidor: se sube como nueva,
      // con la misma identidad (nuevoId), así no se duplica con la copia pendiente.
      const idServidor = String(cotizacionId || '').startsWith('local_') ? null : cotizacionId
      const payload = { cotizacionId: idServidor, headerData, items: itemRows }
      if (!idServidor && nuevoId) payload.nuevoId = nuevoId

      // ─── Intento online ────────────────────────────────────────────────────
      let res, data
      // Con internet se exige el PIN vigente (si venció, se avisa "Vuelve a introducir tu PIN").
      // Sin internet no hace falta: la cola espera el PIN para subirla.
      const headers = navigator.onLine ? await getAuthHeaders() : null
      try {
        if (!navigator.onLine) throw new TypeError('Offline')

        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), TIEMPO_ESPERA_GUARDAR_MS)

        console.log('payload cotizacion (hook)', payload)
        res = await fetch(apiUrl('/api/cotizaciones/guardar'), {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal
        })
        clearTimeout(timeoutId)

        // Servidor con falla (500+): se avisa como error (ya no se guarda a escondidas en el equipo)
        if (res.status >= 500) throw new Error('Error de servidor (5xx)')

        data = await res.json()
        if (!res.ok) {
          console.error('[BACKEND ERROR 400]:', data)
        }
      } catch (err) {
        // Con internet: NO fingir que se guardó. Se avisa y el borrador sigue en pantalla.
        if (navigator.onLine) {
          throw new Error('No se pudo guardar la cotización: el servidor tardó demasiado o tuvo un problema. Tu cotización sigue aquí; pulsa de nuevo para reintentar.')
        }
        // Sin internet → guardar en el equipo (cola) con ID local temporal
        const localId = cotizacionId ?? `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        // Se anota quién la hizo: solo se subirá cuando entre esa persona con su PIN.
        await enqueue('GUARDAR_COTIZACION', { ...payload, cotizacionId: localId, _operadorId: getOperatorSession()?.operatorId || perfil?.id || null })

        if ('serviceWorker' in navigator) {
          // No usamos await aquí porque en desarrollo (localhost) si el SW no está activo,
          // la promesa de .ready nunca se resuelve y cuelga la UI para siempre.
          navigator.serviceWorker.ready.then(reg => {
            if ('SyncManager' in window) {
              reg.sync.register('sync-mutations').catch(() => {})
            }
          }).catch(() => {})
        }

        return { _queued: true, localId }
      }

      if (!res.ok) throw new Error(data.error || 'Error al guardar cotización')
      return { id: data.id }
    },
    onSuccess: async ({ id, _queued, localId }) => {
      if (_queued) {
        showToast(
          '📋 Sin conexión — la cotización quedó PENDIENTE en este equipo. Todavía no está en el sistema: se subirá sola como borrador al volver la conexión; después ábrela y envíala.',
          'warning',
          7000,
        )
        qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
        return localId
      }
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
      return id
    },
  })
}

// ─── Enviar cotización (via Worker API) ──────────────────────────────────────
export function useEnviarCotizacion() {
  const qc = useQueryClient()
  const rol = useAuthStore.getState().perfil?.rol

  return useMutation({
    mutationFn: async ({ cotizacionId, tasaBcv }) => {
      if (!navigator.onLine || String(cotizacionId).startsWith('local_')) {
        throw new Error('Estás offline. La cotización se guardó como borrador local y podrás enviarla al recuperar la conexión.')
      }

      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 8000)

      const headers = await getAuthHeaders()

      try {
        const res = await fetch(apiUrl('/api/cotizaciones/enviar'), {
          method: 'POST',
          headers,
          body: JSON.stringify({ cotizacionId, tasaBcv: Number(tasaBcv) }),
          signal: controller.signal
        })
        clearTimeout(timeoutId)
        const result = await res.json()
        if (!res.ok) throw new Error(result.error || 'Error al enviar cotización')
      } catch (e) {
        clearTimeout(timeoutId)
        if (e.name === 'AbortError' || e.message === 'Failed to fetch') {
          throw new Error('Sin conexión. La cotización se guardó localmente, reintenta enviarla luego.')
        }
        throw e
      }

      // Obtener número, vendedor y total para notificación
      const { data: cot } = await supabase
        .from('cotizaciones')
        .select('numero, version, total_usd, cliente_id, vendedor_id, vendedor:usuarios!cotizaciones_vendedor_id_fkey(nombre)')
        .eq('id', cotizacionId)
        .maybeSingle()

      // Cliente via Worker API (bypasses RLS)
      let clienteNombre = 'cliente'
      let clienteVendedorId = null
      let clienteVendedorNombre = null
      if (cot?.cliente_id) {
        const session2 = (await supabase.auth.getSession()).data.session
        try {
          const cRes = await fetch(apiUrl('/api/clientes/lookup'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session2?.access_token}`,
              ...getOperatorSessionHeaders(),
            },
            body: JSON.stringify({ ids: [cot.cliente_id] }),
          })
          if (cRes.ok) {
            const cData = await cRes.json()
            clienteNombre = cData?.[0]?.nombre ?? 'cliente'
            clienteVendedorId = cData?.[0]?.vendedor_id ?? null
            clienteVendedorNombre = cData?.[0]?.vendedor?.nombre ?? null
          }
        } catch { /* fallback */ }
      }

      const numero        = cot?.numero ? String(cot.numero).padStart(5, '0') : '—'
      const vendedorNombre = cot?.vendedor?.nombre ?? 'vendedor'
      const totalUsd      = Number(cot?.total_usd || 0).toFixed(2)
      const esClienteAjeno = clienteVendedorId && cot?.vendedor_id && clienteVendedorId !== cot.vendedor_id
      return { numero, clienteNombre, vendedorNombre, totalUsd, esClienteAjeno, clienteVendedorNombre }
    },
    onSuccess: async ({ numero, clienteNombre, vendedorNombre, totalUsd, esClienteAjeno, clienteVendedorNombre }) => {
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
      // Guard: si no hay numero, algo falló (evitar Ghost Toast)
      if (!numero || numero === '—') return
      showToast(`Cotización #${numero} enviada`, 'success')
      if (esClienteAjeno) {
        notifyClienteAjeno({ tipo: 'cotizacion', numero, vendedorNombre, clienteNombre, vendedorDueño: clienteVendedorNombre || 'otro vendedor', currentRole: rol })
        sendPushNotification({
          title: 'Cotización con cliente ajeno',
          message: `${vendedorNombre} cotizó con "${clienteNombre}" (de ${clienteVendedorNombre || 'otro vendedor'}) — COT-${numero}`,
          tag: `cliente-ajeno-cot-${numero}`,
          url: '/cotizaciones',
          targetRole: 'jefe',
        })
      }
    },
  })
}

// ─── Anular cotización ────────────────────────────────────────────────────────
export function useAnularCotizacion() {
  const qc = useQueryClient()
  const perfil = useAuthStore.getState().perfil
  const rol = perfil?.rol
  const usuarioNombre = perfil?.nombre ?? 'usuario'

  return useMutation({
    mutationFn: async ({ id, numero }) => {
      const { error } = await supabase
        .from('cotizaciones')
        .update({ estado: 'anulada' })
        .eq('id', id)
        .select('id')
        .single()
      if (error) throw new Error('No se pudo cancelar la cotización. Puede que ya haya sido procesada.')
      return { numero }
    },
    onSuccess: async ({ numero }) => {
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
      showToast(`Cotización #${numero} anulada`, 'warning')
      notifyCotizacionAnulada(numero, usuarioNombre, rol)
      // Aviso a la dirección (el supervisor solo recibe lo suyo)
      sendPushNotification({
        title: '🚫 Cotización Anulada',
        message: `Cotización #${numero} fue anulada`,
        tag: `cotizacion-anulada-${numero}`,
        url: '/cotizaciones',
        targetRole: 'jefe',
      })
    },
  })
}

// ─── Actualizar estado (supervisor) ──────────────────────────────────────────
export function useActualizarEstado() {
  const qc = useQueryClient()
  const usuarioNombre = useAuthStore.getState().perfil?.nombre ?? 'usuario'

  return useMutation({
    mutationFn: async ({ id, estado, numero, clienteNombre, totalUsd, vendedorId }) => {
      const { error } = await supabase
        .from('cotizaciones')
        .update({ estado })
        .eq('id', id)
        .select('id')
        .single()
      if (error) throw new Error(`No se pudo actualizar el estado a ${estado}. Puede que la cotización haya cambiado.`)
      return { estado, numero, clienteNombre, totalUsd, vendedorId }
    },
    onSuccess: async ({ estado, numero, clienteNombre, totalUsd, vendedorId }) => {
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
      // Guard: si no hay numero, algo falló (evitar Ghost Toast)
      if (!numero) return
      showToast(`Cotización #${numero} → ${estado}`, 'success')

      if (estado === 'aceptada' && clienteNombre) {
        notifyCotizacionAceptadaDespacho(numero, clienteNombre, usuarioNombre, 'supervisor')
        sendPushNotification({
          title: '✅ Cotización Aceptada — Lista para Despacho',
          message: `COT-${numero} — ${clienteNombre} lista para crear nota de despacho`,
          tag: `cot-aceptada-despacho-${numero}`,
          url: '/cotizaciones',
          targetRole: 'jefe',
        })
      }
    },
  })
}

// ─── Crear nueva versión de cotización enviada (via Worker API) ────────────────
// 1. Crea un borrador nuevo con version = anterior + 1
// 2. Copia todos los items de la versión anterior
// 3. Devuelve el ID del nuevo borrador
export function useCrearVersion() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (cotizacionId) => {
      const headers = await getAuthHeaders()

      const res = await fetch(apiUrl('/api/cotizaciones/crear-version'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ cotizacionId }),
      })

      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al crear versión')

      return result.id
    },
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
    },
  })
}

// ─── Reabrir cotización para edición (estado → borrador, sin crear versión) ──
export function useReabrirCotizacion() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (cotizacionId) => {
      const headers = await getAuthHeaders()
      const res = await fetch(apiUrl('/api/cotizaciones/reabrir'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ cotizacionId }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al reabrir cotización')
      return result
    },
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
    },
  })
}

// ─── Reciclar cotización (supervisor: rechazada/anulada/vencida → borrador) ──
export function useReciclarCotizacion() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ cotizacionId, vendedorDestinoId }) => {
      const headers = await getAuthHeaders()

      const res = await fetch(apiUrl('/api/cotizaciones/reciclar'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ cotizacionId, vendedorDestinoId }),
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'Error al reciclar cotización')
      }
      return await res.json()
    },
    onSuccess: async ({ id, numero, vendedorDestino }) => {
      qc.invalidateQueries({ queryKey: COTIZACIONES_KEY, exact: false })
      broadcastEntidad('cotizaciones')
      // Guard: si no hay ID, algo falló (evitar Ghost Toast)
      if (!id) return
      const numPad = String(numero).padStart(5, '0')
      showToast(`Cotización reciclada → COT-${numPad} asignada a ${vendedorDestino}`, 'success')
    },
  })
}
