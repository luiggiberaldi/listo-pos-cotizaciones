// src/hooks/useDespachos.js
// Queries y mutations para notas de despacho
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'
import supabase from '../services/supabase/client'
import { apiUrl, getAuthHeaders, chunkIds, traerTodo, mapConLimite, lookupClientesPorIds } from '../services/apiBase'
import { getOperatorSessionHeaders } from '../services/operatorSession'
import useAuthStore from '../store/useAuthStore'
import { authFetch } from '../services/authFetch'
import { broadcastEntidad } from '../services/supabase/realtimeBus'
import { notifyDespachoCreado, notifyStockBajo, notifyDespachoEnRuta, notifyDespachoEntregado, notifyDespachoCancelado } from '../services/notificationService'
import { showToast } from '../components/ui/Toast'
import { crearGeneradorClaveIdempotente } from '../utils/idempotencyKey'

export const DESPACHOS_KEY = ['despachos']

// Peso total por despacho (vista despacho_pesos). Si la vista no existe o falla, la lista se muestra igual sin peso.
// Se pide en tandas de 60 ids para no pasar el límite de largo de la URL.
async function cargarPesosDespachos(ids) {
  const unicos = [...new Set((ids ?? []).filter(Boolean))]
  if (!unicos.length) return {}
  const tandas = []
  for (let i = 0; i < unicos.length; i += 60) tandas.push(unicos.slice(i, i + 60))
  try {
    // Máximo 4 tandas a la vez: una búsqueda sin tope puede traer miles (OP-2026-025)
    const res = await mapConLimite(tandas, 4, t =>
      supabase.from('despacho_pesos').select('despacho_id, peso_total_kg, items_sin_peso, items_total').in('despacho_id', t)
    )
    const mapa = {}
    for (const r of res) if (!r.error) for (const f of r.data ?? []) mapa[f.despacho_id] = f
    return mapa
  } catch {
    return {}
  }
}

// ─── Lista de despachos ─────────────────────────────────────────────────────
export function useDespachos({ estado = '', veTodos: veTodosParam = false, busqueda = '', esHoy = false } = {}) {
  const perfil = useAuthStore(useCallback(s => s.perfil, []))
  const esSupervisor = (perfil?.rol === 'jefe')
  const esLogistica = perfil?.rol === 'logistica'
  const esAdmin = perfil?.rol === 'administracion'
  const esDesarrollador = perfil?.rol === 'desarrollador'
  // Admin siempre ve todos; logística siempre ve todos; supervisor/dev solo si toggle activo
  const veTodos = esAdmin || esLogistica || ((esSupervisor || esDesarrollador) && veTodosParam)

  return useQuery({
    queryKey: [...DESPACHOS_KEY, estado, veTodos, perfil?.id, busqueda, esHoy],
    queryFn: async () => {
      let matchedIds = null

      // OP-2026-025: la búsqueda ya no tiene tope de resultados, así que un texto de
      // 1 sola letra (p. ej. "a") traería casi todos los despachos. Igual que en
      // Cotizaciones, el texto se busca desde 2 caracteres; los números, desde 1.
      const qBusqueda = (busqueda || '').trim()
      const busquedaValida = qBusqueda.length >= 2 || /^\d+$/.test(qBusqueda)
      if (qBusqueda && busquedaValida) {
        const q = qBusqueda
        const promises = []

        // 1. Search by dispatch/quotation numbers
        const numberClean = q.replace(/^(des|cot|dsp|odc)[.\s-]*/i, '').replace(/^0+/g, '')
        const isNum = numberClean && !isNaN(numberClean)
        const numVal = isNum ? parseInt(numberClean, 10) : null

        if (isNum) {
          promises.push(
            supabase.from('notas_despacho').select('id').eq('numero', numVal).then(r => r.data?.map(d => d.id) || [])
          )
          promises.push(
            supabase.from('cotizaciones').select('id').eq('numero', numVal).then(async r => {
              const cotIds = r.data?.map(c => c.id) || []
              if (cotIds.length === 0) return []
              const despRes = await supabase.from('notas_despacho').select('id').in('cotizacion_id', cotIds)
              return despRes.data?.map(d => d.id) || []
            })
          )
        }

        // 2. Search by client via lookup
        const sessionRes = await supabase.auth.getSession()
        const session = sessionRes.data?.session
        if (session?.access_token) {
          promises.push(
            fetch(apiUrl(`/api/clientes?busqueda=${encodeURIComponent(q)}&soloIds=1`), {
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
                ...getOperatorSessionHeaders(),
              }
            })
            .then(r => r.ok ? r.json() : [])
            .then(async clients => {
              const clientIds = clients.map(c => c.id).filter(Boolean)
              if (clientIds.length === 0) return []
              // Troceado en lotes de 50 (mismo patrón que los despachos abajo):
              // una URL con cientos de clientes x2 columnas muere con ERR_FAILED.
              const cliChunks = chunkIds(clientIds, 50)
              // Cada lote se trae completo, aunque pase de 1000 despachos (OP-2026-025).
              const cliDespRes = await mapConLimite(cliChunks, 4, chunk =>
                traerTodo(() => supabase.from('notas_despacho')
                  .select('id')
                  .or(`cliente_id.in.(${chunk.join(',')}),cliente_factura_id.in.(${chunk.join(',')})`)
                  .order('id'))
                  .catch(() => [])
              )
              const cliIds = cliDespRes.flat().map(d => d.id)
              return [...new Set(cliIds)]
            })
            .catch(err => {
              console.error('Error fetching clients in search:', err)
              return []
            })
          )
        }

        // 3. Search by vendor
        promises.push(
          supabase.from('usuarios').select('id').ilike('nombre', `%${q}%`).then(async r => {
            const uIds = r.data?.map(u => u.id) || []
            if (uIds.length === 0) return []
            // Completo aunque el vendedor tenga más de 1000 despachos (OP-2026-025).
            const despRes = await traerTodo(() => supabase.from('notas_despacho').select('id').in('vendedor_id', uIds).order('id'))
            return despRes.map(d => d.id)
          }).catch(() => [])
        )

        // 4. Match in notes/references
        promises.push(
          traerTodo(() => supabase.from('notas_despacho').select('id').or(`notas.ilike.%${q}%,referencia_pago.ilike.%${q}%`).order('id'))
            .then(filas => filas.map(d => d.id))
            .catch(() => [])
        )

        const results = await Promise.all(promises)
        matchedIds = [...new Set(results.flat())]
      }

      if (matchedIds !== null && matchedIds.length === 0) {
        return []
      }

      const crearQuery = () => supabase
        .from('notas_despacho')
        .select(`
          id, numero, cotizacion_id, estado, tiene_prestamos, tiene_devoluciones,
          total_usd, flete_usd, corte_usd, descuento_total_usd,
          flete_neto_transportista_usd, flete_pct_aplicado, flete_pagado,
          flete_comisionable, flete_estado_destino_snapshot, flete_regla_aplicada,
          direccion_envio_estado, direccion_envio_ciudad, direccion_envio_direccion, notas, notas_titulo, forma_pago,
          referencia_pago, forma_pago_cliente,
          creado_en, actualizado_en, despachada_en, entregada_en, aprobado_por_nombre,
          cliente_id, cliente_factura_id, vendedor_id, transportista_id, vehiculo_id, vehiculo_origen,
          items_count:notas_despacho_items(count),
          items_precio_pers:notas_despacho_items(precio_personalizado),
          transportista:transportistas!notas_despacho_transportista_id_fkey(id, nombre, rif, telefono, color, color_batea, vehiculo, placa_chuto, placa_batea, es_local, vehiculo_habitual_id),
          vehiculo_viaje:vehiculos!notas_despacho_vehiculo_id_fkey(id, codigo, nombre, modelo, placa, placa_batea, color_batea, capacidad_kg),
          cliente:clientes!notas_despacho_cliente_id_fkey(id, nombre, estado, ciudad),
          cotizacion:cotizaciones!notas_despacho_cotizacion_id_fkey(id, numero, version),
          seguimiento:seguimiento_operativo(id, prioridad, fijada)
        `)
        .order(estado ? 'actualizado_en' : 'numero', { ascending: false })

      // Filtros comunes a cada consulta (se aplican también a cada lote de ids).
      const aplicarFiltros = (q) => {
        if (esHoy) {
          const start = new Date()
          start.setHours(0, 0, 0, 0)
          const end = new Date()
          end.setHours(23, 59, 59, 999)
          q = q.gte('creado_en', start.toISOString()).lte('creado_en', end.toISOString())
        }
        if (estado) q = q.eq('estado', estado)
        // Logística solo ve despachos aprobados (despachada/entregada), NO pendientes
        if (esLogistica && !estado) q = q.in('estado', ['despachada', 'entregada'])
        // Vendedores solo ven sus propios despachos; logística/admin/supervisor ven todos
        if (!veTodos) q = q.eq('vendedor_id', perfil.id)
        return q
      }

      const campoOrden = estado ? 'actualizado_en' : 'numero'
      let data, error
      if (matchedIds !== null) {
        // Búsqueda: SIN tope de resultados (OP-2026-025; antes se cortaba en 200).
        // Lotes de 50 ids para no armar URLs gigantes, máximo 4 consultas a la vez.
        const matchedChunks = chunkIds(matchedIds, 50)
        if (matchedChunks.length === 0) return []
        const results = await mapConLimite(matchedChunks, 4, chunk =>
          aplicarFiltros(crearQuery().in('id', chunk))
        )
        error = results.find(r => r.error)?.error
        data = results.flatMap(r => r.data || [])
        data.sort((a, b) => (a[campoOrden] === b[campoOrden] ? 0 : (b[campoOrden] > a[campoOrden] ? 1 : -1)))
      } else {
        let query = aplicarFiltros(crearQuery())
        // Lista normal (sin texto): solo los 200 más recientes, para que abra rápido.
        if (!esHoy) query = query.limit(200)
        ;({ data, error } = await query)
      }
      if (error) throw error
      if (!data?.length) return []

      // Fetch clientes via Worker API (service key, bypasses RLS)
      const clienteIds = [...new Set([
        ...data.map(r => r.cliente_id),
        ...data.map(r => r.cliente_factura_id),
      ].filter(Boolean))]
      // Siempre cargar vendedores por separado (el join puede fallar por RLS)
      const vendedorIds = [...new Set(data.map(r => r.vendedor_id).filter(Boolean))]

      const session = (await supabase.auth.getSession()).data.session

      const VENDEDOR_COLS = 'id, nombre, color, telefono, rol, markup_pct, comision_pct, comision_pct_cabilla, es_externo, codigo'

      // 1. Cargar clientes y vendedores de los despachos EN PARALELO
      //    (antes era en serie: 3 viajes → ahora 1 tanda + 1 condicional)
      //    El lookup de clientes degrada a [] si falla: la lista se muestra
      //    con "cliente: —" en vez de fallar completa.
      const [clientesData, vendedoresDespRes, pesosPorDespacho] = await Promise.all([
        // En tandas de 200: el servidor rechaza más y la lista quedaba con "cliente: —" (OP-2026-025)
        lookupClientesPorIds(clienteIds, {
          Authorization: `Bearer ${session?.access_token}`,
          ...getOperatorSessionHeaders(),
        }),
        vendedorIds.length
          ? supabase.from('usuarios').select(VENDEDOR_COLS).in('id', vendedorIds)
          : Promise.resolve({ data: [] }),
        cargarPesosDespachos(data.map(r => r.id)),
      ])

      const vendedoresMap = Object.fromEntries(
        (vendedoresDespRes.error ? [] : vendedoresDespRes.data ?? []).map(v => [v.id, v])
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

      return data.map(r => ({
        ...r,
        cliente: clientesMap[r.cliente_id] ?? null,
        cliente_factura: clientesMap[r.cliente_factura_id] ?? null,
        vendedor: vendedoresMap[r.vendedor_id] ?? r.vendedor ?? null,
        peso_info: pesosPorDespacho[r.id] ?? null,
        tiene_precio_personalizado: Array.isArray(r.items_precio_pers) && r.items_precio_pers.some(it => Boolean(it.precio_personalizado)),
      }))
    },
    enabled: !!perfil,
    staleTime: 1000 * 60 * 5,
    // gcTime heredado del global (24h) — debe ser >= maxAge del persister
    // para que los despachos sobrevivan en el caché offline de IndexedDB
  })
}

// ─── Chequeo de stock/ítems por lote para las tarjetas ──────────────────────
// Antes cada DespachoCard pendiente/despachada hacía 2 queries propias al
// montar (N+1: 50 tarjetas = 100 queries). Ahora la vista hace 2 tandas
// para TODOS los despachos visibles y reparte los datos por props.
export function useStockCheckDespachos(despachos = [], { enabled = true } = {}) {
  const ids = despachos
    .filter(d => ['pendiente', 'despachada'].includes(d.estado))
    .map(d => d.id)
  const idsKey = [...ids].sort().join(',')

  return useQuery({
    queryKey: [...DESPACHOS_KEY, 'stock-check', idsKey],
    queryFn: async () => {
      if (!ids.length) return { itemsPorDespacho: {}, prodsMap: {} }

      // 1. Items de todos los despachos visibles (lotes de 100 en paralelo)
      const batches = []
      for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100))
      const results = await Promise.all(batches.map(batch =>
        supabase
          .from('notas_despacho_items')
          .select('despacho_id, id, producto_id, codigo_snap, nombre_snap, unidad_snap, cantidad, precio_unit_usd, precio_personalizado, precio_lista_usd, total_linea_usd, orden, es_prestamo, productos(categoria)')
          .in('despacho_id', batch)
          .order('orden')
      ))
      const items = []
      for (const r of results) {
        if (r.error) throw r.error
        items.push(...(r.data ?? []))
      }
      const itemsPorDespacho = {}
      for (const it of items) {
        const mapped = { ...it, categoria: it.productos?.categoria || '' }
        if (!itemsPorDespacho[it.despacho_id]) itemsPorDespacho[it.despacho_id] = []
        itemsPorDespacho[it.despacho_id].push(mapped)
      }

      // 2. Stock físico de todos los productos referenciados (release 17: ya no
      // existe stock comprometido — el egreso ocurre al aprobar, así que el
      // stock_actual ES el stock real que valida el aviso de la UI.
      const pids = [...new Set(items.map(it => it.producto_id).filter(Boolean))]
      const prodsMap = {}
      if (pids.length) {
        const pBatches = []
        for (let i = 0; i < pids.length; i += 200) pBatches.push(pids.slice(i, i + 200))
        const pResults = await Promise.all(pBatches.map(batch =>
          supabase.from('productos').select('id, stock_actual, stock_minimo, categoria').in('id', batch)
        ))
        for (const r of pResults) {
          if (r.error) throw r.error
          for (const p of (r.data ?? [])) prodsMap[p.id] = p
        }
      }
      return { itemsPorDespacho, prodsMap }
    },
    enabled: enabled && ids.length > 0,
    staleTime: 1000 * 60 * 2,
    gcTime: 1000 * 60 * 10,
  })
}

// ─── Crear nota de despacho (via Worker API) ───────────────────────────────
export function useCrearDespacho() {
  const qc = useQueryClient()
  const perfil = useAuthStore.getState().perfil
  const rol = perfil?.rol
  const usuarioNombre = perfil?.nombre ?? 'usuario'

  return useMutation({
    mutationFn: async ({ cotizacionId, clienteId = null, notas = null, formaPago = null, transportistaId = null, fleteUsd = 0, corteUsd = 0, referenciaPago = null, formaPagoCliente = null, clienteFacturaId = null, direccionEnvioDireccion = null, direccionEnvioCiudad = null, direccionEnvioEstado = null, vehiculoId = null, actualizarVehiculoHabitual = false, numeroCotizacion, clienteNombre }) => {
      const res = await authFetch('/api/despachos/crear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cotizacionId, clienteId: clienteId || null, notas: notas || null, formaPago: formaPago || null, transportistaId: transportistaId || null, fleteUsd: Number(fleteUsd) || 0, corteUsd: Number(corteUsd) || 0, referenciaPago: referenciaPago || null, formaPagoCliente: formaPagoCliente || null, clienteFacturaId: clienteFacturaId || null, direccionEnvioDireccion: direccionEnvioDireccion || null, direccionEnvioCiudad: direccionEnvioCiudad || null, direccionEnvioEstado: direccionEnvioEstado || null, vehiculoId: vehiculoId || null, actualizarVehiculoHabitual: !!actualizarVehiculoHabitual }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al crear despacho')

      const despachoId = result.id

      return {
        id: despachoId,
        numeroCotizacion: result.numeroCotizacion || numeroCotizacion,
        clienteNombre: result.clienteNombre || clienteNombre
      }
    },
    onSuccess: async (data, variables) => {
      const id = data?.id
      if (!id) return
      if (data?.avisoVehiculo) showToast.warning?.(data.avisoVehiculo)

      const numCot = data?.numeroCotizacion || variables?.numeroCotizacion
      const cliNom = data?.clienteNombre || variables?.clienteNombre

      const displayNum = numCot ? (typeof numCot === 'number' ? String(numCot).padStart(5, '0') : String(numCot).replace(/^(COT-|DES-)/i, '')) : '—'
      const displayCliente = cliNom || 'cliente'

      let esCod = false
      try {
        const fp = typeof variables?.formaPago === 'string' ? JSON.parse(variables.formaPago) : (variables?.formaPago || [])
        if (Array.isArray(fp)) {
          esCod = fp.some(f => f.metodo === 'Cobro a destino')
        }
      } catch { /* forma de pago opcional; conservar el valor por defecto */ }

      qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      qc.invalidateQueries({ queryKey: ['stock_por_aprobar'], exact: false })
      qc.invalidateQueries({ queryKey: ['comisiones'], exact: false })
      qc.invalidateQueries({ queryKey: ['cotizaciones'], exact: false })
      qc.invalidateQueries({ queryKey: ['cuentas-cobrar'] })
      // OP-2026-143: crear un despacho nace en estado 'pendiente' (no descuenta stock_actual aún,
      // solo suma a stock_por_aprobar). Evita re-descargar los 503 productos (328 KB) en cada equipo.
      broadcastEntidad(['despachos', 'comisiones', 'cotizaciones', 'cuentas'])
      showToast('Nota de despacho creada', 'success')
      notifyDespachoCreado(displayNum, displayCliente, usuarioNombre, rol, perfil?.id, esCod)
    },
  })
}

// ─── Actualizar estado de despacho (via Worker API) ────────────────────────
const ESTADO_LABELS = { pendiente: 'Pendiente', despachada: 'Despachada', entregada: 'Entregada', anulada: 'Anulada' }

export function useActualizarEstadoDespacho() {
  const qc = useQueryClient()
  const perfil = useAuthStore.getState().perfil
  const rol = perfil?.rol
  const usuarioNombre = perfil?.nombre ?? 'usuario'
  const claveGenRef = useRef(null)
  const obtenerClaveGen = () => (claveGenRef.current ??= crearGeneradorClaveIdempotente())

  const firmaEstado = (vars) => JSON.stringify({
    despachoId: vars?.despachoId || '',
    nuevoEstado: vars?.nuevoEstado || '',
    motivoDevolucion: vars?.motivoDevolucion || '',
    motivoAnulacion: vars?.motivoAnulacion || '',
    destinoPagos: vars?.destinoPagos || '',
    destinoPagoAnotado: vars?.destinoPagoAnotado || '',
  })

  return useMutation({
    mutationFn: async (vars) => {
      const { despachoId, nuevoEstado, numeroCotizacion, clienteNombre, vendedorId = null, motivoDevolucion = null, motivoAnulacion = null, tasaBcv = null, destinoPagos = null, destinoPagoAnotado = null, idempotencyKey: explicitKey = null } = vars
      const firma = firmaEstado(vars)
      const claveGen = obtenerClaveGen()
      const idempotencyKey = explicitKey || claveGen.resolver(firma)
      const body = { despachoId, nuevoEstado, idempotencyKey }
      if (motivoDevolucion) body.motivo_devolucion = motivoDevolucion
      if (motivoAnulacion) body.motivo_anulacion = motivoAnulacion
      // OP-2026-052: decisión sobre los pagos al reabrir (destinoPagos) o anular (destinoPagoAnotado)
      if (destinoPagos) body.destinoPagos = destinoPagos
      if (destinoPagoAnotado) body.destinoPagoAnotado = destinoPagoAnotado
      if (tasaBcv && Number(tasaBcv) > 0) body.tasaBcv = Number(tasaBcv)

      const res = await authFetch('/api/despachos/estado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(body),
      })
      const result = await res.json()
      if (!res.ok) {
        if ([400, 403, 404, 409].includes(res.status)) claveGen.limpiar(firma)
        const e = new Error(result.error || 'Error al cambiar estado del despacho')
        e.code = result.code || null
        e.pagos = result.pagos || null
        throw e
      }
      claveGen.limpiar(firma)
      return { nuevoEstado, numeroCotizacion, clienteNombre, vendedorId, abonosDevolucionAnulados: result.abonos_devolucion_anulados ?? null, creditoAnuladoUsd: result.credito_anulado_usd ?? null, pagosReabrir: result.pagos_reabrir ?? null, pagosAnular: result.pagos_anular ?? null }
    },
    // Optimistic update: reflect state change immediately in UI
    onMutate: async ({ despachoId, nuevoEstado }) => {
      await qc.cancelQueries({ queryKey: DESPACHOS_KEY })
      const previousQueries = qc.getQueriesData({ queryKey: DESPACHOS_KEY })
      qc.setQueriesData({ queryKey: DESPACHOS_KEY }, (old) => {
        if (!Array.isArray(old)) return old
        return old.map(d => d.id === despachoId ? {
          ...d,
          estado: nuevoEstado,
          ...(nuevoEstado === 'despachada' ? { despachada_en: new Date().toISOString() } : {}),
          ...(nuevoEstado === 'entregada' ? { despachada_en: d.despachada_en || new Date().toISOString(), entregada_en: new Date().toISOString() } : {}),
        } : d)
      })
      return { previousQueries }
    },
    onError: (error, _vars, context) => {
      // Rollback on error
      if (context?.previousQueries) {
        context.previousQueries.forEach(([key, data]) => qc.setQueryData(key, data))
      }
      // La decisión sobre los pagos la muestra el propio modal (OP-2026-052)
      if (error?.code !== 'DECISION_PAGOS_REQUERIDA') showToast(error.message || 'Error al cambiar estado del despacho', 'error')
    },
    onSuccess: ({ nuevoEstado, numeroCotizacion, clienteNombre, vendedorId, abonosDevolucionAnulados, creditoAnuladoUsd, pagosReabrir, pagosAnular }) => {
      if (pagosReabrir?.destino === 'saldo_favor' && Number(pagosReabrir.pasado_a_saldo_favor) > 0) {
        showToast(`Despacho reabierto · $${Number(pagosReabrir.pasado_a_saldo_favor).toFixed(2)} pasados a saldo a favor del cliente`, 'success', 6000)
      } else if (pagosReabrir?.destino === 'mantener') {
        showToast('Despacho reabierto · los pagos siguen en la cuenta del cliente', 'success', 6000)
      }
      if (pagosAnular?.destino === 'saldo_favor') {
        showToast(`Despacho anulado · $${Number(pagosAnular.total_anotado).toFixed(2)} pasados a saldo a favor del cliente`, 'success', 6000)
      }
      // Reversión consciente de devoluciones (release 06): toast con el efecto exacto en CxC.
      if (['pendiente', 'anulada'].includes(nuevoEstado) && (abonosDevolucionAnulados > 0 || (creditoAnuladoUsd ?? 0) > 0)) {
        const partes = []
        if (abonosDevolucionAnulados > 0) partes.push(`${abonosDevolucionAnulados} abono${abonosDevolucionAnulados !== 1 ? 's' : ''} de devolución anulado${abonosDevolucionAnulados !== 1 ? 's' : ''}`)
        if ((creditoAnuladoUsd ?? 0) > 0) partes.push(`crédito de $${Number(creditoAnuladoUsd).toFixed(2)} anulado`)
        showToast(`Despacho revertido · ${partes.join(' · ')} · CxC como antes de la devolución`, 'success', 5000)
      } else {
        showToast(`Despacho marcado como ${ESTADO_LABELS[nuevoEstado] || nuevoEstado}`, 'success')
      }

      const num = numeroCotizacion ? (typeof numeroCotizacion === 'number' ? String(numeroCotizacion).padStart(5, '0') : String(numeroCotizacion).replace(/^(COT-|DES-)/i, '')) : '—'
      const cliente = clienteNombre || 'cliente'

      if (nuevoEstado === 'despachada') {
        notifyDespachoEnRuta(num, cliente, usuarioNombre, rol, perfil?.id, vendedorId)
      } else if (nuevoEstado === 'entregada') {
        notifyDespachoEntregado(num, cliente, usuarioNombre, rol, perfil?.id, vendedorId)
      } else if (nuevoEstado === 'anulada') {
        notifyDespachoCancelado(num, cliente, usuarioNombre, rol, perfil?.id)
      }
    },
    onSettled: (_data, _error, variables) => {
      // Pequeño delay para que el Worker haya comprometido el cambio de estado
      // OP-2026-143: no invalidar ni emitir 'clientes' aquí (cierra el hueco de OP-2026-138):
      // cualquier cambio en saldo_pendiente/saldo_a_favor se parchea en 0 bytes vía postgres_changes
      // y la ficha abierta se refresca con ['cliente-fresco'] (<1 KB vs ~1 MB de los 1.424 clientes).
      setTimeout(() => {
        qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
        qc.invalidateQueries({ queryKey: ['inventario'], exact: false })
        qc.invalidateQueries({ queryKey: ['stock_por_aprobar'], exact: false })
        qc.invalidateQueries({ queryKey: ['comisiones'], exact: false })
        qc.invalidateQueries({ queryKey: ['cotizaciones'], exact: false })
        qc.invalidateQueries({ queryKey: ['reporte-ventas'] })
        qc.invalidateQueries({ queryKey: ['dashboard_metrics'] })
        qc.invalidateQueries({ queryKey: ['cliente-fresco'], exact: false })
        qc.invalidateQueries({ queryKey: ['cuentas-cobrar'], exact: false })
        const entidades = ['despachos', 'inventario', 'comisiones', 'cotizaciones', 'cuentas']
        // Si solo se marcó 'entregada' desde ya despachada o similares, igual mantenemos 'inventario'
        // en cambios de estado porque pendiente→entregada directa sí descuenta stock.
        void variables
        broadcastEntidad(entidades)
      }, 400)
    },
  })
}

// ─── Editar despacho pendiente (pago, transportista, notas) ─────────────────
export function useEditarDespacho() {
  const qc = useQueryClient()

  return useMutation({
    // soloPagoEntregado: vía especial para corregir SOLO los métodos de pago de un despacho
    // entregado (administración/jefe/desarrollador). En ese modo el body debe llevar únicamente
    // despachoId, formaPago, formaPagoCliente y referenciaPago: el servidor rechaza la operación
    // completa si llega cualquier otro campo (flete, transportista, notas, cliente, dirección).
    mutationFn: async ({ despachoId, formaPago, formaPagoCliente, referenciaPago, transportistaId, fleteUsd, corteUsd, notas, notasTitulo, clienteId, direccionEnvioDireccion, direccionEnvioCiudad, direccionEnvioEstado, soloPagoEntregado, vehiculoId, actualizarVehiculoHabitual = false }) => {
      const res = await authFetch('/api/despachos/editar-pago', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ despachoId, formaPago, formaPagoCliente, referenciaPago, transportistaId, fleteUsd, corteUsd, notas, notasTitulo, clienteId, direccionEnvioDireccion, direccionEnvioCiudad, direccionEnvioEstado, soloPagoEntregado, vehiculoId, actualizarVehiculoHabitual: !!actualizarVehiculoHabitual }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al editar despacho')
      return result
    },
    onSuccess: async () => {
      showToast('Despacho actualizado', 'success')
      qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      qc.invalidateQueries({ queryKey: ['reporte-ventas'] })
      qc.invalidateQueries({ queryKey: ['dashboard_metrics'] })
      qc.invalidateQueries({ queryKey: ['cliente-fresco'], exact: false })
      qc.invalidateQueries({ queryKey: ['cuentas-cobrar'], exact: false })
      // OP-2026-143: no emitir 'clientes' (saldos se parchean en memoria en 0 bytes).
      broadcastEntidad(['despachos', 'cuentas'])
    },
    onError: (error) => {
      showToast(error.message || 'Error al editar despacho', 'error')
    },
  })
}

// ─── Editar ítems de despacho a profundidad (administracion) ────────────────
export function useEditarItemsDespacho() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ despachoId, items, pagos, destinoPagos = null }) => {
      console.group('[DEEP_EDIT][NETWORK_TRACE]')
      console.log('Request body at mutation boundary', { despachoId, itemCount: Array.isArray(items) ? items.length : null, items, pagos })
      // OP-2026-053: destinoPagos ('mantener' | 'saldo_favor') cuando la edición deja pagos sin deuda
      const body = JSON.stringify({ despachoId, items, pagos, ...(destinoPagos ? { destinoPagos } : {}) })
      console.log('Serialized request body', JSON.parse(body))
      const res = await authFetch('/api/despachos/editar-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      const result = await res.json()
      if (!res.ok) {
        const e = new Error(result.error || 'Error al editar ítems del despacho')
        e.code = result.code || null
        e.pagos = result.pagos || null
        throw e
      }
      return result
    },
    onSuccess: async (result) => {
      const pasado = Number(result?.cxc?.pasado_a_saldo_favor || 0)
      showToast(pasado > 0
        ? `Ítems del despacho actualizados · $${pasado.toFixed(2)} pasados a saldo a favor del cliente`
        : 'Ítems del despacho actualizados con éxito', 'success', 5000)
      qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      qc.invalidateQueries({ queryKey: ['inventario'], exact: false })
      qc.invalidateQueries({ queryKey: ['stock_por_aprobar'], exact: false })
      qc.invalidateQueries({ queryKey: ['dashboard_metrics'] })
      qc.invalidateQueries({ queryKey: ['cliente-fresco'], exact: false })
      qc.invalidateQueries({ queryKey: ['cuentas-cobrar'], exact: false })
      // OP-2026-143: no emitir 'clientes' (saldos se parchean en memoria en 0 bytes).
      broadcastEntidad(['despachos', 'inventario', 'cuentas'])
    },
    onError: (error) => {
      // La decisión sobre los pagos la pregunta el propio modal (OP-2026-053)
      if (error?.code !== 'DECISION_PAGOS_REQUERIDA') showToast(error.message || 'Error al editar ítems', 'error')
    },
  })
}

// ─── Corregir códigos de productos externos antes de aprobar ────────────────
// Operación ligera: solo cambia el texto del código de líneas externas de un
// despacho aún pendiente. No toca inventario, precios ni pagos.
export function useEditarCodigosExternos() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ despachoId, codigos }) => {
      const res = await authFetch('/api/despachos/editar-codigos-externos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ despachoId, codigos }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al corregir códigos de productos externos')
      return result
    },
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      qc.invalidateQueries({ queryKey: ['reporte-ventas'] })
      broadcastEntidad(['despachos'])
    },
    onError: (error) => {
      showToast(error.message || 'Error al corregir códigos', 'error')
    },
  })
}

// ─── Reciclar despacho anulado → cotización borrador (via Worker API) ────────
export function useReciclarDespacho() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (despachoId) => {
      const res = await authFetch('/api/despachos/reciclar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ despachoId }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Error al reciclar despacho')
      return result.id
    },
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      qc.invalidateQueries({ queryKey: ['cotizaciones'], exact: false })
      qc.invalidateQueries({ queryKey: ['stock_por_aprobar'], exact: false })
      broadcastEntidad(['despachos', 'cotizaciones'])
    },
  })
}

// ─── Devolución parcial de despacho entregado (administracion/logistica) ────
export function useDevolucionParcialDespacho() {
  const qc = useQueryClient()
  const claveGenRef = useRef(null)
  const obtenerClaveGen = () => (claveGenRef.current ??= crearGeneradorClaveIdempotente())

  return useMutation({
    mutationFn: async ({
      despachoId,
      items,
      motivo,
      generarReemplazo,
      exchangeItems,
      pagosDiferencia,
      destinoSaldo,
      pagosReembolso,
      reembolsoMetodo,
      reembolsoReferencia,
      reembolsoMonto,
      anularAbonoId,
      acreditarDonacion,
      motivoAcreditarDonacion,
      idempotencyKey: explicitKey = null,
    }) => {
      const firma = JSON.stringify({ despachoId, items, motivo, generarReemplazo, exchangeItems, pagosDiferencia, destinoSaldo, pagosReembolso, anularAbonoId, acreditarDonacion })
      const claveGen = obtenerClaveGen()
      const idempotencyKey = explicitKey || claveGen.resolver(firma)
      const res = await authFetch('/api/despachos/devolucion-parcial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          despachoId,
          items,
          motivo,
          generarReemplazo,
          // OP-2026-054: autorización para dar crédito por mercancía donada
          ...(acreditarDonacion ? { acreditarDonacion: true, motivoAcreditarDonacion } : {}),
          exchangeItems,
          pagosDiferencia: Array.isArray(pagosDiferencia) ? pagosDiferencia : [],
          destinoSaldo,
          pagosReembolso: Array.isArray(pagosReembolso) ? pagosReembolso : [],
          reembolsoMetodo,
          reembolsoReferencia,
          reembolsoMonto,
          // OP-2026-042: abono manual que el operador confirmó que era esta devolución
          anularAbonoId: anularAbonoId || null,
          idempotencyKey,
        }),
      })
      const result = await res.json()
      if (!res.ok) {
        if ([400, 403, 404, 409].includes(res.status)) claveGen.limpiar(firma)
        throw new Error(result.error || 'Error al registrar devolución parcial')
      }
      claveGen.limpiar(firma)
      return result
    },
    onSuccess: async (result) => {
      // Toast detallado con el efecto real en CxC (campos de la RPC atómica)
      let msg = 'Devolución parcial registrada con éxito'
      try {
        const balance = Number(result?.balanceNetoUsd ?? result?.balance_neto_usd) || 0
        const abono = Number(result?.abono_monto) || 0
        const credito = Number(result?.credito_monto) || 0
        const reembolso = Number(result?.reembolsoTotalUsd) || 0
        const partes = []
        if (balance < 0) {
          if (abono > 0) partes.push(`deuda reducida $${abono.toFixed(2)}`)
          if (credito > 0) partes.push(`saldo a favor $${credito.toFixed(2)}`)
          if (reembolso > 0) partes.push(`reembolso en efectivo $${reembolso.toFixed(2)}`)
          if (result?.abono_anulado) partes.push(`abono anulado $${Number(result.abono_anulado.monto_usd || 0).toFixed(2)}`)
          if (partes.length === 0) partes.push('sin efecto financiero')
        } else if (balance > 0) {
          partes.push(`cargo por diferencia $${balance.toFixed(2)}`)
        }
        if (partes.length > 0) msg = `Devolución registrada: ${partes.join(' · ')}`
      } catch { /* fallback al mensaje genérico */ }
      showToast(msg, 'success')
      qc.invalidateQueries({ queryKey: ['despachos'], exact: false })
      qc.invalidateQueries({ queryKey: ['inventario'], exact: false })
      qc.invalidateQueries({ queryKey: ['cliente-fresco'], exact: false })
      qc.invalidateQueries({ queryKey: ['cuentas-cobrar'], exact: false })
      qc.invalidateQueries({ queryKey: ['cotizaciones'], exact: false })
      qc.invalidateQueries({ queryKey: ['reporte-ventas'], exact: false })
      qc.invalidateQueries({ queryKey: ['dashboard_metrics'] })
      // OP-2026-143: no emitir 'clientes' (saldos se parchean en memoria en 0 bytes).
      broadcastEntidad(['despachos', 'inventario', 'cuentas', 'cotizaciones'])
    },
    onError: (error) => {
      showToast(error.message || 'Error al registrar devolución', 'error')
    },
  })
}

