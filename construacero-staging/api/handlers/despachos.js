import { json, jsonError, isValidUuid, isSameOriginRequest } from '../lib/utils.js'
import { validateOperator, SUPER_ADMIN_UUID } from '../lib/auth.js'
import { avisarDespacho } from '../lib/notificarPush.js';
import { registrarAuditoria } from '../lib/audit.js'
import { recalcularSaldoPendienteCliente } from '../lib/cxcUtils.js'
import { calcularDescuentoValido } from '../lib/descuentoUtils.js'
import { calcularComisionConDescuentos, reconciliarComisionConDescuento } from '../lib/comisionUtils.js'
import { tieneZonaHoraria } from '../lib/fechaEntrega.js'
import { esRolVendedor, validarEdicionVendedor } from '../../src/utils/edicionVendedorDespacho.js'
import { guardarVehiculoHabitual, validarVehiculoDeCuenta } from './vehiculos.js'
import { pendienteDeDespacho, pendienteSoloEnlazado, abonosQueCubrenDespacho, abonoAnulableEnDevolucion } from '../../src/utils/cxcReparto.js'
import { valorDevolucionAcreditable } from '../../src/utils/donacionDevolucion.js'
import { errorCruceSinExplicacion } from '../../src/utils/formaPagoReglas.js'

function resolverIdempotencyKey(request, body) {
  const fromBody = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : ''
  const fromHeader = (request.headers.get('Idempotency-Key') || '').trim()
  return fromBody || fromHeader || crypto.randomUUID()
}

function errorReglaFlete(errorText, request, mensajeFallback) {
  const text = String(errorText || '')
  if (text.includes('DESTINO_ESTADO_REQUERIDO')) {
    return jsonError('Debe indicar el estado de destino para calcular la comisión del chofer local.', 400, request)
  }
  if (text.includes('FLETE_YA_PAGADO')) {
    return jsonError('El flete ya fue liquidado. Revierta el pago antes de modificar chofer, flete o destino.', 400, request)
  }
  if (text.includes('FLETE_NO_COMISIONABLE')) {
    return jsonError('El flete de Carabobo pertenece a la nómina externa y no puede liquidarse aquí.', 400, request)
  }
  if (text.includes('CONFIG_TRANSPORTISTA_NO_DISPONIBLE')) {
    return jsonError('Configure la comisión de choferes locales antes de registrar un flete fuera de Carabobo.', 400, request)
  }
  return jsonError(mensajeFallback, 500, request)
}

const ROLES_CAMBIO_FECHA_ENTREGA = new Set(['administracion', 'jefe', 'logistica', 'desarrollador'])
const LEGACY_DISABLED = false

async function replayStagingOperation({ env, headers, cuentaId, idempotencyKey, nuevoEstado, request }) {
  if (!cuentaId || !isValidUuid(idempotencyKey)) return null

  const expectedType = nuevoEstado === 'entregada'
    ? 'dispatch_delivery_financial'
    : ['pendiente', 'despachada', 'anulada'].includes(nuevoEstado)
      ? 'revertir_entrega_finanzas'
      : null
  if (!expectedType) return null

  try {
    const response = await fetch(
      `${env.SUPABASE_URL}/rest/v1/inventario_operaciones_staging?cuenta_id=eq.${cuentaId}&idempotency_key=eq.${idempotencyKey}&select=operacion_tipo,resultado&limit=1`,
      { headers },
    )
    if (!response.ok) return null
    const [operation] = await response.json()
    if (!operation) return null

    if (operation.operacion_tipo !== expectedType) {
      return jsonError('Idempotency-Key ya fue utilizada para otra operación.', 409, request)
    }

    const cached = operation.resultado
    if (!cached || cached.ok !== true) {
      return jsonError('La operación idempotente quedó incompleta; no se repetirá la mutación.', 409, request)
    }
    if (cached.nuevo_estado && cached.nuevo_estado !== nuevoEstado) {
      return jsonError('Idempotency-Key reutilizada con un estado diferente.', 409, request)
    }

    return json({
      ...cached,
      ok: true,
      nuevoEstado: cached.nuevo_estado || nuevoEstado,
      idempotencyKey,
      idempotent: true,
    }, 200, request)
  } catch (error) {
    console.warn('[DESPACHOS] No se pudo consultar replay de operación staging:', error?.message)
    return null
  }
}

function errorCambioFechaEntrega(detail, request) {
  const text = String(detail || '')
  if (text.includes('ROL_NO_PERMITIDO') || text.includes('ACTOR_NO_VALIDO')) {
    return jsonError('No tienes permiso para corregir la fecha efectiva de entrega.', 403, request)
  }
  if (text.includes('DESPACHO_NO_ENCONTRADO')) {
    return jsonError('Despacho no encontrado en tu cuenta.', 404, request)
  }
  if (text.includes('COMISION_PAGADA')) {
    return jsonError('La comisión ya tiene un pago registrado; esta corrección requiere un proceso financiero separado.', 409, request)
  }
  if (text.includes('IDEMPOTENCY')) {
    return jsonError('La clave de idempotencia no es válida.', 400, request)
  }
  if (text.includes('ESTADO_INVALIDO') || text.includes('SIN_CAMBIO')) {
    return jsonError('Solo se puede corregir un despacho entregado y con una fecha diferente.', 409, request)
  }
  if (text.includes('FECHA_ENTREGA_')) {
    return jsonError('La fecha no cumple la cronología del despacho.', 422, request)
  }
  return jsonError('No se pudo corregir la fecha efectiva de entrega.', 500, request)
}

async function validarDestinoFleteLocal({ env, headers, cuentaId, transportistaId, clienteId, estadoDestino, flete, request }) {
  if (!transportistaId || Number(flete) <= 0) return null
  if (!isValidUuid(transportistaId)) return jsonError('transportistaId inválido', 400, request)
  if (!isValidUuid(cuentaId)) return jsonError('Cuenta del operador no disponible', 403, request)

  const cuentaFilter = `&cuenta_id=eq.${cuentaId}`
  const transpRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/transportistas?id=eq.${transportistaId}${cuentaFilter}&select=es_local&limit=1`,
    { headers }
  )
  if (!transpRes.ok) {
    const detail = await transpRes.text().catch(() => '')
    return errorReglaFlete(detail, request, 'No se pudo validar el transportista para el flete.')
  }
  const [transportista] = await transpRes.json()
  if (!transportista) return jsonError('Transportista no encontrado en la cuenta del operador', 400, request)
  if (!transportista.es_local) return null

  let estado = String(estadoDestino || '').trim()
  if (!estado && clienteId) {
    const clienteRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}${cuentaFilter}&select=estado&limit=1`,
      { headers }
    )
    if (clienteRes.ok) {
      const [cliente] = await clienteRes.json()
      estado = String(cliente?.estado || '').trim()
    }
  }

  if (!estado) {
    return jsonError('Debe indicar el estado de destino para calcular la comisión del chofer local.', 400, request)
  }
  return null
}

// Recalcula la comisión "238b" de un despacho tras una devolución parcial:
// la RPC recomputa el despacho con sus líneas netas y preserva la política
// no-CxC/exclusiones. (Defecto preexistente: este ayudante se usaba en
// handleDevolucionParcialDespacho pero nunca se había definido.)
export async function recalcularComision238b(despachoId, headers, env) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/rpc/recalcularcomisiondespacho_238b`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({ p_despachoid: despachoId }),
  })
}

async function obtenerVendedorComisionId(despacho, headers, env) {
  if (despacho.cliente_id) {
    const cliRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${despacho.cliente_id}&select=vendedor_id`,
      { headers }
    );
    if (cliRes.ok) {
      const cliData = await cliRes.json();
      if (cliData && cliData[0]?.vendedor_id) {
        return cliData[0].vendedor_id;
      }
    }
  }
  return despacho.vendedor_id;
}

async function reconciliarDescuentoComisionRemota(despacho, despachoId, headers, env) {
  const descuentosRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/despacho_descuentos?despacho_id=eq.${despachoId}&select=cotizacion_item_id,monto_usd`,
    { headers }
  )
  if (!descuentosRes.ok) throw new Error(`No se pudieron leer los descuentos: ${await descuentosRes.text()}`)
  const descuentos = await descuentosRes.json()
  if (!Array.isArray(descuentos) || descuentos.length === 0) return null

  const itemIds = [...new Set(descuentos.map(row => row.cotizacion_item_id).filter(Boolean))]
  if (itemIds.length === 0) return null
  const itemsRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/cotizacion_items?id=in.(${itemIds.join(',')})&select=id,producto_id,total_linea_usd,origen,nombre_snap`,
    { headers }
  )
  if (!itemsRes.ok) throw new Error(`No se pudieron leer los ítems descontados: ${await itemsRes.text()}`)
  const items = await itemsRes.json()
  const productIds = [...new Set((items || []).map(row => row.producto_id).filter(Boolean))]
  const productsRes = productIds.length > 0
    ? await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=in.(${productIds.join(',')})&select=id,categoria`, { headers })
    : null
  if (productsRes && !productsRes.ok) throw new Error(`No se pudieron leer las categorías: ${await productsRes.text()}`)
  const products = productsRes ? await productsRes.json() : []

  const configRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/configuracion_negocio?cuenta_id=eq.${despacho.cuenta_id}&select=comision_pct_cabilla,comision_pct_otros,comision_pct_externos,comision_categoria_cabilla,_comision_extras,_comision_ext_extras,comision_ext_pct_cabilla,comision_ext_pct_otros,comision_ext_pct_externos&limit=1`,
    { headers }
  )
  if (!configRes.ok) throw new Error(`No se pudo leer la configuración de comisiones: ${await configRes.text()}`)
  const [config] = await configRes.json()
  if (!config) return null

  const commissionRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&select=id,totalcomision,comisioncabilla,comisionotros,comision_liberada,comision_retenida,montopagado,estado`,
    { headers }
  )
  if (!commissionRes.ok) throw new Error(`No se pudo leer la comisión: ${await commissionRes.text()}`)
  const [commission] = await commissionRes.json()
  if (!commission) return null

  const calculation = calcularComisionConDescuentos({
    discounts: descuentos,
    items: items || [],
    products: products || [],
    config,
  })
  const patch = reconciliarComisionConDescuento(commission, calculation)
  if (!patch) return null

  const patchRes = await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?id=eq.${commission.id}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  })
  if (!patchRes.ok) throw new Error(`No se pudo ajustar la comisión al descuento: ${await patchRes.text()}`)
  const [updated] = await patchRes.json()
  if (!updated) throw new Error('La comisión no fue actualizada después de aplicar el descuento')
  console.log('[COMISION] Ajuste neto por descuento aplicado:', JSON.stringify({
    despachoId,
    totalAnterior: commission.totalcomision,
    totalNuevo: updated.totalcomision,
  }))
  return updated
}


export async function handleCrearDespacho(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { cotizacionId, notas, formaPago, transportistaId, fleteUsd, corteUsd, clienteFacturaId, direccionEnvioDireccion, direccionEnvioCiudad, direccionEnvioEstado, vehiculoId, actualizarVehiculoHabitual } = body;
  if (transportistaId !== undefined && transportistaId !== null && transportistaId !== '' && !isValidUuid(transportistaId)) {
    return jsonError('transportistaId inválido', 400, request);
  }
  if (vehiculoId !== undefined && vehiculoId !== null && vehiculoId !== '' && !isValidUuid(vehiculoId)) {
    return jsonError('vehiculoId inválido', 400, request);
  }
  if (fleteUsd !== undefined && (!Number.isFinite(Number(fleteUsd)) || Number(fleteUsd) < 0)) {
    return jsonError('fleteUsd inválido', 400, request);
  }
  if (corteUsd !== undefined && (!Number.isFinite(Number(corteUsd)) || Number(corteUsd) < 0)) {
    return jsonError('corteUsd inválido', 400, request);
  }
  const flete = Number(fleteUsd ?? 0);
  const corte = Number(corteUsd ?? 0);
  if (!cotizacionId) return jsonError('Falta cotizacionId', 400, request);
  if (!isValidUuid(cotizacionId)) return jsonError('cotizacionId inválido', 400, request);
  // OP-2026-055 (N3): el Cruce debe decir contra qué se cruzó
  const errCruceCrear = errorCruceSinExplicacion(formaPago);
  if (errCruceCrear) return jsonError(errCruceCrear, 400, request);

  try {
    // 1+2. Fetch cotización + check existing despacho in parallel
    const [cotRes, existRes] = await Promise.all([
      fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?id=eq.${cotizacionId}&select=*`, { headers }),
      fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?cotizacion_id=eq.${cotizacionId}&select=id&limit=1`, { headers }),
    ]);
    const [cot] = await cotRes.json();
    if (!cot) return jsonError('Cotización no encontrada', 404, request);

    const existing = await existRes.json();
    if (existing && existing.length > 0) {
      return jsonError('Ya existe una nota de despacho para esta cotización', 400, request);
    }

    const esSupervisorOp = operador.rol === 'supervisor';
    const esPropietario = cot.vendedor_id === operador.id;

    if (!['enviada', 'aceptada'].includes(cot.estado)) {
      return jsonError('La cotización debe estar enviada o aceptada para despachar', 400, request);
    }
    if (!esSupervisorOp && !esPropietario) {
      return jsonError(`Solo puedes despachar tus propias cotizaciones (op:${operador.id} vs vend:${cot.vendedor_id})`, 403, request);
    }

    const transportistaFinalId = transportistaId || cot.transportista_id || null
    const destinoError = await validarDestinoFleteLocal({
      env,
      headers,
      cuentaId: operador.cuenta_id,
      transportistaId: transportistaFinalId,
      clienteId: cot.cliente_id,
      estadoDestino: direccionEnvioEstado,
      flete,
      request,
    })
    if (destinoError) return destinoError

    // Vehículo del viaje: el elegido aquí, o el que el vendedor dejó en la
    // cotización (si el chofer no cambió). Sin ninguno, el trigger pone el habitual.
    const vehiculoViajeId = vehiculoId
      || (transportistaFinalId && transportistaFinalId === cot.transportista_id ? cot.vehiculo_id : null)
      || null
    const vehiculoValido = await validarVehiculoDeCuenta({
      env, headers, cuentaId: operador.cuenta_id, vehiculoId: vehiculoViajeId,
    })
    if (vehiculoValido.error) return jsonError(vehiculoValido.error, 400, request)

    // Fetch cliente details and check if vendedor has no commission
    let clienteNombre = 'cliente';
    let clienteSaldoFavor = 0;
    const targetCliId = (clienteFacturaId && isValidUuid(clienteFacturaId)) ? clienteFacturaId : cot.cliente_id;
    if (targetCliId) {
      const cliRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${targetCliId}&select=nombre,saldo_a_favor,vendedor_id,vendedor:usuarios!clientes_vendedor_id_fkey(rol)`, { headers });
      if (cliRes.ok) {
        const cliData = await cliRes.json();
        if (cliData && cliData.length > 0) {
          clienteNombre = cliData[0].nombre;
          clienteSaldoFavor = Number(cliData[0].saldo_a_favor || 0);
        }
      }
    }

    if (formaPago) {
      try {
        const fps = typeof formaPago === 'string' ? JSON.parse(formaPago) : formaPago;
        if (Array.isArray(fps)) {
          const cxc = fps.find(f => f.metodo === 'Cta por cobrar');
          if (cxc) {
            const dias = parseInt(cxc.diasVencimiento, 10);
            if (isNaN(dias) || dias <= 0) {
              return jsonError('Los días de vencimiento son obligatorios para cuentas por cobrar', 400, request);
            }
          }
          const sf = fps.find(f => f.metodo === 'Saldo a Favor');
          if (sf && Number(sf.monto) > clienteSaldoFavor + 0.01) {
            return jsonError(`El monto en Saldo a Favor ($${sf.monto}) excede el disponible actual del cliente ($${clienteSaldoFavor.toFixed(2)})`, 400, request);
          }
        }
      } catch {
        // La forma de pago puede llegar como texto legacy; se conserva el valor por defecto.
      }
    }

    // OP-2026-124 (N55): leer y validar los productos de la cotización ANTES de crear el despacho
    // o marcar la cotización como aceptada. Así nunca se crea un despacho vacío ni queda la
    // cotización aceptada si algo falla.
    const ciSnap = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cotizacion_items` +
      `?cotizacion_id=eq.${cotizacionId}` +
      `&select=producto_id,codigo_snap,nombre_snap,unidad_snap,cantidad,precio_unit_usd,descuento_pct,total_linea_usd,orden,origen` +
      `&order=orden.asc`,
      { headers }
    );
    if (!ciSnap.ok) {
      const errItems = await ciSnap.text();
      return jsonError(`No se pudieron leer los productos de la cotización: ${errItems}`, 500, request);
    }
    const ciRows = await ciSnap.json();
    if (!Array.isArray(ciRows) || ciRows.length === 0) {
      return jsonError('La cotización no tiene productos; no se puede crear un despacho vacío.', 400, request);
    }

    // 4. Crear nota de despacho (stock se descuenta al aprobar por administración)
    // Se resta costo_envio_usd y corte_usd de la cotización (estimados) para evitar doble suma
    // con el flete y corte reales ingresados al momento del despacho.
    const cotEnvio = Number(cot.costo_envio_usd || 0);
    const cotCorte = Number(cot.corte_usd || 0);
    const totalBase = Number(cot.total_usd) - cotEnvio - cotCorte;
    const totalConFleteCorte = totalBase + flete + corte;

    // La regla financiera del flete se aplica en el trigger SQL de la migración
    // 236. No aceptar ni calcular snapshots enviados por el cliente/API.
    const despRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?select=id,numero`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        cuenta_id: operador.cuenta_id,
        cotizacion_id: cotizacionId,
        cliente_id: cot.cliente_id,
        cliente_factura_id: (clienteFacturaId && isValidUuid(clienteFacturaId)) ? clienteFacturaId : null,
        vendedor_id: cot.vendedor_id,
        transportista_id: transportistaFinalId,
        vehiculo_id: vehiculoViajeId,
        ...(vehiculoViajeId ? { vehiculo_origen: 'manual' } : {}),
        estado: 'pendiente',
        total_usd: totalConFleteCorte,
        flete_usd: flete,
        corte_usd: corte,
        notas: notas || null,
        forma_pago: formaPago || null,
        creado_por: user.operator_id,
        direccion_envio_direccion: direccionEnvioDireccion || null,
        direccion_envio_ciudad:    direccionEnvioCiudad || null,
        direccion_envio_estado:    direccionEnvioEstado || null,
      }),
    });

    if (!despRes.ok) {
      const err = await despRes.text();
      return errorReglaFlete(err, request, `Error al crear despacho: ${err}`)
    }
    const [despacho] = await despRes.json();

    // ── Copiar ítems de la cotización al despacho (snapshot inicial, OP-2026-124 N55) ──
    const despItems = ciRows.map((item, i) => ({
      despacho_id:       despacho.id,
      producto_id:       item.producto_id || null,
      codigo_snap:       item.codigo_snap || null,
      nombre_snap:       item.nombre_snap,
      unidad_snap:       item.unidad_snap || 'und',
      origen:            item.origen || 'inventario',
      cantidad_original: Number(item.cantidad),
      precio_original:   Number(item.precio_unit_usd),
      cantidad:          Number(item.cantidad),
      precio_unit_usd:   Number(item.precio_unit_usd),
      descuento_pct:     Number(item.descuento_pct || 0),
      total_linea_usd:   Number(item.total_linea_usd),
      orden:             item.orden ?? i,
    }));

    const itemsInsRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho_items`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(despItems),
    });
    if (!itemsInsRes.ok) {
      const errCopy = await itemsInsRes.text();
      // Compensación: borrar el despacho recién creado para no dejar un despacho sin productos.
      await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despacho.id}&cuenta_id=eq.${operador.cuenta_id}`, {
        method: 'DELETE',
        headers,
      }).catch(() => null);
      return jsonError(`No se pudieron copiar los productos al despacho: ${errCopy}`, 500, request);
    }

    // OP-2026-124 (N56): marcar la cotización como 'aceptada' SOLO después de confirmar
    // que el despacho y sus productos quedaron guardados correctamente.
    if (cot.estado === 'enviada') {
      const acceptRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?id=eq.${cotizacionId}`, {
        method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ estado: 'aceptada' }),
      });
      if (!acceptRes.ok) {
        console.error('[DESPACHOS] Aviso: despacho creado pero falló marcar cotización como aceptada:', await acceptRes.text());
      }
    }

    // Casilla "Dejar este vehículo como el nuevo camión fijo de este chofer".
    // Se aplica DESPUÉS de crear el despacho: si falla, el despacho ya existe y
    // solo se avisa (no se deja la ficha del chofer cambiada por una venta fallida).
    let avisoVehiculo = null
    if (actualizarVehiculoHabitual && transportistaFinalId && vehiculoViajeId) {
      const vinculo = await guardarVehiculoHabitual({
        env, headers, cuentaId: operador.cuenta_id, transportistaId: transportistaFinalId, vehiculoId: vehiculoViajeId,
      })
      if (vinculo.error) avisoVehiculo = `No se pudo fijar el camión del chofer: ${vinculo.error}`
    }

    // Auditoría con waitUntil (no bloquea al usuario ni se corta al responder)
    const audDespacho = registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol || 'supervisor',
      categoria: 'COTIZACION', accion: 'CREAR_DESPACHO',
      entidadTipo: 'nota_despacho', entidadId: despacho.id,
      meta: { cotizacion_id: cotizacionId, total_usd: cot.total_usd }, ip,
    }).catch(() => null);
    if (typeof env?.waitUntil === 'function') env.waitUntil(audDespacho);
    else await audDespacho;

    // Aviso push desde el servidor (no depende del navegador de quien creó el despacho)
    await avisarDespacho(env, { tipo: 'creado', despachoId: despacho.id, actor: operador });

    return json({
      id: despacho.id,
      numero: despacho.numero,
      numeroCotizacion: cot.numero,
      clienteNombre: clienteNombre,
      ...(avisoVehiculo ? { avisoVehiculo } : {}),
    }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al crear despacho', 500, request);
  }
}

export async function handleCambiarFechaEntregaDespacho(request, env) {
  const v = await validateOperator(request, env)
  if (v.error) return v.error
  const { operador, headers, ip } = v

  if (!ROLES_CAMBIO_FECHA_ENTREGA.has(operador.rol)) {
    return jsonError('No tienes permiso para corregir la fecha efectiva de entrega.', 403, request)
  }
  if (!isValidUuid(operador.cuenta_id)) {
    return jsonError('Cuenta del operador no disponible.', 403, request)
  }

  let body
  try { body = await request.json() } catch { return jsonError('Body inválido', 400, request) }

  const despachoId = body?.despachoId
  const rawFecha = typeof body?.nuevaFechaEntrega === 'string' ? body.nuevaFechaEntrega.trim() : ''
  const motivo = typeof body?.motivo === 'string' ? body.motivo.trim() : ''
  const idempotencyKey = typeof body?.idempotencyKey === 'string'
    ? body.idempotencyKey.trim()
    : (request.headers.get('Idempotency-Key') || '').trim()

  if (!isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request)
  if (!tieneZonaHoraria(rawFecha)) {
    return jsonError('nuevaFechaEntrega debe incluir zona horaria.', 400, request)
  }
  const parsedFecha = new Date(rawFecha)
  if (!Number.isFinite(parsedFecha.getTime())) return jsonError('nuevaFechaEntrega inválida', 400, request)
  if (motivo.length < 5) return jsonError('El motivo debe tener al menos 5 caracteres.', 400, request)
  if (motivo.length > 1000) return jsonError('El motivo no puede superar 1000 caracteres.', 400, request)
  if (idempotencyKey.length > 128) return jsonError('Idempotency-Key inválida.', 400, request)

  const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/cambiar_fecha_entrega_despacho`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_cuenta_id: operador.cuenta_id,
      p_actor_id: operador.id,
      p_despacho_id: despachoId,
      p_nueva_fecha: parsedFecha.toISOString(),
      p_motivo: motivo,
      p_ip_origen: ip || request.headers.get('CF-Connecting-IP') || null,
      p_idempotency_key: idempotencyKey || null,
    }),
  })

  const text = await rpcRes.text().catch(() => '')
  if (!rpcRes.ok) return errorCambioFechaEntrega(text, request)

  let result
  try { result = text ? JSON.parse(text) : null } catch { result = null }
  const payload = Array.isArray(result) ? result[0] : result
  if (!payload?.ok) return jsonError('La corrección no devolvió confirmación.', 500, request)
  return json(payload, 200, request)
}

// G-COD v4: ¿el JSON de formas de pago tiene el COD marcado como pagado?
// (flag cobro_destino_pagado en el elemento "Cobro a destino", monto > 0)
function formaPagoTieneCodPagado(raw) {
  if (!raw) return false
  try {
    const fps = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!Array.isArray(fps)) return false
    return fps.some(f => f && f.metodo === 'Cobro a destino'
      && Number(f.monto || 0) > 0
      && f.cobro_destino_pagado === true)
  } catch { return false }
}

export async function handleRegularizarCodEfectivo(request, env) {
  const v = await validateOperator(request, env)
  if (v.error) return v.error
  const { operador, headers, ip } = v

  if (!['administracion', 'jefe', 'desarrollador'].includes(operador.rol)) {
    return jsonError('Solo administración, jefe o desarrollador pueden regularizar un COD.', 403, request)
  }
  if (!isValidUuid(operador.cuenta_id)) {
    return jsonError('Cuenta del operador no disponible.', 403, request)
  }

  let body
  try { body = await request.json() } catch { return jsonError('Body inválido', 400, request) }
  const despachoId = body?.despachoId
  const montoEfectivo = Number(body?.montoEfectivo)
  const idempotencyKey = body?.idempotencyKey || request.headers.get('Idempotency-Key') || crypto.randomUUID()

  if (!isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request)
  if (!isValidUuid(idempotencyKey)) return jsonError('Idempotency-Key inválida', 400, request)
  if (!Number.isFinite(montoEfectivo) || montoEfectivo <= 0 || Math.round(montoEfectivo * 100) !== montoEfectivo * 100) {
    return jsonError('montoEfectivo inválido; debe ser positivo y tener máximo dos decimales.', 400, request)
  }

  const rpc = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/regularizar_cod_efectivo_atomico_staging`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_cuenta_id: operador.cuenta_id,
      p_despacho_id: despachoId,
      p_idempotency_key: idempotencyKey,
      p_usuario_id: operador.actor_id || operador.id,
      p_usuario_nombre: operador.nombre,
      p_monto_efectivo: montoEfectivo,
      p_ip_origen: ip || request.headers.get('CF-Connecting-IP') || null,
    }),
  })
  const text = await rpc.text().catch(() => '')
  if (!rpc.ok) {
    if (text.includes('COD_REGULARIZACION_DESPACHO_NO_ENCONTRADO')) return jsonError('Despacho no encontrado en esta cuenta.', 404, request)
    if (text.includes('COD_REGULARIZACION_ACTOR_INVALIDO')) return jsonError('El operador no cumple las guardas para esta operación.', 403, request)
    if (text.includes('MONTO_NO_COINCIDE') || text.includes('SALDO_CLIENTE_INSUFICIENTE')) return jsonError('El efectivo indicado no coincide con el saldo vigente del despacho/cliente; no se registró ningún cambio.', 409, request)
    if (text.includes('IDEMPOTENCIA_REUTILIZADA')) return jsonError('La clave de idempotencia ya fue usada con otros datos.', 400, request)
    if (text.includes('YA_TIENE_PAGO_REAL')) return jsonError('El despacho ya tiene un abono real; no se duplicó el cobro.', 409, request)
    if (text.includes('NO_ES_CASO_SIN_ABONO') || text.includes('CARGO_NO_COINCIDE') || text.includes('COD_AMBIGUO') || text.includes('ESTADO_INVALIDO')) return jsonError('El despacho no cumple las condiciones para esta regularización segura.', 409, request)
    return jsonError(`No se pudo regularizar el COD: ${text.slice(0, 240)}`, 400, request)
  }

  let result
  try { result = text ? JSON.parse(text) : null } catch { result = null }
  if (!result?.ok) return jsonError('La regularización no devolvió confirmación.', 500, request)

  return json({ ...result, idempotencyKey }, 200, request)
}

export async function handleEditarPagoDespacho(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { operador, headers: h } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }

  const { despachoId, formaPago, formaPagoCliente, referenciaPago, transportistaId, fleteUsd, corteUsd, notas, notasTitulo, clienteId, direccionEnvioDireccion, direccionEnvioCiudad, direccionEnvioEstado, codSinAbono, soloPagoEntregado, vehiculoId, actualizarVehiculoHabitual } = body;
  if (transportistaId !== undefined && transportistaId !== null && transportistaId !== '' && !isValidUuid(transportistaId)) {
    return jsonError('transportistaId inválido', 400, request);
  }
  if (vehiculoId !== undefined && vehiculoId !== null && vehiculoId !== '' && !isValidUuid(vehiculoId)) {
    return jsonError('vehiculoId inválido', 400, request);
  }
  if (fleteUsd !== undefined && (!Number.isFinite(Number(fleteUsd)) || Number(fleteUsd) < 0)) {
    return jsonError('fleteUsd inválido', 400, request);
  }
  if (corteUsd !== undefined && (!Number.isFinite(Number(corteUsd)) || Number(corteUsd) < 0)) {
    return jsonError('corteUsd inválido', 400, request);
  }
  if (!despachoId) return jsonError('Falta despachoId', 400, request);

  if (!operador.cuenta_id) return jsonError('Cuenta del operador no disponible', 403, request);

  // Vía nueva (porte desde el árbol principal): editar métodos de pago en un
  // despacho entregado (solo administración/jefe/desarrollador). Decisión de
  // autorización y contrato del body ANTES de consultar la base: solo
  // forma_pago/forma_pago_cliente (+ referencia opcional); sin tocar montos,
  // transportista, cliente, descuentos ni dirección.
  const esAdminPago = ['administracion', 'jefe', 'desarrollador'].includes(operador.rol);
  const soloPagoEntregadoFlag = body.soloPagoEntregado === true;
  if (soloPagoEntregadoFlag) {
    if (!esAdminPago) {
      return jsonError('Solo administración, jefe o desarrollador pueden editar métodos de pago de un despacho entregado', 403, request);
    }
    const extrasSoloPago = transportistaId !== undefined
      || fleteUsd !== undefined
      || corteUsd !== undefined
      || clienteId !== undefined
      || notas !== undefined
      || notasTitulo !== undefined
      || direccionEnvioDireccion !== undefined
      || direccionEnvioCiudad !== undefined
      || direccionEnvioEstado !== undefined;
    if (extrasSoloPago || formaPago === undefined || formaPagoCliente === undefined) {
      return jsonError('Editar métodos de pago en entregado solo acepta forma de pago del despacho y del cliente (más la referencia opcional)', 400, request);
    }
  }

  const checkRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}&select=id,estado,vendedor_id,flete_usd,corte_usd,total_usd,cotizacion_id,cliente_id,transportista_id,direccion_envio_estado,flete_pagado,forma_pago,forma_pago_cliente`, { headers: h });
  if (!checkRes.ok) return jsonError('Error al verificar despacho', 500, request);
  const despachos = await checkRes.json();
  if (!despachos.length) return jsonError('Despacho no encontrado', 404, request);
  const despacho = despachos[0];

  // OP-2026-055 (N3): un Cruce nuevo o cambiado debe decir contra qué se cruzó (los viejos sin cambios se respetan)
  const errCruceEditar = errorCruceSinExplicacion(formaPago, despacho.forma_pago) || errorCruceSinExplicacion(formaPagoCliente, despacho.forma_pago_cliente);
  if (errCruceEditar) return jsonError(errCruceEditar, 400, request);

  // Solo la RPC atómica puede cambiar el estado financiero de un COD (guardas
  // portadas del árbol principal). En staging el flujo legacy codSinAbono
  // conserva su excepción documentada hasta que se retire ese camino.
  if ((formaPago !== undefined || formaPagoCliente !== undefined) && codSinAbono !== true) {
    const rawAntes = despacho.forma_pago_cliente || despacho.forma_pago
    const rawDespues = formaPagoCliente !== undefined ? formaPagoCliente : formaPago
    const parse = raw => { try { const x = typeof raw === 'string' ? JSON.parse(raw) : raw; if (Array.isArray(x)) return x; return typeof raw === 'string' && /cobro a destino/i.test(raw) ? [{ metodo: 'Cobro a destino', legacy: true }] : [] } catch { return typeof raw === 'string' && /cobro a destino/i.test(raw) ? [{ metodo: 'Cobro a destino', legacy: true }] : [] } }
    const antes = parse(rawAntes).find(f => f?.metodo === 'Cobro a destino')
    const formasDespues = parse(rawDespues)
    const despues = formasDespues.find(f => f?.metodo === 'Cobro a destino')
      || (antes && antes.legacy ? antes : null)
    if (antes && !despues) {
      return jsonError('No se puede quitar una obligación COD desde editar-pago; use el flujo de reversión autorizado.', 400, request)
    }
    if (despues?.cobro_destino_pagado === true && antes?.cobro_destino_pagado !== true) {
      return jsonError('El COD solo puede conciliarse mediante el registro atómico de pago con evidencia.', 400, request)
    }
    if (antes && despues && Number(antes.monto) !== Number(despues.monto)) {
      return jsonError('No se puede cambiar el monto nominal COD desde editar-pago.', 400, request)
    }
    if (antes?.cobro_destino_pagado === true && JSON.stringify(antes) !== JSON.stringify(despues)) {
      return jsonError('El registro de un COD cobrado no se puede editar; use la reversión financiera autorizada.', 400, request)
    }
  }

  const camposFlete = transportistaId !== undefined
    || fleteUsd !== undefined
    || direccionEnvioEstado !== undefined
    || clienteId !== undefined
  if (despacho.flete_pagado && camposFlete) {
    return jsonError('El flete ya fue liquidado. Revierta el pago antes de modificar chofer, flete o destino.', 400, request)
  }
  
  const esAdmin = ['supervisor', 'administracion', 'jefe', 'desarrollador', 'logistica'].includes(operador.rol);
  const esVendedorDueno = despacho.vendedor_id === operador.id;
  if (!esAdmin && !esVendedorDueno) return jsonError('No tienes permiso para editar este despacho', 403, request);

  // Validar el destino efectivo antes de guardar: el trigger SQL es la última
  // defensa, pero la API debe devolver un error claro y no depender de un 500.
  if (transportistaId !== undefined || fleteUsd !== undefined || direccionEnvioEstado !== undefined || clienteId !== undefined) {
    const destinoError = await validarDestinoFleteLocal({
      env,
      headers: h,
      cuentaId: operador.cuenta_id,
      transportistaId: transportistaId !== undefined ? (transportistaId || null) : (despacho.transportista_id || null),
      clienteId: clienteId !== undefined ? (clienteId || null) : despacho.cliente_id,
      estadoDestino: direccionEnvioEstado !== undefined ? direccionEnvioEstado : despacho.direccion_envio_estado,
      flete: fleteUsd !== undefined ? Number(fleteUsd) : Number(despacho.flete_usd || 0),
      request,
    })
    if (destinoError) return destinoError
  }

  if (formaPago) {
    try {
      const fps = typeof formaPago === 'string' ? JSON.parse(formaPago) : formaPago;
      if (Array.isArray(fps)) {
        const cxc = fps.find(f => f.metodo === 'Cta por cobrar');
        if (cxc) {
          const dias = parseInt(cxc.diasVencimiento, 10);
          if (isNaN(dias) || dias <= 0) {
            return jsonError('Los días de vencimiento son obligatorios para cuentas por cobrar', 400, request);
          }
        }
      }
    } catch {
        // Operación auxiliar best-effort; no debe bloquear el flujo principal.
      }
  }

  const esConciliacionCod = formaPago !== undefined && 
    (['administracion', 'desarrollador', 'supervisor', 'jefe'].includes(operador.rol));

  // La vía nueva ya fue validada al inicio del handler (rol + contrato del body
  // ANTES de consultar la base); aquí solo se marca para exentar de los guards
  // de estado entregada/aprobada.
  const editandoSoloMetodosPagoEntregado = soloPagoEntregadoFlag;

  if (despacho.estado === 'entregada' && !esConciliacionCod && !editandoSoloMetodosPagoEntregado) {
    const editandoSoloNotas = notas !== undefined && 
      formaPago === undefined && 
      formaPagoCliente === undefined && 
      referenciaPago === undefined && 
      transportistaId === undefined && 
      fleteUsd === undefined && 
      corteUsd === undefined && 
      clienteId === undefined && 
      direccionEnvioDireccion === undefined && 
      direccionEnvioCiudad === undefined && 
      direccionEnvioEstado === undefined &&
      notasTitulo === undefined;

    // Logística/admin puede editar transportista, flete y destino en despachos ya entregados
    // pero NO puede tocar campos financieros (forma de pago, corte) ni cliente ni dirección física
    const editandoTransportista = esAdmin &&
      formaPago === undefined &&
      formaPagoCliente === undefined &&
      referenciaPago === undefined &&
      corteUsd === undefined &&
      clienteId === undefined &&
      direccionEnvioDireccion === undefined &&
      (transportistaId !== undefined || vehiculoId !== undefined || fleteUsd !== undefined || notas !== undefined || notasTitulo !== undefined);

    if (!editandoSoloNotas && !editandoTransportista) {
      return jsonError('No se pueden editar despachos en estado entregado', 400, request);
    }
  }

  if (despacho.estado !== 'pendiente' && !esConciliacionCod && !editandoSoloMetodosPagoEntregado) {
    const tieneCamposFinancierosRestringidos = formaPago !== undefined || formaPagoCliente !== undefined || referenciaPago !== undefined || corteUsd !== undefined || clienteId !== undefined;
    if (tieneCamposFinancierosRestringidos) {
      return jsonError('No se pueden editar datos financieros en un despacho aprobado', 400, request);
    }
    if (transportistaId === undefined && vehiculoId === undefined && fleteUsd === undefined && notas === undefined && notasTitulo === undefined) {
      return jsonError('No hay campos editables para este estado', 400, request);
    }
  }

  // Actualizar campos
  const campos = {};
  if (formaPago !== undefined) campos.forma_pago = formaPago;
  if (formaPagoCliente !== undefined) campos.forma_pago_cliente = formaPagoCliente;
  if (referenciaPago !== undefined) campos.referencia_pago = referenciaPago;
  if (direccionEnvioDireccion !== undefined) campos.direccion_envio_direccion = direccionEnvioDireccion || null;
  if (direccionEnvioCiudad !== undefined) campos.direccion_envio_ciudad = direccionEnvioCiudad || null;
  if (direccionEnvioEstado !== undefined) campos.direccion_envio_estado = direccionEnvioEstado || null;
  if (transportistaId !== undefined) campos.transportista_id = transportistaId || null;
  // Vehículo del viaje (plan de flota). Solo se toca si el usuario lo cambió:
  // - elegido a mano → se marca 'manual' (deja de mostrarse como estimado ≈);
  // - vaciado, o cambio de chofer sin indicar camión → se limpia para que el
  //   trigger ponga el camión habitual del nuevo chofer.
  const cambiaChofer = transportistaId !== undefined && (transportistaId || null) !== (despacho.transportista_id || null);
  if (vehiculoId !== undefined) {
    if (vehiculoId) {
      const vehiculoValido = await validarVehiculoDeCuenta({ env, headers: h, cuentaId: operador.cuenta_id, vehiculoId });
      if (vehiculoValido.error) return jsonError(vehiculoValido.error, 400, request);
    }
    campos.vehiculo_id = vehiculoId || null;
    campos.vehiculo_origen = vehiculoId ? 'manual' : null;
  } else if (cambiaChofer) {
    campos.vehiculo_id = null;
    campos.vehiculo_origen = null;
  }
  if (fleteUsd !== undefined || corteUsd !== undefined) {
    const nuevoFlete = fleteUsd !== undefined ? Number(fleteUsd) : Number(despacho.flete_usd || 0);
    const nuevoCorte = corteUsd !== undefined ? Number(corteUsd) : Number(despacho.corte_usd || 0);
    const fleteAnterior = Number(despacho.flete_usd) || 0;
    const corteAnterior = Number(despacho.corte_usd) || 0;
    campos.flete_usd = nuevoFlete;
    campos.corte_usd = nuevoCorte;
    // El trigger SQL recalcula el snapshot del chofer usando el destino y la
    // configuración vigente; la API no puede imponer un neto propio.
    campos.total_usd = Number(despacho.total_usd) - fleteAnterior - corteAnterior + nuevoFlete + nuevoCorte;
  }
  if (notas !== undefined) campos.notas = notas || null;
  if (notasTitulo !== undefined) campos.notas_titulo = notasTitulo || null;
  if (clienteId !== undefined && isValidUuid(clienteId)) {
    campos.cliente_id = clienteId;
    campos.cliente_factura_id = clienteId;

    // Buscar el vendedor dueño del cliente para mantener consistencia
    try {
      const cliRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}&select=vendedor_id`, { headers: h });
      if (cliRes.ok) {
        const cliData = await cliRes.json();
        if (Array.isArray(cliData) && cliData.length > 0 && cliData[0].vendedor_id) {
          campos.vendedor_id = cliData[0].vendedor_id;
        }
      }
    } catch (cliErr) {
      console.error('[EDITAR_PAGO] Error al sincronizar vendedor del cliente:', cliErr?.message);
    }
  }

  if (Object.keys(campos).length === 0) return jsonError('No hay campos para actualizar', 400, request);

  const upRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}`, {
    method: 'PATCH',
    headers: { ...h, Prefer: 'return=minimal' },
    body: JSON.stringify(campos),
  });
  if (!upRes.ok) {
    const err = await upRes.text().catch(() => '')
    return errorReglaFlete(err, request, 'Error al actualizar despacho')
  }

  // Casilla "Dejar este vehículo como el nuevo camión fijo de este chofer":
  // si no se marca, el cambio de vehículo aplica solo para este viaje.
  const choferDelViaje = transportistaId !== undefined ? transportistaId : despacho.transportista_id;
  if (actualizarVehiculoHabitual && choferDelViaje && vehiculoId) {
    const vinculo = await guardarVehiculoHabitual({
      env, headers: h, cuentaId: operador.cuenta_id, transportistaId: choferDelViaje, vehiculoId,
    })
    if (vinculo.error) {
      return jsonError(`El despacho se guardó, pero no se pudo fijar el camión del chofer: ${vinculo.error}`, 400, request)
    }
  }

  // Recalcular comision si ya existe (porque pudo cambiar el total o forma de pago)
  const comRes = await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&select=id`, { headers: h });
  const comEntries = await comRes.json();
  // OP-2026-092: si ya se facturó algún préstamo de este despacho, su comisión (OP-2026-091) está sumada
  // en la fila de comisión. Borrar y recalcular desde cero la haría desaparecer, así que en ese caso
  // NO se recalcula: la comisión queda como está y se anota en el registro del servidor.
  let tienePrestamoFacturado = false;
  try {
    const pfRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cliente_prestamos?despacho_id=eq.${despachoId}&cantidad_facturada=gt.0&select=id&limit=1`, { headers: h });
    if (pfRes.ok) tienePrestamoFacturado = ((await pfRes.json()) || []).length > 0;
  } catch { /* si no se puede comprobar, se sigue como antes */ }
  if (tienePrestamoFacturado && Array.isArray(comEntries) && comEntries.length > 0) {
    console.warn('[COMISION][EDITAR_PAGO] No se recalcula: el despacho tiene préstamos facturados con comisión sumada');
  } else if (Array.isArray(comEntries) && comEntries.length > 0) {
    const vendedorIdComision = await obtenerVendedorComisionId(despacho, h, env);
    const vendRolRes2 = await fetch(
      `${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${vendedorIdComision}&select=rol,markup_pct`,
      { headers: h }
    );
    const [vendRol2] = await vendRolRes2.json();
    console.log('[COMISION][EDITAR_PAGO] rol vendedor:', vendRol2?.rol, 'markup:', vendRol2?.markup_pct);

    let esDonacion = false;
    const fpToCheck = formaPago !== undefined ? formaPago : despacho.forma_pago;
    if (fpToCheck) {
      try {
        const fps = typeof fpToCheck === 'string' ? JSON.parse(fpToCheck) : fpToCheck;
        if (Array.isArray(fps)) {
          esDonacion = fps.some(f => f.metodo === 'Donación');
        } else if (typeof fps === 'string') {
          esDonacion = fps === 'Donación';
        }
      } catch {
        // La forma de pago puede llegar como texto legacy; se conserva el valor por defecto.
      }
    }

    if (esDonacion || ['jefe', 'logistica', 'administracion', 'desarrollador'].includes(vendRol2?.rol) || (vendRol2?.rol === 'vendedor_sin_comision' && parseFloat(vendRol2?.markup_pct || 0) <= 0)) {
      await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}`, {
        method: 'DELETE', headers: h,
      });
      console.log('[COMISION][EDITAR_PAGO] Comisión eliminada por ser método Donación o rol exento.');
    } else {
      await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}`, {
        method: 'DELETE', headers: h,
      });
      await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/calcularcomisiondespacho`, {
        method: 'POST', headers: { ...h, Prefer: 'return=representation' },
        body: JSON.stringify({ p_despachoid: despachoId }),
      });
    }
  }

  // G-COD v4 (tranca comision_cod_solo_pagado): al conciliar el COD, el flag
  // cobro_destino_pagado pasa a true y la comisión retenida debe nacer AHORA.
  // El recálculo de arriba solo corre cuando la fila ya existe; con la tranca
  // activa la fila nunca existió, así que aquí se llama al calculador directo
  // (delegador en staging; idempotente: sin fila previa no duplica).
  try {
    const codPagadoAntes = formaPagoTieneCodPagado(despacho.forma_pago_cliente || despacho.forma_pago)
    const fpAhora = formaPagoCliente !== undefined ? formaPagoCliente
      : (formaPago !== undefined ? formaPago : (despacho.forma_pago_cliente || despacho.forma_pago))
    const codPagadoAhora = formaPagoTieneCodPagado(fpAhora)
    if (!codPagadoAntes && codPagadoAhora && ['despachada', 'entregada'].includes(despacho.estado) && !soloPagoEntregadoFlag) {
      const vendIdCod = await obtenerVendedorComisionId(despacho, h, env)
      const vendRolResCod = await fetch(`${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${vendIdCod}&select=rol,markup_pct`, { headers: h })
      const [vendCod] = await vendRolResCod.json()
      if (!['jefe', 'logistica', 'administracion', 'desarrollador'].includes(vendCod?.rol) && (vendCod?.rol !== 'vendedor_sin_comision' || parseFloat(vendCod?.markup_pct || 0) > 0)) {
        const comResCod = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/calcularcomisiondespacho`, {
          method: 'POST', headers: h,
          body: JSON.stringify({ p_despachoid: despachoId }),
        })
        if (!comResCod.ok) console.error('[COMISION][COD-CONCILIADO] Error al calcular:', await comResCod.text())
        else console.log('[COMISION][COD-CONCILIADO] Comisión creada al conciliar COD')
      }
    }
  } catch (codErr) {
    console.error('[COMISION][COD-CONCILIADO] Error:', codErr?.message)
  }

  // Auditoría
  try {
    await registrarAuditoria(env, h, {
      usuarioId: operador.id,
      usuarioNombre: operador.nombre,
      usuarioRol: operador.rol,
      categoria: 'COTIZACION',
      accion: codSinAbono ? 'COD_CONCILIADO_SIN_ABONO' : 'EDITAR_PAGO_DESPACHO',
      descripcion: codSinAbono
        ? `Despacho ${despachoId.slice(0,8)}: COD marcado pagado sin abono (pago recibido fuera del sistema)`
        : `Despacho ${despachoId.slice(0,8)} editado (pago/transportista/notas)`,
      entidadTipo: 'despacho',
      entidadId: despachoId,
      meta: codSinAbono ? { ...campos, codSinAbono: true } : campos,
      ip: request.headers.get('CF-Connecting-IP') || null,
    });
  } catch {
        // Operación auxiliar best-effort; no debe bloquear el flujo principal.
      }

  return json({ ok: true }, 200, request);
}

export async function handleActualizarEstadoDespacho(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { despachoId, nuevoEstado, tasaBcv } = body;
  const requestedIdempotencyKey = typeof body?.idempotencyKey === 'string'
    ? body.idempotencyKey.trim()
    : (request.headers.get('Idempotency-Key') || '').trim();
  const idempotencyKey = requestedIdempotencyKey || crypto.randomUUID();
  if (!despachoId || !nuevoEstado) return jsonError('Faltan campos', 400, request);
  if (!isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);
  if (!isValidUuid(idempotencyKey)) return jsonError('Idempotency-Key inválida', 400, request);

  const replay = await replayStagingOperation({
    env,
    headers,
    cuentaId: operador.cuenta_id,
    idempotencyKey,
    nuevoEstado,
    request,
  });
  if (replay) return replay;

  try {
    // 1. Obtener despacho
    const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&select=*`, { headers });
    const [desp] = await dRes.json();
    if (!desp) return jsonError('Despacho no encontrado', 404, request);

    // 2. Validar transición
    const valid = (desp.estado === 'pendiente' && ['despachada', 'entregada', 'anulada'].includes(nuevoEstado))
      || (desp.estado === 'despachada' && ['entregada', 'pendiente'].includes(nuevoEstado))
      || (desp.estado === 'entregada' && ['pendiente', 'despachada'].includes(nuevoEstado));
    if (!valid) {
      return jsonError(`No se puede pasar de "${desp.estado}" a "${nuevoEstado}"`, 400, request);
    }

    // 2b. Aprobar (pendiente→despachada): solo administración y desarrollador
    const rolOp = operador.rol;
    if (desp.estado === 'pendiente' && nuevoEstado === 'despachada') {
      if (rolOp !== 'administracion' && rolOp !== 'jefe' && rolOp !== 'desarrollador') {
        return jsonError('Solo administración puede aprobar despachos', 403, request);
      }
    }

    // 2c. Confirmar entrega: logística, jefe, administración y desarrollador
    if (nuevoEstado === 'entregada') {
      if (!['logistica', 'jefe', 'desarrollador', 'administracion'].includes(rolOp)) {
        return jsonError('No tiene permisos para confirmar entregas', 403, request);
      }
    }

    // 2d. Anular: administración, supervisor, desarrollador, o vendedor dueño si está pendiente.
    if (nuevoEstado === 'anulada') {
      const esVendedorPropio = ['vendedor', 'vendedor_sin_comision'].includes(rolOp) && desp.vendedor_id === operador.id && desp.estado === 'pendiente';
      if (!['administracion', 'supervisor', 'jefe', 'desarrollador'].includes(rolOp) && !esVendedorPropio) {
        return jsonError('No tiene permiso para anular despachos', 403, request);
      }
    }

    // 2e. Devolver (despachada/entregada→pendiente): logistica, jefe, desarrollador, administracion
    if (['despachada', 'entregada'].includes(desp.estado) && nuevoEstado === 'pendiente') {
      const rolesPermitidos = ['logistica', 'jefe', 'desarrollador', 'administracion'];
      if (!rolesPermitidos.includes(rolOp)) {
        return jsonError('No tiene permiso para devolver este despacho a pendiente', 403, request);
      }
      if (!body.motivo_devolucion || body.motivo_devolucion.trim() === '') {
        return jsonError('Debe proporcionar el motivo de devolución', 400, request);
      }
    }

    // Bloquear reversión o anulación si el despacho tiene préstamos con devoluciones o facturaciones registradas (para todo rol).
    if (['pendiente', 'anulada'].includes(nuevoEstado) && ['despachada', 'entregada'].includes(desp.estado)) {
      const prestRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/cliente_prestamos?despacho_id=eq.${despachoId}&select=cantidad_devuelta,cantidad_facturada`,
        { headers }
      );
      if (prestRes.ok) {
        const prestList = await prestRes.json();
        if (Array.isArray(prestList) && prestList.length > 0) {
          const tieneActividad = prestList.some(
            p => Number(p.cantidad_devuelta || 0) > 0 || Number(p.cantidad_facturada || 0) > 0
          );
          if (tieneActividad) {
            return jsonError(
              'No se puede revertir o anular un despacho que tiene préstamos asociados con devoluciones o facturaciones ya registradas.',
              400,
              request
            );
          }
        }
      }
    }

    // Bloquear reversión o anulación si el Saldo a Favor generado por una devolución en este despacho ya fue consumido en otras compras
    if (['pendiente', 'anulada'].includes(nuevoEstado) && desp.tiene_devoluciones) {
      try {
        const cxcCredRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}&tipo=eq.credito&select=monto_usd`,
          { headers }
        );
        if (cxcCredRes.ok) {
          const credRows = await cxcCredRes.json();
          const creditoGenerado = Math.round((credRows || []).reduce((s, r) => s + Number(r.monto_usd || 0), 0) * 100) / 100;
          if (creditoGenerado > 0) {
            const clienteCxCId = desp.cliente_factura_id || desp.cliente_id;
            const clRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteCxCId}&select=saldo_a_favor`, { headers });
            if (clRes.ok) {
              const [clData] = await clRes.json();
              const saldoFavorActual = Math.round(Number(clData?.saldo_a_favor || 0) * 100) / 100;
              if (saldoFavorActual < (creditoGenerado - 0.01)) {
                return jsonError(
                  `No se puede ${nuevoEstado === 'anulada' ? 'anular' : 'revertir'} este despacho porque el cliente ya consumió parte o la totalidad del Saldo a Favor ($${creditoGenerado.toFixed(2)}) generado por la devolución previa.`,
                  400,
                  request
                );
              }
            }
          }
        }
      } catch (errCredCheck) {
        console.error('[DESPACHOS] Error verificando saldo a favor consumido:', errCredCheck);
      }
    }

    // Guardarrail: Bloquear si la comisión del vendedor ya fue pagada (solo desarrollador puede forzar)
    if (['pendiente', 'anulada'].includes(nuevoEstado) && ['despachada', 'entregada'].includes(desp.estado)) {
      if (rolOp !== 'desarrollador') {
        try {
          const comRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&estado=eq.pagada&select=id&limit=1`,
            { headers }
          );
          if (comRes.ok) {
            const [comPagada] = await comRes.json();
            if (comPagada) {
              return jsonError(
                'No se puede reabrir/revertir este despacho porque la comisión del vendedor ya fue pagada. Anule el pago de comisión primero.',
                400, request
              );
            }
          }
        } catch (comChkErr) {
          console.warn('[GUARDARRAIL] Error verificando comisión pagada:', comChkErr?.message);
        }
      }
    }

    // OP-2026-052 (G2, N1): antes de reabrir un despacho entregado o anular uno pendiente se calcula
    // qué dinero está en juego (pagos anotados, abonos enlazados y lo que quedaría "pagado de más").
    // Si hay dinero en juego, el operador DEBE decidir qué pasa con él; nada se borra ni se esconde.
    // Reemplaza el guardarraíl anterior, que bloqueaba sin salida (y el rol desarrollador lo saltaba).
    const esReabrirEntregada = desp.estado === 'entregada' && ['pendiente', 'despachada'].includes(nuevoEstado);
    const esAnularPendiente = desp.estado === 'pendiente' && nuevoEstado === 'anulada';
    const destinoPagos = typeof body.destinoPagos === 'string' ? body.destinoPagos : null;
    const destinoPagoAnotado = typeof body.destinoPagoAnotado === 'string' ? body.destinoPagoAnotado : null;
    let pagosEnJuego = null;
    if (esReabrirEntregada || esAnularPendiente) {
      const juegoRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/cxc_pagos_en_juego_despacho`, {
        method: 'POST', headers, body: JSON.stringify({ p_despacho_id: despachoId }),
      });
      if (!juegoRes.ok) return jsonError('No se pudo revisar los pagos del despacho. Vuelve a intentar.', 500, request);
      pagosEnJuego = await juegoRes.json();
      const fmt = (n) => `$${Number(n || 0).toFixed(2)}`;
      if (esReabrirEntregada && pagosEnJuego?.requiere_decision_reabrir && !['mantener', 'saldo_favor'].includes(destinoPagos)) {
        return json({
          error: `Este despacho tiene pagos (${[
            Number(pagosEnJuego.total_enlazado) > 0 ? `${fmt(pagosEnJuego.total_enlazado)} en abonos registrados a este despacho` : null,
            Number(pagosEnJuego.pagado_de_mas_nuevo) > 0 ? `${fmt(pagosEnJuego.pagado_de_mas_nuevo)} que quedarían sin deuda al reabrirlo` : null,
          ].filter(Boolean).join(' y ')}). Elige qué hacer con ese dinero antes de reabrirlo.`,
          code: 'DECISION_PAGOS_REQUERIDA', pagos: pagosEnJuego,
        }, 409, request);
      }
      if (esAnularPendiente && pagosEnJuego?.requiere_decision_anular) {
        if (!['saldo_favor', 'otro_despacho', 'no_cobrado'].includes(destinoPagoAnotado)) {
          return json({
            error: `Este despacho tiene ${fmt(pagosEnJuego.total_anotado)} en pagos anotados. Elige qué pasó con ese dinero antes de anularlo.`,
            code: 'DECISION_PAGOS_REQUERIDA', pagos: pagosEnJuego,
          }, 409, request);
        }
        if (String(body.motivo_anulacion || '').trim().length < 10) {
          return jsonError('Escribe el motivo de la anulación (mínimo 10 caracteres).', 400, request);
        }
      }
    }

    // 2f. Revertir entrega (entregada→despachada): administración, supervisor, desarrollador
    if (desp.estado === 'entregada' && nuevoEstado === 'despachada') {
      if (!['administracion', 'supervisor', 'jefe', 'desarrollador'].includes(rolOp)) {
        return jsonError('Solo administración o jefe puede revertir un despacho entregado', 403, request);
      }
    }

    // Solo restaurar stock si ya había sido entregada (stock ya descontado) y se anula o revierte.
    const esReversionEntregaAtomica = desp.estado === 'entregada'
      && ['pendiente', 'despachada', 'anulada'].includes(nuevoEstado);
    let entregaFinanzasAtomica = null;
    let reversaResultadoStaging = null;
    let aprobacionAtomica = null;

    // ── Advertencia de stock al aprobar (v2 "advertir, no bloquear") ──────
    // RPC transaccional: valida disponible = físico − comprometido (por OTROS
    // despachos aprobados) con FOR UPDATE de despacho+productos y fija el estado
    // despachada en la MISMA transacción → sin condiciones de carrera.
    // Toggle bloqueo_stock_aprobacion OFF → bloqueo_aplicado=false → ruta legacy.
    // El descuento físico y el Kardex siguen ocurriendo SOLO al confirmar entrega;
    // la validación de entrega se conserva como 2ª defensa.
    if (desp.estado === 'pendiente' && nuevoEstado === 'despachada') {
      const rpcResAprob = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/aprobar_despacho_inventario_atomico`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          p_despacho_id: despachoId,
          p_usuario_id: operador.actor_id || operador.id,
          p_usuario_nombre: operador.nombre,
          p_usuario_color: operador.color || null,
        }),
      })
      const rpcTextAprob = await rpcResAprob.text()
      let resultAprob = null
      try { resultAprob = rpcTextAprob ? JSON.parse(rpcTextAprob) : null } catch { resultAprob = null }
      if (!rpcResAprob.ok) {
        const msgAprob = resultAprob?.message || rpcTextAprob || `HTTP ${rpcResAprob.status}`
        const msgStr = String(msgAprob)
        if (msgStr.includes('DESPACHO_SIN_PRODUCTOS')) {
          return jsonError('Este despacho no tiene productos registrados y no puede aprobarse.', 400, request)
        }
        if (msgStr.includes('PRODUCTO_NO_DISPONIBLE')) {
          return jsonError(`Producto no disponible o inactivo: ${msgStr.split('PRODUCTO_NO_DISPONIBLE:')[1]?.trim() || msgStr}`, 400, request)
        }
        return jsonError(`No se pudo aprobar con verificación de inventario: ${msgAprob}`, 400, request)
      }
      if (!resultAprob?.ok) return jsonError('La RPC de bloqueo no confirmó la aprobación', 500, request)
      if (resultAprob.bloqueo_aplicado === true) {
        aprobacionAtomica = resultAprob
      }
      // bloqueo_aplicado === false → toggle OFF: continúa la ruta legacy intacta.
    }

    if (esReversionEntregaAtomica) {
      // OP-2026-052 (G2): reabrir con la decisión sobre los pagos; desenlaza abonos reales (no los borra),
      // pasa el sobrante a saldo a favor si se eligió, revierte y anota todo en la auditoría, en una transacción.
      const reversaAtomicaRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/reabrir_despacho_con_pagos_staging`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          p_despacho_id: despachoId,
          p_nuevo_estado: nuevoEstado,
          p_usuario_id: operador.actor_id || operador.id,
          p_usuario_nombre: operador.nombre,
          p_usuario_rol: operador.rol,
          p_usuario_color: operador.color || null,
          p_idempotency_key: idempotencyKey,
          p_destino_pagos: destinoPagos,
          p_motivo: body.motivo_devolucion || null,
        }),
      });
      if (!reversaAtomicaRes.ok) {
        const reversaError = await reversaAtomicaRes.text();
        console.error('[DESPACHOS] Error en reversión atómica:', reversaError);
        if (reversaError.includes('PRESTAMO_YA_TIENE_DEVOLUCIONES_O_FACTURAS')) {
          return jsonError('No se puede revertir o anular un despacho que tiene préstamos asociados con devoluciones o facturaciones ya registradas.', 400, request);
        }
        if (reversaError.includes('DECISION_PAGOS_REQUERIDA')) {
          return json({ error: 'Este despacho tiene pagos. Elige qué hacer con ese dinero antes de reabrirlo.', code: 'DECISION_PAGOS_REQUERIDA', pagos: pagosEnJuego }, 409, request);
        }
        return jsonError(`No se pudo revertir el inventario: ${reversaError}`, 400, request);
      }
      try { reversaResultadoStaging = await reversaAtomicaRes.json(); } catch { reversaResultadoStaging = null; }
    }

    // Legacy desactivado: la RPC anterior hacía PATCH de cada producto y luego
    // insertaba Kardex en requests separados.
    if (LEGACY_DISABLED && esReversionEntregaAtomica) {
      // 1. Obtener ítems originales
      const ciRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/notas_despacho_items?despacho_id=eq.${despachoId}&producto_id=not.is.null&origen=eq.inventario&select=producto_id,cantidad,nombre_snap`,
        { headers }
      );
      const itemsOrig = (await ciRes.json()) || [];

      // 2. Si tiene devoluciones, consultar devoluciones e intercambios
      let mapDevoluciones = {};
      let mapIntercambios = {};
      if (desp.tiene_devoluciones) {
        const [devRes, intRes] = await Promise.all([
          fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devoluciones?despacho_id=eq.${despachoId}&select=producto_id,cantidad_devuelta`, { headers }),
          fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devolucion_intercambios?despacho_id=eq.${despachoId}&select=producto_id,cantidad,nombre_snap`, { headers })
        ]);
        if (devRes.ok) {
          const devList = await devRes.json();
          (devList || []).forEach(d => {
            if (d.producto_id) {
              mapDevoluciones[d.producto_id] = (mapDevoluciones[d.producto_id] || 0) + Number(d.cantidad_devuelta || 0);
            }
          });
        }
        if (intRes.ok) {
          const intList = await intRes.json();
          (intList || []).forEach(i => {
            if (i.producto_id) {
              mapIntercambios[i.producto_id] = {
                cantidad: (mapIntercambios[i.producto_id]?.cantidad || 0) + Number(i.cantidad || 0),
                nombre: i.nombre_snap
              };
            }
          });
        }
      }

      // 3. Consolidar mapa de productos y calcular cantidad neta a restaurar
      const prodsToRestore = {}; // { prodId: { cant: number, nombre: string } }
      itemsOrig.forEach(it => {
        const devueltosPrevio = mapDevoluciones[it.producto_id] || 0;
        const cantNetaOriginal = Number(it.cantidad || 0) - devueltosPrevio;
        prodsToRestore[it.producto_id] = {
          cant: cantNetaOriginal,
          nombre: it.nombre_snap
        };
      });

      // Sumar ítems de intercambio (que fueron egresados y deben devolverse a stock)
      Object.keys(mapIntercambios).forEach(pId => {
        const intObj = mapIntercambios[pId];
        if (prodsToRestore[pId]) {
          prodsToRestore[pId].cant += intObj.cantidad;
        } else {
          prodsToRestore[pId] = {
            cant: intObj.cantidad,
            nombre: intObj.nombre
          };
        }
      });

      const loteId = crypto.randomUUID();
      const movimientos = [];

      for (const pId of Object.keys(prodsToRestore)) {
        const itemInfo = prodsToRestore[pId];
        if (itemInfo.cant <= 0) continue;

        const pRes = await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${pId}&select=stock_actual,nombre`, { headers });
        const [prod] = await pRes.json();
        if (prod) {
          const stockAnterior = Number(prod.stock_actual);
          const nuevoStock = stockAnterior + itemInfo.cant;
          await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${pId}`, {
            method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({ stock_actual: nuevoStock }),
          });
          movimientos.push({
            lote_id: loteId,
            tipo: 'ingreso',
            motivo: nuevoEstado === 'anulada'
              ? `Anulación de despacho #${desp.numero} (Ajuste neto inventario)`
              : `Reversión de despacho #${desp.numero} a ${nuevoEstado === 'pendiente' ? 'pendiente' : 'aprobado'}`,
            motivo_tipo: 'venta',
            producto_id: pId,
            producto_nombre: itemInfo.nombre || prod.nombre,
            cantidad: itemInfo.cant,
            stock_anterior: stockAnterior,
            stock_nuevo: nuevoStock,
            usuario_id: user.operator_id,
            usuario_nombre: operador.nombre,
            usuario_color: operador.color || null,
          });
        }
      }

      if (movimientos.length > 0) {
        const revKardexRes = await fetch(`${env.SUPABASE_URL}/rest/v1/inventario_movimientos`, {
          method: 'POST', headers,
          body: JSON.stringify(movimientos),
        });
        if (!revKardexRes.ok) {
          console.error('[REVERSAR] Fallo al registrar Kardex:', await revKardexRes.text());
        }
      }
    }

    // 3b. Entrega: stock, Kardex, estado, CxC y comisión en una transacción.
    if (nuevoEstado === 'entregada') {
      const entregaAtomicaRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/confirmar_entrega_finanzas_atomica_staging`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          p_cuenta_id: operador.cuenta_id,
          p_despacho_id: despachoId,
          p_idempotency_key: idempotencyKey,
          p_usuario_id: operador.actor_id || operador.id,
          p_usuario_nombre: operador.nombre,
          p_usuario_color: operador.color || null,
          p_tasa_snapshot: tasaBcv && Number(tasaBcv) > 0 ? Number(tasaBcv) : null,
          p_permitir_negativo: null,
        }),
      });
      const entregaText = await entregaAtomicaRes.text();
      let entregaResultado = null;
      try { entregaResultado = entregaText ? JSON.parse(entregaText) : null; } catch { entregaResultado = null; }
      if (!entregaAtomicaRes.ok || !entregaResultado?.ok) {
        const entregaError = entregaResultado?.message || entregaText || `HTTP ${entregaAtomicaRes.status}`;
        console.error('[DESPACHOS] Error en entrega financiera atómica:', entregaError);
        return jsonError(`No se pudo confirmar la entrega: ${entregaError}`, 400, request);
      }
      entregaFinanzasAtomica = entregaResultado;
      if (entregaResultado.idempotent === true) {
        return json({
          ...entregaResultado,
          ok: true,
          nuevoEstado: entregaResultado.nuevo_estado || 'entregada',
          idempotencyKey,
          idempotent: true,
        }, 200, request);
      }
    }

    // Legacy desactivado: la entrega atómica anterior evita PATCH de stock y
    // POST de Kardex separados. Se conserva temporalmente como referencia para
    // facilitar rollback/revisión del comportamiento histórico.
    if (LEGACY_DISABLED && nuevoEstado === 'entregada') {
      const ciResEnt = await fetch(
        `${env.SUPABASE_URL}/rest/v1/notas_despacho_items?despacho_id=eq.${despachoId}&producto_id=not.is.null&origen=eq.inventario&select=producto_id,cantidad,nombre_snap`,
        { headers }
      );
      const itemsEnt = await ciResEnt.json();

      if (itemsEnt.length > 0) {
        // Consultar si la cuenta permite stock negativo (Venta Anticipada)
        let permitirNegativo = false;
        try {
          const cuentaId = operador?.cuenta_id || user?.id || desp?.cuenta_id;
          const configUrl = cuentaId
            ? `${env.SUPABASE_URL}/rest/v1/configuracion_negocio?cuenta_id=eq.${cuentaId}&select=*&limit=1`
            : `${env.SUPABASE_URL}/rest/v1/configuracion_negocio?select=*&limit=1`;
          const cfgRes = await fetch(configUrl, { headers });
          if (cfgRes.ok) {
            const [cfgData] = await cfgRes.json();
            permitirNegativo = cfgData?.permitir_stock_negativo === true ||
              (Array.isArray(cfgData?._comision_extras) && cfgData._comision_extras.some(x => x && typeof x === 'object' && x.__meta_venta_anticipada === true));
          }
        } catch (e) {
          console.warn('[VENTA ANTICIPADA] Error leyendo config permitir_stock_negativo:', e);
        }

        const prodIdsEnt = itemsEnt.map(i => i.producto_id);
        const prodResEnt = await fetch(
          `${env.SUPABASE_URL}/rest/v1/productos?id=in.(${prodIdsEnt.join(',')})&activo=eq.true&select=id,stock_actual,stock_minimo,nombre,unidad`,
          { headers }
        );
        const productosEnt = await prodResEnt.json();
        const stockMapEnt = Object.fromEntries(productosEnt.map(p => [p.id, p]));

        // Verificar existencia de productos y stock suficiente (salvo Venta Anticipada)
        for (const item of itemsEnt) {
          const prod = stockMapEnt[item.producto_id];
          if (!prod) return jsonError(`Producto "${item.nombre_snap}" no encontrado o inactivo`, 400, request);
          const stockAnterior = Number(prod.stock_actual);
          const cantReq = Number(item.cantidad);
          if (stockAnterior < cantReq && !permitirNegativo) {
            return jsonError(`Stock insuficiente para "${prod.nombre}": disponible ${stockAnterior}, requerido ${cantReq}`, 400, request);
          }
        }

        // Descontar stock y registrar kardex
        const loteIdEnt = crypto.randomUUID();
        const movimientosEnt = [];
        for (const item of itemsEnt) {
          const prod = stockMapEnt[item.producto_id];
          const stockAnterior = Number(prod.stock_actual);
          const nuevoStock = stockAnterior - Number(item.cantidad);
          await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${item.producto_id}`, {
            method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({ stock_actual: nuevoStock }),
          });

          const esVentaAnticipada = nuevoStock < 0;
          movimientosEnt.push({
            lote_id: loteIdEnt,
            tipo: 'egreso',
            motivo: esVentaAnticipada
              ? `Entrega confirmada [VENTA ANTICIPADA] — Despacho #${desp.numero}`
              : `Entrega confirmada — Despacho #${desp.numero}`,
            motivo_tipo: 'venta',
            producto_id: item.producto_id,
            producto_nombre: item.nombre_snap || prod.nombre,
            cantidad: Number(item.cantidad),
            stock_anterior: stockAnterior,
            stock_nuevo: nuevoStock,
            usuario_id: user.operator_id,
            usuario_nombre: operador.nombre,
            usuario_color: operador.color || null,
          });
        }
        if (movimientosEnt.length > 0) {
          const kardexRes = await fetch(`${env.SUPABASE_URL}/rest/v1/inventario_movimientos`, {
            method: 'POST', headers,
            body: JSON.stringify(movimientosEnt),
          });
          if (!kardexRes.ok) {
            const kardexErr = await kardexRes.text();
            return jsonError(`Error al registrar kardex de entrega: ${kardexErr}`, 500, request);
          }
        }
      }
    }

    // Helper para limpiar metadatos de pago COD al devolver/anular (usado tanto en
    // la RPC atómica N57 como en las demás transiciones).
    const cleanFormaPagoCod = (fpRaw) => {
      if (!fpRaw) return null;
      try {
        const fps = typeof fpRaw === 'string' ? JSON.parse(fpRaw) : fpRaw;
        if (Array.isArray(fps)) {
          const updated = fps.map(f => {
            if (f.metodo === 'Cobro a destino') {
              const copy = { ...f };
              copy.cobro_destino_pagado = false;
              if (Array.isArray(copy.metodos_pagados) && copy.metodos_pagados.length > 0) {
                copy.metodo_propuesto = copy.metodos_pagados.map(p => ({
                  metodo: p.metodo,
                  monto: String(p.monto),
                  referencia: p.referencia || ""
                }));
              }
              delete copy.metodos_pagados;
              return copy;
            }
            return f;
          });
          return JSON.stringify(updated);
        }
      } catch (err) {
        console.error('[CXC] Error reseteando metadatos de pago COD:', err);
      }
      return typeof fpRaw === 'string' ? fpRaw : JSON.stringify(fpRaw);
    };

    // ── Reingreso al devolver a pendiente o anular desde 'despachada' (OP-2026-124 N57) ──
    // Transacción "todo o nada": +stock + Kardex + borrar CxC (triggers recalculan saldo)
    // + borrar comisión 238b + estado + motivo + flete_pagado=false + limpieza COD.
    let reingresoDespachoAtomica = null
    const reingresoCandidate = desp.estado === 'despachada' && ['pendiente', 'anulada'].includes(nuevoEstado)
    if (reingresoCandidate) {
      if (desp.flete_pagado) {
        return jsonError(
          nuevoEstado === 'anulada'
            ? 'Revierte primero la liquidación del transportista antes de anular el despacho'
            : 'Revierte primero la liquidación del transportista antes de devolver el despacho',
          400,
          request
        );
      }
      const motivoReversa = nuevoEstado === 'anulada'
        ? (body.motivo_anulacion ? String(body.motivo_anulacion).trim() : null)
        : (body.motivo_devolucion ? String(body.motivo_devolucion).trim() : null);
      const fpLimpia = desp.forma_pago ? cleanFormaPagoCod(desp.forma_pago) : null;
      const fpCliLimpia = desp.forma_pago_cliente ? cleanFormaPagoCod(desp.forma_pago_cliente) : null;

      const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/revertir_despacho_inventario_atomica`, {
        method: 'POST', headers,
        body: JSON.stringify({
          p_despacho_id: despachoId,
          p_nuevo_estado: nuevoEstado,
          p_usuario_id: operador.actor_id || operador.id,
          p_usuario_nombre: operador.nombre,
          p_usuario_color: operador.color || null,
          p_motivo: motivoReversa,
          p_forma_pago: fpLimpia,
          p_forma_pago_cliente: fpCliLimpia,
        }),
      })
      const rpcText = await rpcRes.text()
      let result = null
      try { result = rpcText ? JSON.parse(rpcText) : null } catch { result = null }
      if (!rpcRes.ok) {
        const msgFalta = String(result?.message || rpcText || `HTTP ${rpcRes.status}`)
        if (msgFalta.includes('PRESTAMO_YA_TIENE_DEVOLUCIONES_O_FACTURAS')) {
          return jsonError('No se puede revertir o anular un despacho que tiene préstamos asociados con devoluciones o facturaciones ya registradas.', 400, request)
        }
        if (msgFalta.includes('FLETE_PAGADO')) {
          return jsonError('Revierte primero la liquidación del transportista antes de devolver o anular el despacho', 400, request)
        }
        // Compatibilidad de rollout (igual que en el principal): sin la RPC del
        // release 17 tampoco hubo egreso al aprobar, así que no hay que reingresar.
        const faltaRelease17 = msgFalta.includes('Could not find the function') || msgFalta.includes('PGRST202')
        if (!faltaRelease17) {
          return jsonError(`No se pudo revertir el despacho con reingreso atómico: ${msgFalta}`, 400, request)
        }
        console.warn(`[RELEASE17-FALLBACK] revertir_despacho_inventario_atomica ausente; se omite el reingreso del despacho ${despachoId}.`)
      } else if (!result?.ok) {
        return jsonError('La RPC no confirmó el reingreso atómico', 500, request)
      } else {
        reingresoDespachoAtomica = result
      }
    }
    const esReversionAprobadoAtomica = reingresoDespachoAtomica?.finanzas_revertidas === true;

    // OP-2026-052 (N1): anular un pendiente con pagos anotados aplica la decisión (saldo a favor,
    // otro despacho o no cobrado), cambia el estado y anota en la auditoría, todo en una transacción.
    let anulacionConPagos = null;
    if (esAnularPendiente && pagosEnJuego?.requiere_decision_anular) {
      const anRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/anular_despacho_con_pagos_staging`, {
        method: 'POST', headers,
        body: JSON.stringify({
          p_despacho_id: despachoId,
          p_usuario_id: operador.actor_id || operador.id,
          p_usuario_nombre: operador.nombre,
          p_usuario_rol: operador.rol,
          p_destino: destinoPagoAnotado,
          p_motivo: String(body.motivo_anulacion || '').trim(),
        }),
      });
      if (!anRes.ok) {
        const t = await anRes.text();
        if (t.includes('MOTIVO_REQUERIDO')) return jsonError('Escribe el motivo de la anulación (mínimo 10 caracteres).', 400, request);
        if (t.includes('DECISION_PAGOS_REQUERIDA')) return json({ error: 'Elige qué pasó con los pagos anotados antes de anular.', code: 'DECISION_PAGOS_REQUERIDA', pagos: pagosEnJuego }, 409, request);
        return jsonError(`No se pudo anular el despacho: ${t.slice(0, 200)}`, 400, request);
      }
      anulacionConPagos = await anRes.json();
    }

    // 4. Actualizar estado
    const updateData = { estado: nuevoEstado };
    if (esAnularPendiente && body.motivo_anulacion) updateData.motivo_anulacion = String(body.motivo_anulacion).trim();
    const ahora = new Date().toISOString();
    if (nuevoEstado === 'despachada') {
      updateData.despachada_en = ahora;
      updateData.aprobado_por_nombre = operador.nombre;
    }
    if (nuevoEstado === 'entregada') {
      updateData.entregada_en = ahora;
      if (!desp.despachada_en) updateData.despachada_en = ahora; // auto-despachar
      // Guardar tasa del momento de entrega
      if (tasaBcv && Number(tasaBcv) > 0) updateData.tasa_snapshot = Number(tasaBcv);
    }
    if (nuevoEstado === 'pendiente' && (desp.estado === 'despachada' || desp.estado === 'entregada')) {
      if (desp.flete_pagado) return jsonError('Revierte primero la liquidación del transportista antes de devolver el despacho', 400, request);
      updateData.motivo_devolucion = body.motivo_devolucion;
      updateData.entregada_en = null;
      // S1-T2: resetear flag de liquidación al chofer para que el despacho re-entre al pool de deudas
      updateData.flete_pagado = false;
    }
    if (nuevoEstado === 'anulada' && (desp.estado === 'despachada' || desp.estado === 'entregada')) {
      if (desp.flete_pagado) return jsonError('Revierte primero la liquidación del transportista antes de anular el despacho', 400, request);
      updateData.motivo_anulacion = body.motivo_anulacion;
      // S1-T2: resetear flag de liquidación al chofer en anulaciones también
      updateData.flete_pagado = false;
    }
    if (nuevoEstado === 'despachada' && desp.estado === 'entregada') {
      updateData.entregada_en = null;
    }

    // Resetear metadatos de pago COD si se devuelve o anula desde despachada o entregada
    if (['pendiente', 'anulada'].includes(nuevoEstado) && (desp.estado === 'despachada' || desp.estado === 'entregada')) {
      const cleanFormaPago = (fpRaw) => {
        if (!fpRaw) return fpRaw;
        try {
          const fps = typeof fpRaw === 'string' ? JSON.parse(fpRaw) : fpRaw;
          if (Array.isArray(fps)) {
            const updated = fps.map(f => {
              if (f.metodo === 'Cobro a destino') {
                const copy = { ...f };
                copy.cobro_destino_pagado = false;
                if (Array.isArray(copy.metodos_pagados) && copy.metodos_pagados.length > 0) {
                  copy.metodo_propuesto = copy.metodos_pagados.map(p => ({
                    metodo: p.metodo,
                    monto: String(p.monto),
                    referencia: p.referencia || ""
                  }));
                }
                delete copy.metodos_pagados;
                return copy;
              }
              return f;
            });
            return JSON.stringify(updated);
          }
        } catch (err) {
          console.error('[CXC] Error reseteando metadatos de pago COD:', err);
        }
        return fpRaw;
      };

      if (desp.forma_pago) updateData.forma_pago = cleanFormaPago(desp.forma_pago);
      if (desp.forma_pago_cliente) updateData.forma_pago_cliente = cleanFormaPago(desp.forma_pago_cliente);
    }

    // 4b. La RPC financiera (o N57 en aprobado) ya revierte CxC dentro de la misma transacción.
    // Mantener este bloque solo para transiciones no cubiertas por esas RPC.
    if (!esReversionEntregaAtomica && !esReversionAprobadoAtomica && ['pendiente', 'anulada'].includes(nuevoEstado) && (desp.estado === 'despachada' || desp.estado === 'entregada')) {
      try {
        const clienteCxCId = desp.cliente_factura_id || desp.cliente_id;
        if (clienteCxCId) {
          // Eliminar tanto cargos como abonos asociados a este despacho
          await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}`, {
            method: 'DELETE',
            headers,
          });
          console.log(`[CXC] Movimientos CxC eliminados para despacho ${despachoId}`);
          
          // Recalcular saldo pendiente del cliente de forma unificada
          await recalcularSaldoPendienteCliente(clienteCxCId, env, headers);
        }
      } catch (cxcRevErr) {
        console.error('[CXC] Error al revertir CxC:', cxcRevErr?.message);
        /* no crítico — no bloquear operación por error CxC */
      }
    }

    // 4c. La RPC financiera (o N57 en aprobado) ya elimina la comisión dentro de la misma transacción.
    if (!esReversionEntregaAtomica && !esReversionAprobadoAtomica && ['despachada', 'entregada'].includes(desp.estado) && ['pendiente', 'anulada'].includes(nuevoEstado)) {
      try {
        await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}`, {
          method: 'DELETE', headers,
        });
        console.log('[COMISION] Comisión eliminada por reversión de despacho.');
      } catch (comRevErr) {
        console.error('[COMISION] Error al revertir comisión:', comRevErr?.message);
      }
    }

    // La RPC de entrega/reversión (y N57 en aprobado) ya actualiza estado, inventario,
    // motivos y metadatos COD de forma atómica.
    if (nuevoEstado !== 'entregada' && !aprobacionAtomica && !esReversionAprobadoAtomica) {
      const patchData = esReversionEntregaAtomica
        ? Object.fromEntries(Object.entries(updateData).filter(([key]) => !['estado', 'entregada_en'].includes(key)))
        : updateData;
      if (Object.keys(patchData).length > 0) {
        const patchRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}`, {
          method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
          body: JSON.stringify(patchData),
        });
        if (!patchRes.ok) {
          const err = await patchRes.text();
          console.error('[DESPACHOS] Error al hacer PATCH notas_despacho:', err);
          return jsonError(`Error BD al actualizar despacho: ${err}`, 500, request);
        }
      }
    }

    // 5. Al aprobar (despachada): registrar cargo CxC si hay saldo a crédito / abono si hay Saldo a Favor
    if (nuevoEstado === 'despachada') {
      try {
        const fpRaw = desp.forma_pago_cliente || desp.forma_pago || '[]';
        let itemsCargos = []; // [{ monto: number, dias: number|null, metodo: 'cxc'|'cod', desc: string }]
        let abonoSaldoFavor = null; // { monto: number, origen: string }
        const descuentoDespacho = Number(desp.descuento_total_usd || 0)
        let fps = [];
        try {
          fps = typeof fpRaw === 'string' ? JSON.parse(fpRaw) : fpRaw;
          if (Array.isArray(fps)) {
            const cxc = fps.find(f => f.metodo === 'Cta por cobrar');
            const cod = fps.find(f => f.metodo === 'Cobro a destino');
            const sf = fps.find(f => f.metodo === 'Saldo a Favor');
            if (cxc && Number(cxc.monto) > 0) {
              itemsCargos.push({
                monto: Math.max(0, Number(cxc.monto) - descuentoDespacho),
                dias: cxc.diasVencimiento ? parseInt(cxc.diasVencimiento, 10) : null,
                metodo: 'cxc',
                desc: ' (Crédito)'
              });
            }
            if (cod && Number(cod.monto) > 0) {
              itemsCargos.push({
                monto: Number(cod.monto),
                dias: cod.diasVencimiento ? parseInt(cod.diasVencimiento, 10) : null,
                metodo: 'cod',
                desc: ' (COD)'
              });
            }
            if (sf && Number(sf.monto) > 0) {
              abonoSaldoFavor = {
                monto: Number(sf.monto),
                origen: sf.forma_pago_origen || 'Crédito'
              };
            }
          }
        } catch {
          if (fpRaw === 'Cta por cobrar' && Number(desp.total_usd) > 0) {
            itemsCargos.push({
              monto: Math.max(0, Number(desp.total_usd) - descuentoDespacho),
              dias: null,
              metodo: 'cxc',
              desc: ' (Crédito)'
            });
          }
        }

        let cot = null;
        if (desp.cotizacion_id) {
          const cotRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/cotizaciones?id=eq.${desp.cotizacion_id}&select=cliente_id,numero`,
            { headers }
          );
          if (cotRes.ok) {
            const cotList = await cotRes.json();
            cot = cotList[0] || null;
          }
        }
        const clienteCxCId = desp.cliente_factura_id || desp.cliente_id || (cot ? cot.cliente_id : null);

        if (clienteCxCId) {
          // 5.a. Registrar cargos
          if (itemsCargos.length > 0) {
            const cxcExistRes = await fetch(
              `${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}&tipo=eq.cargo&select=id`,
              { headers }
            );
            const cxcExist = await cxcExistRes.json();
            if (!Array.isArray(cxcExist) || cxcExist.length === 0) {
              for (const item of itemsCargos) {
                const saldoRes = await fetch(
                  `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteCxCId}&select=saldo_pendiente`,
                  { headers }
                );
                const [clienteSaldo] = await saldoRes.json();
                const saldoActual = Number(clienteSaldo?.saldo_pendiente || 0);
                const nuevoSaldo = saldoActual + item.monto;

                const cargoRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
                  method: 'POST',
                  headers: { ...headers, Prefer: 'return=minimal' },
                  body: JSON.stringify({
                    cliente_id: clienteCxCId,
                    despacho_id: despachoId,
                    tipo: 'cargo',
                    monto_usd: item.monto,
                    saldo_usd: nuevoSaldo,
                    descripcion: `Orden de despacho #${cot ? cot.numero : despachoId}${item.desc}`,
                    registrado_por: user.operator_id,
                    // cuentas_por_cobrar no tiene fecha_vencimiento; esa columna pertenece a CxP.
                    metodo_pago: item.metodo
                  }),
                });
                if (!cargoRes.ok) {
                  const cargoError = await cargoRes.text();
                  throw new Error(`Error al crear cargo CxC: ${cargoError}`);
                }
              }
            }
          }

          // 5.b. Registrar abono por Saldo a Favor
          if (abonoSaldoFavor) {
            const abonoExistRes = await fetch(
              `${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}&tipo=eq.consumo_credito&select=id`,
              { headers }
            );
            const abonoExist = await abonoExistRes.json();
            if (!Array.isArray(abonoExist) || abonoExist.length === 0) {
              const saldoRes = await fetch(
                `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteCxCId}&select=saldo_pendiente`,
                { headers }
              );
              const [clienteSaldo] = await saldoRes.json();                  const saldoFavorActual = Number(clienteSaldo?.saldo_a_favor || 0);
                  const nuevoSaldoFavor = Math.max(0, saldoFavorActual - abonoSaldoFavor.monto);

              await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {

                method: 'POST', headers,
                body: JSON.stringify({
                  cliente_id: clienteCxCId,
                  despacho_id: despachoId,
                  tipo: 'consumo_credito',
                  monto_usd: abonoSaldoFavor.monto,
                  saldo_usd: nuevoSaldoFavor,
                  forma_pago_abono: 'Saldo a favor',
                  referencia: `Despacho #${cot ? cot.numero : despachoId}`,
                  descripcion: `Pago con Saldo a Favor (${abonoSaldoFavor.origen.toUpperCase()})`,
                  registrado_por: user.operator_id
                }),
              });
            }
          }

          // 5.c. Registrar crédito por vuelto/excedente a Saldo a Favor
          const totalAsignado = fps.reduce((acc, f) => acc + (Number(f.monto) || 0), 0);
          const excedente = totalAsignado - Number(desp.total_usd || 0);
          const tieneVueltoAFavor = fps.some(f => f.vuelto_a_favor === true);

          if (excedente > 0.015 && tieneVueltoAFavor) {
            const creditoExistRes = await fetch(
              `${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}&tipo=eq.credito&select=id`,
              { headers }
            );
            const creditoExist = await creditoExistRes.json();
            if (!Array.isArray(creditoExist) || creditoExist.length === 0) {
              const saldoRes = await fetch(
                `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteCxCId}&select=saldo_pendiente`,
                { headers }
              );
              const [clienteSaldo] = await saldoRes.json();
              const saldoActual = Number(clienteSaldo?.saldo_pendiente || 0);

              await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
                method: 'POST', headers,
                body: JSON.stringify({
                  cliente_id: clienteCxCId,
                  despacho_id: despachoId,
                  tipo: 'credito',
                  monto_usd: Math.round(excedente * 100) / 100,
                  saldo_usd: saldoActual,
                  referencia: `Despacho #${cot ? cot.numero : despachoId}`,
                  descripcion: `Excedente de pago en Despacho #${cot ? cot.numero : despachoId}`,
                  registrado_por: user.operator_id
                }),
              });
            }
          }

          // Recalcular saldo del cliente una sola vez al final
          await recalcularSaldoPendienteCliente(clienteCxCId, env, headers);
        }
      } catch (cxcErr) {
        console.error('[CXC] Error al registrar CxC al aprobar:', cxcErr?.message);
        /* no crítico — no bloquear aprobación por error CxC */
      }
    }

    // 5b. Calcular comisión al aprobar o entregar
    if (!entregaFinanzasAtomica && !esReversionEntregaAtomica && (nuevoEstado === 'despachada' || nuevoEstado === 'entregada')) {
      try {
        const vendedorIdComision = await obtenerVendedorComisionId(desp, headers, env);
        const vendRolRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${vendedorIdComision}&select=rol,markup_pct`,
          { headers }
        );
        const [vendRol] = await vendRolRes.json();
        console.log('[COMISION] rol vendedor:', vendRol?.rol, 'markup:', vendRol?.markup_pct);

        let esDonacion = false;
        if (desp.forma_pago) {
          try {
            const fps = typeof desp.forma_pago === 'string' ? JSON.parse(desp.forma_pago) : desp.forma_pago;
            if (Array.isArray(fps)) {
              esDonacion = fps.some(f => f.metodo === 'Donación');
            } else if (typeof fps === 'string') {
              esDonacion = fps === 'Donación';
            }
          } catch {
        // La forma de pago puede llegar como texto legacy; se conserva el valor por defecto.
      }
        }

        // El desarrollador virtual es el operador de prueba de staging. No es
        // un vendedor administrativo exento: el Tester necesita validar el
        // ciclo completo de comisión con el UUID sintético 0000... que la
        // migración 073 registra en public.usuarios.
        const vendedorVirtual = vendedorIdComision === SUPER_ADMIN_UUID || desp.vendedor_id === SUPER_ADMIN_UUID;
        const rolExento = ['jefe', 'logistica', 'administracion', 'desarrollador'].includes(vendRol?.rol);
        if (!esDonacion && (vendedorVirtual || (!rolExento && (vendRol?.rol !== 'vendedor_sin_comision' || parseFloat(vendRol?.markup_pct || 0) > 0)))) {
          const comRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/calcularcomisiondespacho`, {
            method: 'POST', headers,
            body: JSON.stringify({ p_despachoid: despachoId }),
          });
          const comBody = await comRes.text();
          if (!comRes.ok) {
            console.error('[COMISION] Error al calcular:', comBody);
            if (nuevoEstado === 'entregada') {
              throw new Error(`No se pudo crear la comisión: ${comBody || `HTTP ${comRes.status}`}`);
            }
          } else {
            console.log('[COMISION] RPC calcularcomisiondespacho:', comBody || 'sin retorno');
            if (nuevoEstado === 'entregada') {
              const verifyComRes = await fetch(
                `${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&select=id`,
                { headers }
              );
              const verifyComRows = verifyComRes.ok ? await verifyComRes.json() : [];
              if (!Array.isArray(verifyComRows) || verifyComRows.length === 0) {
                throw new Error('La entrega terminó sin crear la comisión del despacho');
              }
              await reconciliarDescuentoComisionRemota(desp, despachoId, headers, env);
            }
          }
        } else {
          console.log('[COMISION] Vendedor sin comisión, rol administrativo o donación, se omite el cálculo.');
        }
      } catch (comEx) {
        console.error('[COMISION] Error al calcular:', comEx?.message);
        if (nuevoEstado === 'entregada') throw comEx;
      }
    }

    // 6. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'COTIZACION', accion: 'ACTUALIZAR_DESPACHO',
      entidadTipo: 'nota_despacho', entidadId: despachoId,
      meta: { estado_anterior: desp.estado, estado_nuevo: nuevoEstado, cotizacion_id: desp.cotizacion_id, bloqueo_stock_aprobacion: aprobacionAtomica ? 'aplicado' : 'off',
        ...(aprobacionAtomica?.faltantes?.length ? { stock_faltantes: aprobacionAtomica.faltantes } : {}),
      }, ip,
    });

    if (['despachada', 'entregada', 'anulada'].includes(nuevoEstado) && desp.estado !== nuevoEstado) {
      await avisarDespacho(env, { tipo: nuevoEstado, despachoId, actor: operador });
    }

    return json({
      ok: true,
      nuevoEstado,
      idempotencyKey,
      inventario_atomico: Boolean(entregaFinanzasAtomica || esReversionEntregaAtomica || reingresoDespachoAtomica),
      reingreso_inventario: Boolean(reingresoDespachoAtomica),
      reingreso_movimientos: reingresoDespachoAtomica?.movimientos ?? null,
      bloqueo_stock_aprobacion: aprobacionAtomica ? 'sql_atomic' : null,
      bloqueo_productos: aprobacionAtomica?.productos ?? null,
      stock_faltantes: aprobacionAtomica?.faltantes ?? null,
      finanzas_atomicas: Boolean(entregaFinanzasAtomica?.finanzas_atomicas || esReversionEntregaAtomica),
      frontera_financiera: entregaFinanzasAtomica ? 'sql_atomic' : null,
      // Migración 264: contadores para el toast/UX de reversión consciente de devoluciones.
      abonos_devolucion_anulados: reversaResultadoStaging?.abonos_devolucion_anulados ?? null,
      credito_anulado_usd: reversaResultadoStaging?.credito_anulado_usd ?? null,
      // OP-2026-052: qué pasó con los pagos al reabrir o anular
      pagos_reabrir: reversaResultadoStaging?.pagos ?? null,
      pagos_anular: anulacionConPagos,
    }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al actualizar despacho', 500, request);
  }
}

export async function handleReciclarDespacho(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { despachoId } = body;
  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);

  try {
    // 1. Obtener despacho (filtrado por cuenta_id — OP-2026-124)
    const dRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}&select=*`,
      { headers }
    );
    if (!dRes.ok) return jsonError('Error al consultar el despacho', 500, request);
    const [desp] = await dRes.json();
    if (!desp) return jsonError('Despacho no encontrado', 404, request);
    if (desp.estado !== 'anulada') return jsonError('Solo se pueden reciclar despachos anulados', 400, request);

    const rolOp = operador.rol;
    const esVendedorPropio = ['vendedor', 'vendedor_sin_comision', 'supervisor'].includes(rolOp) && desp.vendedor_id === operador.id;
    if (!['administracion', 'jefe', 'desarrollador'].includes(rolOp) && !esVendedorPropio) {
      return jsonError('No tiene permiso para reciclar despachos', 403, request);
    }

    // 2. Obtener cotización original y sus ítems ANTES de crear la nueva cotización
    const cotRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cotizaciones?id=eq.${desp.cotizacion_id}&cuenta_id=eq.${operador.cuenta_id}&select=*`,
      { headers }
    );
    if (!cotRes.ok) return jsonError('Error al consultar cotización original', 500, request);
    const [cotOrig] = await cotRes.json();
    if (!cotOrig) return jsonError('Cotización original no encontrada', 404, request);

    const itemsRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cotizacion_items?cotizacion_id=eq.${desp.cotizacion_id}&select=producto_id,codigo_snap,nombre_snap,unidad_snap,cantidad,precio_unit_usd,descuento_pct,total_linea_usd,orden,origen&order=orden.asc`,
      { headers }
    );
    if (!itemsRes.ok) return jsonError('No se pudieron leer los productos de la cotización original', 500, request);
    const items = await itemsRes.json();
    if (!Array.isArray(items) || items.length === 0) {
      return jsonError('La cotización original no tiene productos para reutilizar', 400, request);
    }

    // 3. Crear nueva cotización borrador (con cuenta_id, corte_usd y vehiculo_id)
    const nuevaRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?select=id,numero`, {
      method: 'POST', headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        cuenta_id: operador.cuenta_id,
        version: 1,
        cliente_id: cotOrig.cliente_id,
        vendedor_id: cotOrig.vendedor_id,
        transportista_id: cotOrig.transportista_id,
        vehiculo_id: cotOrig.vehiculo_id || null,
        estado: 'borrador',
        subtotal_usd: cotOrig.subtotal_usd,
        descuento_global_pct: cotOrig.descuento_global_pct,
        descuento_usd: cotOrig.descuento_usd,
        costo_envio_usd: cotOrig.costo_envio_usd,
        corte_usd: cotOrig.corte_usd || 0,
        total_usd: cotOrig.total_usd,
        notas_cliente: cotOrig.notas_cliente,
        notas_internas: cotOrig.notas_internas,
      }),
    });
    if (!nuevaRes.ok) return jsonError('Error al crear cotización', 500, request);
    const [nueva] = await nuevaRes.json();

    // 4. Copiar items verificando respuesta (si falla, borrar la cotización borrador vacía)
    const copyRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cotizacion_items`, {
      method: 'POST', headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(items.map(it => ({ ...it, origen: it.origen || 'inventario', cotizacion_id: nueva.id }))),
    });
    if (!copyRes.ok) {
      const errCopy = await copyRes.text();
      await fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?id=eq.${nueva.id}&cuenta_id=eq.${operador.cuenta_id}`, {
        method: 'DELETE', headers,
      }).catch(() => null);
      return jsonError(`No se pudieron copiar los productos a la cotización nueva: ${errCopy}`, 500, request);
    }

    // 5. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'COTIZACION', accion: 'RECICLAR_DESPACHO',
      entidadTipo: 'cotizacion', entidadId: nueva.id,
      meta: { despacho_id: despachoId, cotizacion_original_id: desp.cotizacion_id, total_usd: cotOrig.total_usd }, ip,
    });

    return json({ id: nueva.id, numero: nueva.numero }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al reciclar despacho', 500, request);
  }
}

// ── Corregir códigos de productos externos antes de aprobar ─────────────────
// Solo cambia el texto codigo_snap de líneas externas (sin producto_id) de un
// despacho aun 'pendiente'. No toca inventario, precios, pagos ni totales:
// es la operacion ligera que administracion usa al aprobar para reemplazar el
// codigo automatico (EXT#######) por el codigo real del producto.
export async function handleEditarCodigosExternos(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  if (!['administracion', 'jefe', 'desarrollador'].includes(operador.rol)) {
    return jsonError('No tienes permiso para corregir códigos de productos externos', 403, request);
  }

  let body;
  try { body = await request.json(); }
  catch { return jsonError('Body inválido', 400, request); }
  const { despachoId, codigos } = body;
  // codigos: [{ itemId, codigo }]

  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);
  if (!Array.isArray(codigos) || codigos.length === 0) return jsonError('codigos no puede estar vacío', 400, request);

  const cambios = [];
  const vistos = new Set();
  for (const c of codigos) {
    const itemId = c?.itemId;
    const codigo = typeof c?.codigo === 'string' ? c.codigo.trim() : '';
    if (!itemId || !isValidUuid(itemId)) return jsonError('itemId inválido', 400, request);
    if (!codigo) return jsonError('El código no puede estar vacío', 400, request);
    if (codigo.length > 40) return jsonError('El código no puede exceder 40 caracteres', 400, request);
    if (vistos.has(itemId)) return jsonError('Item repetido en la petición', 400, request);
    vistos.add(itemId);
    cambios.push({ itemId, codigo });
  }

  try {
    // 1. El despacho debe pertenecer a la cuenta y seguir por aprobar.
    const despachoRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}&select=id,estado,numero`,
      { headers },
    );
    if (!despachoRes.ok) return jsonError('Error al verificar despacho', 500, request);
    const [despacho] = await despachoRes.json();
    if (!despacho) return jsonError('Despacho no encontrado', 404, request);
    if (despacho.estado !== 'pendiente') {
      return jsonError('Los códigos solo pueden corregirse antes de aprobar el despacho', 400, request);
    }

    // 2. Solo líneas externas (producto_id IS NULL) de este despacho.
    const itemsRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/notas_despacho_items?despacho_id=eq.${despachoId}&producto_id=is.null&select=id,codigo_snap,nombre_snap`,
      { headers },
    );
    if (!itemsRes.ok) return jsonError('Error al verificar productos externos', 500, request);
    const externos = await itemsRes.json();
    const externosMap = new Map(externos.map(it => [it.id, it]));
    for (const { itemId } of cambios) {
      if (!externosMap.has(itemId)) {
        return jsonError('Solo se pueden corregir códigos de productos externos de este despacho', 400, request);
      }
    }

    // 3. Aplicar un PATCH por código modificado (el filtro producto_id=is.null
    //    hace imposible tocar aquí una línea de inventario).
    const aplicados = [];
    for (const { itemId, codigo } of cambios) {
      const actual = externosMap.get(itemId);
      if ((actual.codigo_snap || '') === codigo) continue;
      const patchRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/notas_despacho_items?id=eq.${itemId}&despacho_id=eq.${despachoId}&producto_id=is.null`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ codigo_snap: codigo }),
        },
      );
      if (!patchRes.ok) return jsonError('Error al actualizar el código del producto', 500, request);
      const filas = await patchRes.json();
      if (!Array.isArray(filas) || filas.length === 0) {
        return jsonError('No se pudo actualizar el código del producto', 409, request);
      }
      aplicados.push({
        item_id: itemId,
        nombre: actual.nombre_snap,
        codigo_anterior: actual.codigo_snap,
        codigo_nuevo: codigo,
      });
    }

    if (aplicados.length > 0) {
      await registrarAuditoria(env, headers, {
        usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
        categoria: 'DESPACHO', accion: 'CORREGIR_CODIGO_EXTERNO',
        descripcion: `Corrigió ${aplicados.length} código(s) de productos externos del despacho DES-${String(despacho.numero).padStart(5, '0')}`,
        entidadTipo: 'nota_despacho', entidadId: despachoId,
        meta: { cambios: aplicados }, ip,
      });
    }

    return json({ ok: true, actualizados: aplicados.length }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al corregir códigos', 500, request);
  }
}

export async function handleEditarItemsDespacho(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  // ── 1. Solo administración o jefes pueden editar ítems de despacho ──────────
  // OP-2026-070: el vendedor también puede, solo en SUS despachos pendientes, con precios de
  // lista y sin tocar pagos (reglas en src/utils/edicionVendedorDespacho.js y en la base).
  if (!['administracion', 'jefe', 'desarrollador'].includes(operador.rol) && !esRolVendedor(operador.rol)) {
    return jsonError('Solo administración puede editar ítems del despacho', 403, request);
  }

  let body;
  try { body = await request.json(); }
  catch { return jsonError('Body inválido', 400, request); }

  const { despachoId, items, pagos } = body;
  // OP-2026-053: si la edición deja pagos del cliente sin deuda, el operador decide: 'mantener' | 'saldo_favor'
  const destinoPagos = ['mantener', 'saldo_favor'].includes(body.destinoPagos) ? body.destinoPagos : null;
  // items: [{ producto_id, codigo_snap, nombre_snap, unidad_snap, cantidad, precio_unit_usd, descuento_pct, orden }]
  // pagos: string (JSON stringified array of payments)

  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);
  if (!Array.isArray(items) || items.length === 0) return jsonError('items no puede estar vacío', 400, request);
  // OP-2026-055 (N3): un Cruce nuevo o cambiado debe decir contra qué se cruzó
  if (pagos) {
    const prevRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&select=forma_pago`, { headers });
    const [prevFp] = prevRes.ok ? await prevRes.json() : [];
    const errCruceItems = errorCruceSinExplicacion(pagos, prevFp?.forma_pago);
    if (errCruceItems) return jsonError(errCruceItems, 400, request);
  }

  if (esRolVendedor(operador.rol)) {
    try {
      const rv = await validarEdicionVendedor({ env, headers, operador, despachoId, items, pagos, destinoPagos: body.destinoPagos });
      if (rv) return jsonError(rv.error, rv.status, request);
    } catch (e) {
      return jsonError(e.message || 'No se pudo validar la edición', 500, request);
    }
  }

  try {
    const checkRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&select=cliente_id,cliente_factura_id`, { headers });
    const despList = await checkRes.json();
    const despacho = despList?.[0];
    if (despacho) {
      const cliToCheck = despacho.cliente_factura_id || despacho.cliente_id;
      if (cliToCheck) {
        const cliRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${cliToCheck}&select=vendedor_id,vendedor:usuarios!clientes_vendedor_id_fkey(rol)`, { headers });
        if (cliRes.ok) {
          const cliData = await cliRes.json();
          if (Array.isArray(cliData) && cliData.length > 0) {
            // La consulta se conserva para compatibilidad con el flujo legacy.
          }
        }
      }
    }

    if (pagos) {
      try {
        const fps = typeof pagos === 'string' ? JSON.parse(pagos) : pagos;
        if (Array.isArray(fps)) {
          const cxc = fps.find(f => f.metodo === 'Cta por cobrar');
          if (cxc) {
            const dias = parseInt(cxc.diasVencimiento, 10);
            if (isNaN(dias) || dias <= 0) {
              return jsonError('Los días de vencimiento son obligatorios para cuentas por cobrar', 400, request);
            }
          }
        }
      } catch {
        // Operación auxiliar best-effort; no debe ocultar ni revertir el flujo principal.
      }
    }

    // ── 2. OP-2026-053: artículos + cuenta del cliente en UNA transacción ──────
    // La función edita los artículos (editar_despacho_profundidad) y ajusta SOLO los movimientos
    // propios del despacho (cargos, consumo de saldo a favor y vuelto). No toca créditos de
    // devolución ni abonos reales; si quedarían pagos sin deuda exige la decisión, y anota el
    // antes y el después en la auditoría (EDICION_PROFUNDA_CXC). Si algo falla, no se guarda nada.
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/editar_despacho_profundidad_con_cxc_staging`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        p_despacho_id:    despachoId,
        p_nuevos_items:   items,
        p_usuario_id:     operador.id,
        p_usuario_nombre: operador.nombre,
        p_usuario_rol:    operador.rol,
        p_forma_pago:     pagos || null,
        p_destino_pagos:  destinoPagos,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      const decision = err.match(/DECISION_PAGOS_REQUERIDA:([\d.]+)/);
      if (decision) {
        const monto = Number(decision[1]);
        return json({
          error: `Con este cambio, $${monto.toFixed(2)} que el cliente ya pagó quedarían sin deuda. Elige qué hacer con ese dinero.`,
          code: 'DECISION_PAGOS_REQUERIDA', pagos: { pagado_de_mas_nuevo: monto },
        }, 409, request);
      }
      const sinFavor = err.match(/SALDO_FAVOR_INSUFICIENTE:([\d.]+)/);
      if (sinFavor) return jsonError(`El cliente solo tiene $${Number(sinFavor[1]).toFixed(2)} de saldo a favor disponible. Ajusta el pago con saldo a favor.`, 400, request);
      const vueltoUsado = err.match(/VUELTO_YA_USADO:([\d.]+)/);
      if (vueltoUsado) return jsonError(`El vuelto que quedó como saldo a favor ya se usó (disponible: $${Number(vueltoUsado[1]).toFixed(2)}). No se puede quitar o reducir.`, 400, request);
      let msg = 'Error al editar despacho';
      if (err.includes('PRESTAMO_YA_TIENE_DEVOLUCIONES_O_FACTURAS')) msg = 'No se puede editar un despacho aprobado con préstamos que ya tienen devoluciones o facturaciones registradas';
      if (err.includes('PRESTAMO_CANTIDAD_MENOR_A_MOVIMIENTOS')) msg = 'No se puede reducir un préstamo por debajo de la cantidad ya devuelta o facturada';
      if (err.includes('STOCK_INSUFICIENTE')) msg = err.split(': ')[1] || err;
      if (err.includes('ESTADO_INVALIDO')) msg = 'El despacho no se puede editar en su estado actual';
      return jsonError(msg, 400, request);
    }
    let edicionCxc = null;
    try { edicionCxc = await res.json(); } catch { edicionCxc = null; }

    // ── 2a-bis. Retirar el libro de devoluciones/intercambios ya absorbidos ────
    // Los ítems recién guardados son el consolidado (neto) del despacho. Si las
    // devoluciones/intercambios siguieran vivos, la vista los volvería a aplicar
    // y duplicaría artículos (bug DES-04161 / DES-04243). Los movimientos de
    // Kardex de la entrega se conservan: solo se retira el registro de control.
    const devolucionesRetiradas = await retirarDevolucionesAbsorbidas(despachoId, headers, env, {
      usuarioId: operador.id,
      usuarioNombre: operador.nombre,
      usuarioRol: operador.rol,
      ip,
    });

    // ── 2b. (OP-2026-053) La cuenta del cliente ya se ajustó dentro de la transacción de arriba.

    // Recalcular comision si ya existe
    const comRes = await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&select=id`, { headers });
    const comEntries = await comRes.json();
    if (Array.isArray(comEntries) && comEntries.length > 0) {
      const dResCheck = await fetch(
        `${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&select=vendedor_id,cliente_id`,
        { headers }
      );
      const [despCheck] = await dResCheck.json();
      const vendedorIdComision = await obtenerVendedorComisionId(despCheck, headers, env);
      const vendRolRes4 = await fetch(
        `${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${vendedorIdComision}&select=rol,markup_pct`,
        { headers }
      );
      const [vendRol4] = await vendRolRes4.json();
      console.log('[COMISION][EDITAR_ITEMS] rol vendedor:', vendRol4?.rol, 'markup:', vendRol4?.markup_pct);

      if (!['jefe', 'logistica', 'administracion', 'desarrollador'].includes(vendRol4?.rol) && (vendRol4?.rol !== 'vendedor_sin_comision' || parseFloat(vendRol4?.markup_pct || 0) > 0)) {
        await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}`, {
          method: 'DELETE', headers,
        });
        await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/calcularcomisiondespacho`, {
          method: 'POST', headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ p_despachoid: despachoId }),
        });
      }
    }

    return json({ ok: true, devoluciones_retiradas: devolucionesRetiradas, cxc: edicionCxc }, 200, request);
  } catch (e) {
    console.error('[EDITAR_ITEMS] Error:', e);
    return jsonError(e.message || 'Error interno al procesar el cambio', 500, request);
  }
}

// Retira los registros de devolución/intercambio de un despacho cuando la
// edición profunda reescribió sus ítems al estado consolidado (neto). Esos
// registros ya quedaron absorbidos en las líneas nuevas; de conservarlos, la
// vista los volvería a aplicar y duplicaría artículos (bug DES-04161/DES-04243).
// Devuelve la cantidad de registros retirados y deja bitácora del retiro.
export async function retirarDevolucionesAbsorbidas(despachoId, headers, env, auditoria) {
  const [devRes, intRes] = await Promise.all([
    fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devoluciones?despacho_id=eq.${despachoId}&select=id`, { headers }),
    fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devolucion_intercambios?despacho_id=eq.${despachoId}&select=id`, { headers }),
  ]);
  if (!devRes.ok || !intRes.ok) {
    throw new Error('No se pudieron leer las devoluciones del despacho');
  }
  const devoluciones = (await devRes.json()) || [];
  const intercambios = (await intRes.json()) || [];
  const retirados = devoluciones.length + intercambios.length;
  if (retirados === 0) return 0;

  // Orden seguro: primero intercambios (hijos), luego devoluciones (padres).
  const delInt = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devolucion_intercambios?despacho_id=eq.${despachoId}`, {
    method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' },
  });
  if (!delInt.ok) throw new Error('No se pudieron retirar los intercambios absorbidos por la edición profunda');
  const delDev = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devoluciones?despacho_id=eq.${despachoId}`, {
    method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' },
  });
  if (!delDev.ok) throw new Error('No se pudieron retirar las devoluciones absorbidas por la edición profunda');
  const flagRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}`, {
    method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({ tiene_devoluciones: false }),
  });
  if (!flagRes.ok) throw new Error('No se pudo actualizar tiene_devoluciones del despacho');

  await registrarAuditoria(env, headers, {
    usuarioId: auditoria.usuarioId,
    usuarioNombre: auditoria.usuarioNombre,
    usuarioRol: auditoria.usuarioRol,
    categoria: 'COTIZACION',
    accion: 'EDICION_PROFUNDA_RETIRA_DEVOLUCIONES',
    descripcion: `Edición profunda del despacho ${despachoId}: retiradas ${devoluciones.length} devolución(es) y ${intercambios.length} intercambio(s) ya absorbidos por los ítems guardados`,
    entidadTipo: 'despacho',
    entidadId: despachoId,
    meta: { devoluciones_retiradas: devoluciones.length, intercambios_retirados: intercambios.length },
    ip: auditoria.ip || null,
  });

  console.log(`[EDITAR_ITEMS] Retiradas ${devoluciones.length} devolución(es) y ${intercambios.length} intercambio(s) absorbidos del despacho ${despachoId}.`);
  return retirados;
}

export async function handleGuardarDescuentos(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  // Solo administración o desarrollador
  if (!['administracion', 'jefe', 'desarrollador'].includes(operador.rol)) {
    return jsonError('Solo administración puede aplicar descuentos', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { despachoId, descuentos } = body;
  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);
  if (!Array.isArray(descuentos)) return jsonError('descuentos debe ser un array', 400, request);

  try {
    // 1. Obtener despacho
    const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&select=id,estado,cotizacion_id,total_usd,descuento_total_usd`, { headers });
    const [desp] = await dRes.json();
    if (!desp) return jsonError('Despacho no encontrado', 404, request);
    if (!['pendiente', 'despachada'].includes(desp.estado)) {
      return jsonError('Solo se pueden aplicar descuentos a despachos pendientes o despachados', 400, request);
    }

    // 2. Los descuentos se relacionan con cotizacion_items (migración 068),
    // y el frontend envía cotizacionItemId. No usar el id del snapshot
    // notas_despacho_items porque son identificadores distintos.
    const itemsRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cotizacion_items?cotizacion_id=eq.${desp.cotizacion_id}&select=id,total_linea_usd,precio_unit_usd,cantidad`,
      { headers }
    );
    if (!itemsRes.ok) return jsonError('No se pudieron cargar los artículos de la cotización', 500, request);
    const items = await itemsRes.json();
    const itemMap = Object.fromEntries((Array.isArray(items) ? items : []).map(i => [i.id, i]));

    // 3. Validar y calcular cada descuento
    const descuentosValidos = [];
    for (const d of descuentos) {
      const itemId = d.cotizacionItemId || d.cotizacion_item_id;
      if (!itemId || !isValidUuid(itemId)) continue;

      const item = itemMap[itemId];
      if (!item) continue;

      const descuento = calcularDescuentoValido(d.tipo, d.valor, item.total_linea_usd, item.cantidad);
      if (!descuento) continue;

      descuentosValidos.push({
        despacho_id: despachoId,
        cotizacion_item_id: itemId,
        tipo: descuento.tipo,
        valor: descuento.valor,
        monto_usd: descuento.montoUsd,
        aplicado_por: user.operator_id,
      });
    }

    if (descuentos.length > 0 && descuentosValidos.length === 0) {
      return jsonError('No se encontraron descuentos válidos para los artículos indicados', 400, request);
    }

    // 4. Eliminar descuentos existentes del despacho
    const deleteRes = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_descuentos?despacho_id=eq.${despachoId}`, {
      method: 'DELETE', headers,
    });
    if (!deleteRes.ok) return jsonError('Error al reemplazar descuentos existentes', 500, request);

    // 5. Insertar nuevos descuentos (si hay)
    if (descuentosValidos.length > 0) {
      const insRes = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_descuentos`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(descuentosValidos),
      });
      if (!insRes.ok) {
        const err = await insRes.text();
        return jsonError('Error al guardar descuentos: ' + err, 500, request);
      }
    }

    // 6. Calcular y actualizar descuento_total_usd en notas_despacho
    const descuentoTotal = descuentosValidos.reduce((sum, d) => sum + d.monto_usd, 0);
    const descTotalRounded = Math.round(descuentoTotal * 10000) / 10000;
    const descuentoPrevio = Number(desp.descuento_total_usd || 0);

    const totalRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ descuento_total_usd: descTotalRounded }),
    });
    if (!totalRes.ok) {
      const err = await totalRes.text();
      return jsonError('Error al actualizar total de descuentos: ' + err, 500, request);
    }

    // 7. Ajustar CxC si existe un cargo para este despacho
    const diffDescuento = descTotalRounded - descuentoPrevio;
    if (diffDescuento !== 0) {
      const cxcRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}&tipo=eq.cargo&select=id,monto_usd,cliente_id,metodo_pago`,
        { headers }
      );
      const cxcEntries = await cxcRes.json();
      if (Array.isArray(cxcEntries) && cxcEntries.length > 0) {
        const cxc = cxcEntries.find(c => c.metodo_pago === 'cxc') || cxcEntries[0];
        const nuevoMontoCxc = Math.max(0, Number(cxc.monto_usd) - diffDescuento);
        // Actualizar monto del cargo CxC
        await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?id=eq.${cxc.id}`, {
          method: 'PATCH', headers,
          body: JSON.stringify({ monto_usd: Math.round(nuevoMontoCxc * 10000) / 10000 }),
        });
        // Recalcular saldo pendiente de forma unificada para evitar drifts de coma flotante
        await recalcularSaldoPendienteCliente(cxc.cliente_id, env, headers);
      }

      // 8. Si ya existe comisión, eliminarla para recalcular con descuentos
      const comRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&select=id`,
        { headers }
      );
      const comEntries = await comRes.json();
      if (Array.isArray(comEntries) && comEntries.length > 0) {
        const vendedorIdComision = await obtenerVendedorComisionId(desp, headers, env);
        const vendRolRes3 = await fetch(
          `${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${vendedorIdComision}&select=rol,markup_pct`,
          { headers }
        );
        const [vendRol3] = await vendRolRes3.json();
        console.log('[COMISION][DESCUENTOS] rol vendedor:', vendRol3?.rol, 'markup:', vendRol3?.markup_pct);

        if (!['jefe'].includes(vendRol3?.rol) && (vendRol3?.rol !== 'vendedor_sin_comision' || parseFloat(vendRol3?.markup_pct || 0) > 0)) {
          // Eliminar comisión existente para que se recalcule
          await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}`, {
            method: 'DELETE', headers,
          });
          // Recalcular comisión con descuentos aplicados
          await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/calcularcomisiondespacho`, {
            method: 'POST', headers: { ...headers, Prefer: 'return=representation' },
            body: JSON.stringify({ p_despachoid: despachoId }),
          });
        }
      }
    }

    // 9. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'DESPACHO', accion: 'APLICAR_DESCUENTO',
      entidadTipo: 'nota_despacho', entidadId: despachoId,
      meta: { descuento_total_usd: descTotalRounded, items_con_descuento: descuentosValidos.length }, ip,
    });

    return json({ ok: true, descuento_total_usd: descTotalRounded, descuentos: descuentosValidos.length }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al guardar descuentos', 500, request);
  }
}

export async function handleObtenerDescuentos(request, env, url) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { headers } = v;

  // Extraer despachoId de /api/despachos/:id/descuentos
  const parts = url.pathname.split('/');
  const despachoId = parts[3];
  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/despacho_descuentos?despacho_id=eq.${despachoId}&select=id,cotizacion_item_id,tipo,valor,monto_usd,aplicado_por,creado_en`,
      { headers }
    );
    const descuentos = await res.json();
    return json(descuentos, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al obtener descuentos', 500, request);
  }
}

export async function handleDevolucionParcialDespacho(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  if (!['administracion', 'logistica', 'desarrollador', 'jefe'].includes(operador.rol)) {
    return jsonError('No tienes permiso para realizar una devolución parcial', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const {
    despachoId,
    items,
    motivo,
    generarReemplazo,
    exchangeItems,
    pagosDiferencia,
    destinoSaldo = 'saldo_a_favor',
    pagosReembolso,
    reembolsoMetodo,
    reembolsoReferencia,
    reembolsoMonto,
    anularAbonoId,
    acreditarDonacion,
    motivoAcreditarDonacion
  } = body || {};
  const idempotencyKey = resolverIdempotencyKey(request, body);

  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido o ausente', 400, request);
  // OP-2026-042: abono manual que el operador confirma que era esta misma devolución
  if (anularAbonoId != null && anularAbonoId !== '' && !isValidUuid(anularAbonoId)) {
    return jsonError('anularAbonoId inválido', 400, request);
  }
  if (anularAbonoId && destinoSaldo === 'reembolso') {
    return jsonError('Solo se puede anular un abono cuando el balance va a saldo a favor', 400, request);
  }
  if (!isValidUuid(idempotencyKey)) return jsonError('Idempotency-Key inválida', 400, request);
  if (!Array.isArray(items) || items.length === 0) return jsonError('items debe ser un array no vacío', 400, request);
  if (!motivo || motivo.trim() === '') return jsonError('El motivo es requerido', 400, request);

    const processedExchangeItems = [];
    let totalIntercambioUsd = 0;

    if (Array.isArray(exchangeItems) && exchangeItems.length > 0) {
      for (const it of exchangeItems) {
        const { producto_id, cantidad, precio_unit_usd } = it;
        if (!producto_id || !isValidUuid(producto_id)) {
          return jsonError(`producto_id inválido en el intercambio`, 400, request);
        }
        const qty = Number(cantidad);
        if (isNaN(qty) || qty <= 0) {
          return jsonError(`Cantidad inválida para producto de intercambio`, 400, request);
        }
        const price = Number(precio_unit_usd);
        if (isNaN(price) || price < 0) {
          return jsonError(`Precio inválido para producto de intercambio`, 400, request);
        }

        const pRes = await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${producto_id}&cuenta_id=eq.${operador.cuenta_id}&select=nombre,codigo,unidad,stock_actual,activo`, { headers });
        const [prod] = await pRes.json();
        if (!prod) {
          return jsonError(`Producto de intercambio no encontrado`, 404, request);
        }
        if (!prod.activo) {
          return jsonError(`Producto de intercambio "${prod.nombre}" está inactivo`, 400, request);
        }

        const stockActual = Number(prod.stock_actual || 0);
        const nuevoStock = stockActual - qty;

        const lineTotal = Math.round((price * qty) * 10000) / 10000;
        totalIntercambioUsd += lineTotal;

        processedExchangeItems.push({
          producto_id,
          nombre_snap: prod.nombre,
          codigo_snap: prod.codigo,
          unidad_snap: prod.unidad || 'und',
          cantidad: qty,
          precio_unit_usd: price,
          total_usd: lineTotal,
          stock_actual: stockActual,
          nuevo_stock: nuevoStock
        });
      }
    }
    totalIntercambioUsd = Math.round(totalIntercambioUsd * 10000) / 10000;

  try {
    // 1. Obtener despacho dentro del tenant del operador
    const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}&select=*`, { headers });
    const [desp] = await dRes.json();
    if (!desp) return jsonError('Despacho no encontrado', 404, request);
    const clienteCxCId = desp.cliente_factura_id || desp.cliente_id;

    if (desp.estado !== 'entregada') {
      return jsonError('El despacho debe estar en estado entregada para registrar una devolución parcial', 400, request);
    }

    // 2. Obtener ítems originales e intercambios previos (+ descuentos por línea)
    const [diRes, intPrevRes, cotItemsRes, discountsRes] = await Promise.all([
      fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho_items?despacho_id=eq.${despachoId}&select=*`, { headers }),
      fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devolucion_intercambios?despacho_id=eq.${despachoId}&select=*`, { headers }),
      fetch(`${env.SUPABASE_URL}/rest/v1/cotizacion_items?cotizacion_id=eq.${desp.cotizacion_id}&select=id,producto_id,orden,cantidad`, { headers }),
      fetch(`${env.SUPABASE_URL}/rest/v1/despacho_descuentos?despacho_id=eq.${despachoId}&select=cotizacion_item_id,monto_usd`, { headers })
    ]);
    const originalItems = (await diRes.json()) || [];
    const exchangeItemsPrev = (await intPrevRes.json()) || [];
    const cotizacionItems = cotItemsRes.ok ? ((await cotItemsRes.json()) || []) : [];
    const descuentosRows = discountsRes.ok ? ((await discountsRes.json()) || []) : [];
    const descuentoPorCotizacionItem = Object.fromEntries(
      descuentosRows.map(row => [row.cotizacion_item_id, Number(row.monto_usd || 0)])
    );

    const origItemMap = Object.fromEntries(originalItems.map(i => [i.id, i]));
    const exchangeItemMap = Object.fromEntries(exchangeItemsPrev.map(i => [i.id, i]));
    const exchangeByProduct = {};
    for (const ex of exchangeItemsPrev) {
      if (!ex.producto_id) continue;
      const prev = exchangeByProduct[ex.producto_id] || { cantidad: 0, valor: 0, sample: ex };
      const qtyEx = Number(ex.cantidad || 0);
      prev.cantidad += qtyEx;
      prev.valor += qtyEx * Number(ex.precio_unit_usd || 0);
      exchangeByProduct[ex.producto_id] = prev;
    }

    // 3. Obtener devoluciones previas
    const prevDevRes = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devoluciones?despacho_id=eq.${despachoId}&select=despacho_item_id,producto_id,cantidad_devuelta`, { headers });
    const prevDevoluciones = (await prevDevRes.json()) || [];

    const returnedQtyMap = {};
    const returnedExchangeQtyMap = {};
    if (Array.isArray(prevDevoluciones)) {
      prevDevoluciones.forEach(d => {
        if (d.despacho_item_id) {
          returnedQtyMap[d.despacho_item_id] = (returnedQtyMap[d.despacho_item_id] || 0) + Number(d.cantidad_devuelta);
        } else if (d.producto_id) {
          returnedExchangeQtyMap[d.producto_id] = (returnedExchangeQtyMap[d.producto_id] || 0) + Number(d.cantidad_devuelta);
        }
      });
    }

    // 4. Validar ítems y cantidades (originales o de intercambio)
    const processedItems = [];
    const requestedOrigQtyMap = {};
    const requestedExchangeQtyMap = {};
    let totalDevueltoUsd = 0;

    for (const it of items) {
      const { despacho_item_id, producto_id, cantidad_devuelta, es_intercambio, intercambio_id } = it;
      const qty = Number(cantidad_devuelta);

      const isExchange = Boolean(es_intercambio) || es_intercambio === 'true' || !despacho_item_id || despacho_item_id === 'null' || despacho_item_id === 'undefined';

      if (isExchange) {
        const intKey = (intercambio_id && intercambio_id !== 'null' && intercambio_id !== 'undefined') ? intercambio_id : (exchangeItemsPrev.find(x => x.producto_id === producto_id)?.id);
        const intItem = (intKey ? exchangeItemMap[intKey] : null) || exchangeItemsPrev.find(x => x.producto_id === producto_id);
        if (!intItem) {
          return jsonError(`Producto de intercambio previo no encontrado`, 400, request);
        }

        if (isNaN(qty) || qty <= 0) {
          return jsonError(`Cantidad a devolver inválida para el producto: ${intItem.nombre_snap}`, 400, request);
        }

        const exchangeAgg = exchangeByProduct[intItem.producto_id];
        const totalIntercambioEntregado = exchangeAgg ? exchangeAgg.cantidad : Number(intItem.cantidad);
        const alreadyReturned = returnedExchangeQtyMap[intItem.producto_id] || 0;
        const maxReturnable = totalIntercambioEntregado - alreadyReturned;
        requestedExchangeQtyMap[intItem.producto_id] = (requestedExchangeQtyMap[intItem.producto_id] || 0) + qty;

        if (requestedExchangeQtyMap[intItem.producto_id] > maxReturnable + 0.0001) {
          return jsonError(`La cantidad a devolver (${requestedExchangeQtyMap[intItem.producto_id]}) supera el saldo disponible (${maxReturnable}) para el producto de intercambio: ${intItem.nombre_snap}`, 400, request);
        }

        const unitPrice = (exchangeAgg && exchangeAgg.cantidad > 0)
          ? Math.round((exchangeAgg.valor / exchangeAgg.cantidad) * 10000) / 10000
          : Number(intItem.precio_unit_usd);
        const lineTotalRefund = Math.round((unitPrice * qty) * 10000) / 10000;

        totalDevueltoUsd += lineTotalRefund;

        processedItems.push({
          despacho_item_id: null,
          producto_id: intItem.producto_id,
          nombre_snap: intItem.nombre_snap,
          codigo_snap: intItem.codigo_snap,
          unidad_snap: intItem.unidad_snap,
          cantidad_devuelta: qty,
          precio_unit_usd: unitPrice,
          total_devuelto_usd: lineTotalRefund,
          origen: 'intercambio'
        });
      } else {
        if (!despacho_item_id || !origItemMap[despacho_item_id]) {
          return jsonError(`Ítem con ID ${despacho_item_id} no pertenece a este despacho`, 400, request);
        }

        const origItem = origItemMap[despacho_item_id];
        if (origItem.es_prestamo === true) {
          return jsonError(
            `El producto "${origItem.nombre_snap}" corresponde a un préstamo y no puede devolverse por Devolución Parcial. Registra la devolución desde la Ficha del Cliente.`,
            400,
            request
          );
        }
        if (isNaN(qty) || qty <= 0) {
          return jsonError(`Cantidad a devolver inválida para el producto: ${origItem.nombre_snap}`, 400, request);
        }

        const alreadyReturned = returnedQtyMap[despacho_item_id] || 0;
        const maxReturnable = Number(origItem.cantidad) - alreadyReturned;
        requestedOrigQtyMap[despacho_item_id] = (requestedOrigQtyMap[despacho_item_id] || 0) + qty;

        if (requestedOrigQtyMap[despacho_item_id] > maxReturnable + 0.0001) {
          return jsonError(`La cantidad a devolver (${requestedOrigQtyMap[despacho_item_id]}) supera el saldo disponible (${maxReturnable}) para el producto: ${origItem.nombre_snap}`, 400, request);
        }

        // El descuento aplicado al despacho vive en despacho_descuentos y no
        // en descuento_pct del snapshot. El reembolso debe usar el precio neto
        // real; de lo contrario una devolución posterior vuelve a inflar CxC.
        const cotItem = cotizacionItems.find(item =>
          Number(item.orden) === Number(origItem.orden)
          && item.producto_id === origItem.producto_id
        ) || cotizacionItems.find(item => item.producto_id === origItem.producto_id);
        const descuentoLinea = cotItem ? Number(descuentoPorCotizacionItem[cotItem.id] || 0) : 0;
        const cantidadOriginal = Number(origItem.cantidad_original || origItem.cantidad || 0);
        const descuentoUnitario = cantidadOriginal > 0 ? descuentoLinea / cantidadOriginal : 0;
        const precioBaseNeto = Number(origItem.precio_unit_usd) * (1 - Number(origItem.descuento_pct || 0) / 100);
        const unitPriceAfterDiscount = Math.max(0, precioBaseNeto - descuentoUnitario);
        const lineTotalRefund = Math.round((unitPriceAfterDiscount * qty) * 10000) / 10000;

        totalDevueltoUsd += lineTotalRefund;

        processedItems.push({
          despacho_item_id,
          producto_id: origItem.producto_id,
          nombre_snap: origItem.nombre_snap,
          codigo_snap: origItem.codigo_snap,
          unidad_snap: origItem.unidad_snap,
          cantidad_devuelta: qty,
          precio_unit_usd: unitPriceAfterDiscount,
          total_devuelto_usd: lineTotalRefund,
          origen: origItem.origen || 'inventario'
        });
      }
    }

    totalDevueltoUsd = Math.round(totalDevueltoUsd * 10000) / 10000;

    // OP-2026-054 (N2): la parte DONADA de lo devuelto vuelve al inventario pero no da crédito ni
    // reembolso. Solo administración/jefe/desarrollador pueden autorizar dar crédito, con motivo.
    const autorizaDonacion = acreditarDonacion === true;
    const donacion = valorDevolucionAcreditable(totalDevueltoUsd, desp.forma_pago_cliente || desp.forma_pago, { autorizado: autorizaDonacion });
    if (autorizaDonacion && donacion.fraccion > 0) {
      if (!['administracion', 'jefe', 'desarrollador'].includes(operador.rol)) {
        return jsonError('Solo administración, jefe o desarrollador pueden autorizar crédito por mercancía donada', 403, request);
      }
      if (String(motivoAcreditarDonacion || '').trim().length < 10) {
        return jsonError('Escribe por qué se da crédito por mercancía donada (mínimo 10 caracteres).', 400, request);
      }
    }
    const totalAcreditableUsd = donacion.acreditable;

    // P0-C: la RPC neutral compone inventario, Kardex, documentos de
    // devolución, CxC, comisión y, si corresponde, la cotización de reemplazo.
    // La misma clave reserva el replay; no se deja una ruta REST alternativa.
    const reemplazoPayload = generarReemplazo ? {
      cliente_id: desp.cliente_id,
      vendedor_id: desp.vendedor_id,
      transportista_id: desp.transportista_id || null,
      total_usd: totalDevueltoUsd,
      notas_cliente: `Reemplazo por devolución en Despacho #${desp.numero}`,
      notas_internas: `Generada automáticamente por devolución parcial de Despacho #${desp.numero}. Motivo: ${motivo}`,
      items: processedItems.map((item, idx) => ({
        producto_id: item.producto_id,
        nombre_snap: item.nombre_snap,
        codigo_snap: item.codigo_snap,
        unidad_snap: item.unidad_snap || 'und',
        cantidad: item.cantidad_devuelta,
        precio_unit_usd: item.precio_unit_usd,
        descuento_pct: 0,
        total_linea_usd: item.total_devuelto_usd,
        orden: idx,
        origen: item.origen || 'inventario',
      })),
    } : null;

    // Cobro de la diferencia en intercambio (Opción A): el cliente puede pagar
    // parte o toda la diferencia con uno o varios métodos. Sin pagos, el
    // comportamiento es el histórico: el cargo completo queda como deuda.
    const balanceNetoParaCobro = Math.round((totalIntercambioUsd - totalAcreditableUsd) * 10000) / 10000;
    let pagosDiferencia = null;
    let pagadoDiferenciaUsd = 0;
    if (Array.isArray(body.pagosDiferencia) && body.pagosDiferencia.length > 0) {
      if (balanceNetoParaCobro <= 0) {
        return jsonError('pagosDiferencia solo aplica cuando el intercambio supera lo devuelto', 400, request);
      }
      if (!(desp.cliente_factura_id || desp.cliente_id)) {
        return jsonError('El despacho no tiene cliente de facturación para registrar el cobro de la diferencia', 400, request);
      }
      const METODOS_COBRO_DIFERENCIA = ['Efectivo $', 'Efectivo Bs', 'Zelle', 'Transf. / Pago Móvil', 'Punto de Venta', 'USDT', 'Cruce'];
      const pagosLimpios = [];
      let sumaPagos = 0;
      for (const p of body.pagosDiferencia) {
        if (!p || typeof p !== 'object') return jsonError('Pago de diferencia inválido', 400, request);
        const metodo = String(p.metodo || '').trim();
        if (!METODOS_COBRO_DIFERENCIA.includes(metodo)) {
          return jsonError(`Método de pago no permitido para la diferencia: ${metodo || '(vacío)'}`, 400, request);
        }
        const monto = Math.round(Number(p.monto) * 10000) / 10000;
        if (!Number.isFinite(monto) || monto <= 0) {
          return jsonError(`Monto inválido para el pago ${metodo}`, 400, request);
        }
        let referencia = p.referencia === undefined || p.referencia === null ? '' : String(p.referencia).trim();
        if (metodo === 'Transf. / Pago Móvil' && !referencia) {
          return jsonError('La referencia es obligatoria para Transf. / Pago Móvil', 400, request);
        }
        if (referencia.length > 160) return jsonError('Referencia demasiado larga', 400, request);
        sumaPagos += monto;
        pagosLimpios.push({ metodo, monto, referencia: referencia || null });
      }
      if (pagosLimpios.length > 12) return jsonError('Máximo 12 pagos por diferencia', 400, request);
      sumaPagos = Math.round(sumaPagos * 10000) / 10000;
      if (sumaPagos > balanceNetoParaCobro + 0.01) {
        return jsonError(`La suma de los pagos ($${sumaPagos.toFixed(2)}) supera la diferencia a cobrar ($${balanceNetoParaCobro.toFixed(2)})`, 400, request);
      }
      pagosDiferencia = pagosLimpios;
      pagadoDiferenciaUsd = sumaPagos;
    }

    // Validación temprana de pagos de reembolso (cuando el balance neto favorece al cliente)
    const balanceNetoDevolucion = Math.round((totalIntercambioUsd - totalAcreditableUsd) * 10000) / 10000;
    const METODOS_REEMBOLSO = ['Efectivo $', 'Efectivo Bs', 'Zelle', 'Transf. / Pago Móvil', 'Punto de Venta', 'USDT'];
    const REFERENCIA_REQUERIDA_REEMBOLSO = ['Transf. / Pago Móvil', 'Zelle', 'USDT'];
    const pagosReembolsoLimpios = [];
    let totalReembolsoUsd = 0;

    if (balanceNetoDevolucion < 0 && destinoSaldo === 'reembolso') {
      const montoAFavorMaximo = Math.abs(balanceNetoDevolucion);

      if (Array.isArray(pagosReembolso) && pagosReembolso.length > 0) {
        if (pagosReembolso.length > 12) return jsonError('Máximo 12 pagos de reembolso permitidos', 400, request);
        const metodosUsados = new Set();
        for (const p of pagosReembolso) {
          if (!p || typeof p !== 'object') return jsonError('Pago de reembolso inválido', 400, request);
          const metodo = String(p.metodo || '').trim();
          if (!METODOS_REEMBOLSO.includes(metodo)) {
            return jsonError(`Método de reembolso no permitido: ${metodo || '(vacío)'}`, 400, request);
          }
          if (metodosUsados.has(metodo)) {
            return jsonError(`El método de reembolso "${metodo}" no puede repetirse`, 400, request);
          }
          metodosUsados.add(metodo);
          const monto = Math.round(Number(p.monto) * 10000) / 10000;
          if (!Number.isFinite(monto) || monto <= 0) {
            return jsonError(`Monto inválido para el reembolso por ${metodo}`, 400, request);
          }
          let referencia = p.referencia === undefined || p.referencia === null ? '' : String(p.referencia).trim();
          if (REFERENCIA_REQUERIDA_REEMBOLSO.includes(metodo) && !referencia) {
            return jsonError(`La referencia es obligatoria para el reembolso por ${metodo}`, 400, request);
          }
          if (referencia.length > 160) return jsonError('Referencia de reembolso demasiado larga', 400, request);
          pagosReembolsoLimpios.push({ metodo, monto, referencia: referencia || null });
          totalReembolsoUsd += monto;
        }
      } else if (reembolsoMetodo) {
        const metodo = String(reembolsoMetodo).trim();
        if (!METODOS_REEMBOLSO.includes(metodo)) {
          return jsonError(`Método de reembolso no permitido: ${metodo}`, 400, request);
        }
        const monto = Math.round(Number(reembolsoMonto || montoAFavorMaximo) * 10000) / 10000;
        if (!Number.isFinite(monto) || monto <= 0) {
          return jsonError('Monto de reembolso inválido', 400, request);
        }
        let referencia = reembolsoReferencia ? String(reembolsoReferencia).trim() : '';
        if (REFERENCIA_REQUERIDA_REEMBOLSO.includes(metodo) && !referencia) {
          return jsonError(`La referencia es obligatoria para el reembolso por ${metodo}`, 400, request);
        }
        pagosReembolsoLimpios.push({ metodo, monto, referencia: referencia || null });
        totalReembolsoUsd += monto;
      } else {
        return jsonError('Debe especificar al menos un método de pago para el reembolso', 400, request);
      }

      totalReembolsoUsd = Math.round(totalReembolsoUsd * 10000) / 10000;
      if (totalReembolsoUsd > montoAFavorMaximo + 0.01) {
        return jsonError(`La suma de los reembolsos ($${totalReembolsoUsd.toFixed(2)}) supera el saldo a favor disponible ($${montoAFavorMaximo.toFixed(2)})`, 400, request);
      }
    }

    // Fase 3: destino del balance + reembolso atómico vía RPC (262).
    const destinoSaldoAtomico = balanceNetoDevolucion < 0 ? destinoSaldo : 'saldo_a_favor';
    const pagosReembolsoAtomicos = (balanceNetoDevolucion < 0 && destinoSaldo === 'reembolso' && pagosReembolsoLimpios.length > 0)
      ? pagosReembolsoLimpios
      : null;

    // OP-2026-054: con mercancía donada, la devolución pasa por la función que además ajusta el total y la
    // "Donación" del despacho y anota la regla en la auditoría (misma transacción).
    const conDonacion = donacion.fraccion > 0;
    const atomicRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${conDonacion ? 'devolucion_con_donacion_staging' : 'registrar_devolucion_parcial_cobro_idempotente'}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...(conDonacion ? {
          p_usuario_rol: operador.rol,
          p_total_devuelto_real: totalDevueltoUsd,
          p_valor_donado: donacion.donado,
          p_fraccion_donada: donacion.fraccion,
          p_acreditar_donacion: autorizaDonacion,
          p_motivo_donacion: autorizaDonacion ? String(motivoAcreditarDonacion).trim() : null,
        } : { p_cotizacion_reemplazo_id: null }),
        p_cuenta_id: operador.cuenta_id,
        p_despacho_id: despachoId,
        p_idempotency_key: idempotencyKey,
        p_devoluciones: processedItems,
        p_intercambios: processedExchangeItems,
        p_motivo: motivo.trim(),
        p_usuario_id: operador.actor_id || operador.id,
        p_usuario_nombre: operador.nombre,
        p_usuario_color: operador.color || null,
        p_total_devuelto_usd: totalAcreditableUsd,
        p_total_intercambio_usd: totalIntercambioUsd,
        p_reemplazo: reemplazoPayload,
        p_pagos_diferencia: pagosDiferencia,
        // Fase 3: destino del balance + reembolso atómico (migración 262):
        // filas devolucion_credito y metadatos dentro de la transacción RPC.
        p_destino_saldo: destinoSaldoAtomico,
        p_pagos_reembolso: pagosReembolsoAtomicos,
        // OP-2026-042: la RPC anula este abono en la misma transacción (o falla todo)
        p_anular_abono_id: anularAbonoId || null,
      }),
    });
    const atomicText = await atomicRes.text();
    let atomicResult = null;
    try { atomicResult = atomicText ? JSON.parse(atomicText) : null; } catch { atomicResult = null; }
    if (!atomicRes.ok) {
      return jsonError(`No se pudo registrar la devolución atómica: ${atomicResult?.message || atomicText || `HTTP ${atomicRes.status}`}`, 400, request);
    }
    if (!atomicResult?.ok) return jsonError('La RPC no confirmó la devolución atómica', 500, request);
    if (atomicResult.transaccion_atomica !== true) return jsonError('La RPC no confirmó una transacción atómica', 500, request);
    if (atomicResult.idempotent === true) {
      return json({
        ...atomicResult,
        ok: true,
        cotizacionReemplazoId: atomicResult.cotizacion_reemplazo_id || null,
        totalDevueltoUsd,
        totalIntercambioUsd,
        balanceNetoUsd: balanceNetoDevolucion,
        idempotency_key: idempotencyKey,
        idempotent: true,
      }, 200, request);
    }

    // Reembolso atómico: las filas devolucion_credito y los metadatos de
    // reembolso los inserta la RPC dentro de su transacción (migración 262).
    // El Worker ya no hace INSERT REST post-transacción.

    try {
      await registrarAuditoria(env, headers, {
        usuarioId: user.operator_id,
        usuarioNombre: operador.nombre,
        usuarioRol: operador.rol,
        categoria: 'DESPACHO',
        accion: 'DEVOLUCION_PARCIAL',
        descripcion: `Devolución parcial atómica en despacho #${desp.numero}. Motivo: ${motivo}${destinoSaldo === 'reembolso' && totalReembolsoUsd > 0 ? `. Reembolso: $${totalReembolsoUsd.toFixed(2)} (${pagosReembolsoLimpios.map(p => p.metodo).join(', ')})` : ''}`,
        entidadTipo: 'nota_despacho',
        entidadId: despachoId,
        meta: {
          idempotency_key: idempotencyKey,
          cotizacion_reemplazo_id: atomicResult.cotizacion_reemplazo_id || null,
          total_devuelto_usd: totalDevueltoUsd,
          total_intercambio_usd: totalIntercambioUsd,
          balance_neto_usd: balanceNetoDevolucion,
          pagos_diferencia: Array.isArray(pagosDiferencia) ? pagosDiferencia.length : 0,
          pagado_diferencia_usd: pagadoDiferenciaUsd,
          destino_saldo: balanceNetoDevolucion < 0 ? destinoSaldo : 'saldo_a_favor',
          pagos_reembolso: pagosReembolsoLimpios,
          total_reembolso_usd: totalReembolsoUsd,
          // OP-2026-042: copia completa del abono anulado, para que no se pierda el rastro
          abono_anulado: atomicResult.abono_anulado || null,
        },
        ip,
      });
      if (atomicResult.abono_anulado) {
        const an = atomicResult.abono_anulado;
        await registrarAuditoria(env, headers, {
          usuarioId: user.operator_id,
          usuarioNombre: operador.nombre,
          usuarioRol: operador.rol,
          categoria: 'FINANZAS',
          accion: 'ANULAR_ABONO_POR_DEVOLUCION',
          descripcion: `Abono de $${Number(an.monto_usd).toFixed(2)} (${an.referencia || an.descripcion || 'sin referencia'}) anulado al registrar la devolución del despacho #${desp.numero}: el operador confirmó que era la misma devolución`,
          entidadTipo: 'cliente',
          entidadId: an.cliente_id,
          meta: { despacho_id: despachoId, abono: an, idempotency_key: idempotencyKey },
          ip,
        });
      }
    } catch (auditErr) {
      console.warn('[DEVOLUCION] Auditoría atómica no registrada:', auditErr?.message);
    }

    if (atomicResult.transaccion_atomica === true) {
      return json({
        ...atomicResult,
        ok: true,
        cotizacionReemplazoId: atomicResult.cotizacion_reemplazo_id || null,
        totalDevueltoUsd,
        totalIntercambioUsd,
        balanceNetoUsd: balanceNetoDevolucion,
        // OP-2026-054: parte donada de lo devuelto que no dio crédito
        totalAcreditableUsd,
        valorDonadoSinCreditoUsd: donacion.donado,
        fraccionDonada: donacion.fraccion,
        destinoSaldo: balanceNetoDevolucion < 0 ? destinoSaldo : 'saldo_a_favor',
        pagosReembolso: pagosReembolsoLimpios,
        reembolsoTotalUsd: totalReembolsoUsd,
        idempotency_key: idempotencyKey,
        idempotent: false,
      }, 200, request);
    }

    // 5. Devolver stock e insertar movimientos Kardex
    const loteId = crypto.randomUUID();
    const movimientos = [];
    for (const item of processedItems) {
      if (item.producto_id && (item.origen === 'inventario' || item.origen === 'intercambio')) {
        const pRes = await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${item.producto_id}&select=stock_actual,nombre`, { headers });
        const [prod] = await pRes.json();
        if (prod) {
          const stockAnterior = Number(prod.stock_actual);
          const nuevoStock = stockAnterior + item.cantidad_devuelta;

          await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${item.producto_id}`, {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({ stock_actual: nuevoStock }),
          });

          movimientos.push({
            lote_id: loteId,
            tipo: 'ingreso',
            motivo: `Devolución parcial de despacho #${desp.numero}`,
            motivo_tipo: 'devolucion',
            producto_id: item.producto_id,
            producto_nombre: item.nombre_snap || prod.nombre,
            cantidad: item.cantidad_devuelta,
            stock_anterior: stockAnterior,
            stock_nuevo: nuevoStock,
            usuario_id: user.operator_id,
            usuario_nombre: operador.nombre,
            usuario_color: operador.color || null,
          });
        }
      }
    }

    // Devolver stock de intercambio e insertar movimientos Kardex
    for (const item of processedExchangeItems) {
      await fetch(`${env.SUPABASE_URL}/rest/v1/productos?id=eq.${item.producto_id}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ stock_actual: item.nuevo_stock }),
      });

      movimientos.push({
        lote_id: loteId,
        tipo: 'egreso',
        motivo: `Entrega por intercambio en devolución parcial — Despacho #${desp.numero}`,
        motivo_tipo: 'devolucion',
        producto_id: item.producto_id,
        producto_nombre: item.nombre_snap,
        cantidad: item.cantidad,
        stock_anterior: item.stock_actual,
        stock_nuevo: item.nuevo_stock,
        usuario_id: user.operator_id,
        usuario_nombre: operador.nombre,
        usuario_color: operador.color || null,
      });
    }

    if (movimientos.length > 0) {
      const kardexRes = await fetch(`${env.SUPABASE_URL}/rest/v1/inventario_movimientos`, {
        method: 'POST',
        headers,
        body: JSON.stringify(movimientos),
      });
      if (!kardexRes.ok) {
        const kardexErr = await kardexRes.text();
        console.error('[DEVOLUCION] Error al insertar Kardex:', kardexErr);
        return jsonError(`Error crítico al registrar Kardex de devolución: ${kardexErr}`, 500, request);
      }
    }

    // 6. Generar cotización de reemplazo si se solicita
    let cotizacionReemplazoId = null;
    if (generarReemplazo) {
      const cotBody = {
        version: 1,
        cliente_id: desp.cliente_id,
        vendedor_id: desp.vendedor_id,
        transportista_id: desp.transportista_id || null,
        estado: 'borrador',
        subtotal_usd: totalDevueltoUsd,
        descuento_global_pct: 0,
        descuento_usd: 0,
        costo_envio_usd: 0,
        total_usd: totalDevueltoUsd,
        notas_cliente: `Reemplazo por devolución en Despacho #${desp.numero}`,
        notas_internas: `Generada automáticamente por devolución parcial de Despacho #${desp.numero}. Motivo: ${motivo}`
      };

      const newCotRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?select=id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(cotBody),
      });

      if (newCotRes.ok) {
        const [newCot] = await newCotRes.json();
        cotizacionReemplazoId = newCot.id;

        const cotItems = processedItems.map((item, idx) => ({
          cotizacion_id: cotizacionReemplazoId,
          producto_id: item.producto_id,
          nombre_snap: item.nombre_snap,
          codigo_snap: item.codigo_snap,
          unidad_snap: item.unidad_snap,
          origen: item.origen || 'inventario',
          cantidad: item.cantidad_devuelta,
          precio_unit_usd: item.precio_unit_usd,
          descuento_pct: 0,
          total_linea_usd: item.total_devuelto_usd,
          orden: idx
        }));

        const insItemsRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cotizacion_items`, {
          method: 'POST',
          headers,
          body: JSON.stringify(cotItems)
        });

        if (!insItemsRes.ok) {
          console.error('[DEVOLUCION] Error al insertar ítems de cotización de reemplazo:', await insItemsRes.text());
        }
      } else {
        console.error('[DEVOLUCION] Error al crear cotización de reemplazo:', await newCotRes.text());
      }
    }

    // 7. Guardar registros en despacho_devoluciones
    const devolucionesRows = processedItems.map(item => ({
      despacho_id: despachoId,
      despacho_item_id: item.despacho_item_id,
      producto_id: item.producto_id,
      nombre_snap: item.nombre_snap,
      codigo_snap: item.codigo_snap,
      unidad_snap: item.unidad_snap,
      cantidad_devuelta: item.cantidad_devuelta,
      precio_unit_usd: item.precio_unit_usd,
      total_devuelto_usd: item.total_devuelto_usd,
      motivo: motivo,
      registrado_por: user.operator_id,
      registrado_por_nombre: operador.nombre,
      cotizacion_reemplazo_id: cotizacionReemplazoId,
      destino_saldo: netBalanceUsd < 0 ? destinoSaldo : 'saldo_a_favor',
      reembolso_metodo: (netBalanceUsd < 0 && destinoSaldo === 'reembolso') ? (pagosReembolsoLimpios.map(p => `${p.metodo}: $${p.monto.toFixed(2)}`).join(' | ') || 'Efectivo $') : null,
      reembolso_referencia: (netBalanceUsd < 0 && destinoSaldo === 'reembolso') ? (pagosReembolsoLimpios.map(p => p.referencia).filter(Boolean).join(' | ') || null) : null,
      reembolso_monto: (netBalanceUsd < 0 && destinoSaldo === 'reembolso') ? totalReembolsoUsd : 0
    }));

    const devInsRes = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devoluciones`, {
      method: 'POST',
      headers,
      body: JSON.stringify(devolucionesRows)
    });

    if (!devInsRes.ok) {
      const devInsErr = await devInsRes.text();
      return jsonError(`Error al registrar devoluciones en BD: ${devInsErr}`, 500, request);
    }

    // 8. Actualizar flag y total_usd neto en notas_despacho
    const totalOriginalCabecera = Number(desp.total_usd || 0);
    const nuevoTotalUsd = Math.round((totalOriginalCabecera - totalDevueltoUsd + totalIntercambioUsd) * 10000) / 10000;
    await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ tiene_devoluciones: true, total_usd: nuevoTotalUsd })
    });

    // 8.5 Guardar registros en despacho_devolucion_intercambios si existen
    if (processedExchangeItems.length > 0) {
      const intercambioRows = processedExchangeItems.map(item => ({
        despacho_id: despachoId,
        producto_id: item.producto_id,
        nombre_snap: item.nombre_snap,
        codigo_snap: item.codigo_snap,
        unidad_snap: item.unidad_snap,
        cantidad: item.cantidad,
        precio_unit_usd: item.precio_unit_usd,
        total_usd: item.total_usd,
        registrado_por: user.operator_id
      }));

      const intRes = await fetch(`${env.SUPABASE_URL}/rest/v1/despacho_devolucion_intercambios`, {
        method: 'POST',
        headers,
        body: JSON.stringify(intercambioRows)
      });

      if (!intRes.ok) {
        const intErr = await intRes.text();
        console.error('[DEVOLUCION] Error al registrar intercambios en BD:', intErr);
      }
    }

    // 9. Ajuste Financiero en CxC según Balance Neto
    let abonoRegistrado = false;
    let abonoMonto = 0;
    let creditoRegistrado = false;
    let creditoMonto = 0;
    let cargoRegistrado = false;
    let cargoMonto = 0;

    const netBalanceUsd = Math.round((totalIntercambioUsd - totalDevueltoUsd) * 10000) / 10000;

    if (netBalanceUsd > 0) {
      // El cliente debe pagar la diferencia
      cargoMonto = netBalanceUsd;
      const cRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteCxCId}&select=saldo_pendiente`, { headers });
      const [cliente] = await cRes.json();
      const saldoActual = Number(cliente?.saldo_pendiente || 0);
      const nuevoSaldo = Math.round((saldoActual + cargoMonto) * 10000) / 10000;

      const cargoRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          cliente_id: clienteCxCId,
          despacho_id: despachoId,
          tipo: 'cargo',
          monto_usd: cargoMonto,
          saldo_usd: nuevoSaldo,
          descripcion: `Cargo por diferencia en intercambio — Despacho #${desp.numero}`,
          registrado_por: user.operator_id
        })
      });

      if (cargoRes.ok) {
        cargoRegistrado = true;
        await recalcularSaldoPendienteCliente(clienteCxCId, env, headers);
      } else {
        console.error('[DEVOLUCION] Error al registrar cargo CxC:', await cargoRes.text());
      }
    } else if (netBalanceUsd < 0) {
      // El cliente tiene saldo a favor
      const refundAmount = Math.abs(netBalanceUsd);

      // Calcular deuda pendiente específica de este despacho
      const cxcDespRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?despacho_id=eq.${despachoId}&select=tipo,monto_usd`, { headers });
      const cxcDesp = await cxcDespRes.json();
      let despachoPendiente = 0;
      if (Array.isArray(cxcDesp)) {
        cxcDesp.forEach(tx => {
          if (tx.tipo === 'cargo') despachoPendiente += Number(tx.monto_usd);
          else if (tx.tipo === 'abono') despachoPendiente -= Number(tx.monto_usd);
        });
      }
      despachoPendiente = Math.max(0, despachoPendiente);

      abonoMonto = Math.min(refundAmount, despachoPendiente);
      abonoMonto = Math.round(abonoMonto * 10000) / 10000;

      const cRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteCxCId}&select=saldo_pendiente,saldo_a_favor`, { headers });
      const [cliente] = await cRes.json();
      const saldoPendienteActual = Number(cliente?.saldo_pendiente || 0);
      const saldoFavorActual = Number(cliente?.saldo_a_favor || 0);

      if (abonoMonto > 0) {
        const nuevoSaldoPendiente = Math.max(0, Math.round((saldoPendienteActual - abonoMonto) * 10000) / 10000);
        const abonoRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'return=minimal' },
          body: JSON.stringify({
            cliente_id: clienteCxCId,
            despacho_id: despachoId,
            tipo: 'abono',
            monto_usd: abonoMonto,
            forma_pago_abono: 'Devolución',
            referencia: `Despacho #${desp.numero}`,
            saldo_usd: nuevoSaldoPendiente,
            descripcion: `Abono por devolución/intercambio — Despacho #${desp.numero}`,
            registrado_por: user.operator_id
          })
        });
        if (abonoRes.ok) {
          abonoRegistrado = true;
        } else {
          console.error('[DEVOLUCION] Error al registrar abono CxC:', await abonoRes.text());
        }
      }

      const creditRemainder = refundAmount - abonoMonto;
      creditoMonto = Math.round(creditRemainder * 10000) / 10000;

      if (creditoMonto > 0) {
        if (destinoSaldo === 'reembolso' && pagosReembolsoLimpios.length > 0) {
          // Destino: Reembolso / Pago multi-método al cliente
          // 1. Registramos 'credito' por el excedente neto devuelto
          // 2. Registramos 'devolucion_credito' por cada método entregado al cliente
          // De esta forma queda auditado cada egreso en CxC y en el reporte de ventas.
          // Si el reembolso es parcial, el restante queda intacto como saldo a favor.
          const nuevoSaldoFavor = Math.round((saldoFavorActual + creditoMonto) * 10000) / 10000;
          await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
            method: 'POST',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({
              cliente_id: clienteCxCId,
              despacho_id: despachoId,
              tipo: 'credito',
              monto_usd: creditoMonto,
              forma_pago_abono: 'Devolución',
              referencia: `Despacho #${desp.numero}`,
              saldo_usd: nuevoSaldoFavor,
              descripcion: `Crédito por devolución de mercancía — Despacho #${desp.numero}`,
              registrado_por: user.operator_id
            })
          });

          for (const p of pagosReembolsoLimpios) {
            const devCredRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
              method: 'POST',
              headers: { ...headers, Prefer: 'return=minimal' },
              body: JSON.stringify({
                cliente_id: clienteCxCId,
                despacho_id: despachoId,
                tipo: 'devolucion_credito',
                monto_usd: p.monto,
                forma_pago_abono: p.metodo,
                referencia: p.referencia || `Despacho #${desp.numero}`,
                saldo_usd: saldoFavorActual,
                descripcion: `Reembolso por devolución entregado al cliente — Despacho #${desp.numero} (${p.metodo})`,
                registrado_por: user.operator_id
              })
            });

            if (devCredRes.ok) {
              creditoRegistrado = true;
            } else {
              console.error('[DEVOLUCION] Error al registrar egreso devolucion_credito CxC:', await devCredRes.text());
            }
          }
        } else {
          // Destino: Saldo a Favor (comportamiento estándar)
          const nuevoSaldoFavor = Math.round((saldoFavorActual + creditoMonto) * 10000) / 10000;
          const creditoRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
            method: 'POST',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({
              cliente_id: clienteCxCId,
              despacho_id: despachoId,
              tipo: 'credito',
              monto_usd: creditoMonto,
              forma_pago_abono: 'Devolución',
              referencia: `Despacho #${desp.numero}`,
              saldo_usd: nuevoSaldoFavor,
              descripcion: `Saldo a favor por excedente en devolución/intercambio — Despacho #${desp.numero}`,
              registrado_por: user.operator_id
            })
          });
          if (creditoRes.ok) {
            creditoRegistrado = true;
          } else {
            console.error('[DEVOLUCION] Error al registrar crédito/saldo a favor CxC:', await creditoRes.text());
          }
        }
      }

      if (abonoRegistrado || creditoRegistrado) {
        await recalcularSaldoPendienteCliente(clienteCxCId, env, headers);
      }
    }

    // Las comisiones 238b no se ajustan proporcionalmente por REST. La RPC
    // futura debe recomputar el despacho con sus líneas netas y preservar la
    // política no-CxC/exclusiones. Las filas legacy se dejan intactas.
    try {
      const comRes = await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=eq.${despachoId}&select=id,calculo_version`, { headers });
      if (comRes.ok) {
        const [comRow] = await comRes.json();
        if (comRow?.calculo_version === '238b') {
          const recalcRes = await recalcularComision238b(despachoId, headers, env)
          if (!recalcRes.ok) console.error('[DEVOLUCION] Error recalculando comisión 238b:', await recalcRes.text());
        }
      }
    } catch (comErr) {
      console.error('[DEVOLUCION] Error al recalcular comisión 238b:', comErr.message);
    }

    // 10. Auditoría
    try {
      await registrarAuditoria(env, headers, {
        usuarioId: user.operator_id,
        usuarioNombre: operador.nombre,
        usuarioRol: operador.rol,
        categoria: 'DESPACHO',
        accion: 'DEVOLUCION_PARCIAL',
        descripcion: `Devolución parcial con intercambio en despacho #${desp.numero}. Motivo: ${motivo}. Devuelto: $${totalDevueltoUsd.toFixed(2)}, Intercambio: $${totalIntercambioUsd.toFixed(2)}, Balance Neto: $${netBalanceUsd.toFixed(2)}`,
        entidadTipo: 'nota_despacho',
        entidadId: despachoId,
        meta: {
          despacho_id: despachoId,
          items_devueltos: processedItems.map(i => ({ producto: i.nombre_snap, cantidad: i.cantidad_devuelta })),
          items_intercambio: processedExchangeItems.map(i => ({ producto: i.nombre_snap, cantidad: i.cantidad })),
          total_devuelto_usd: totalDevueltoUsd,
          total_intercambio_usd: totalIntercambioUsd,
          balance_neto_usd: netBalanceUsd,
          cotizacion_reemplazo_id: cotizacionReemplazoId,
          abono_cxc_registrado: abonoRegistrado,
          abono_cxc_monto: abonoMonto,
          credito_cxc_registrado: creditoRegistrado,
          credito_cxc_monto: creditoMonto,
          cargo_cxc_registrado: cargoRegistrado,
          cargo_cxc_monto: cargoMonto
        },
        ip
      });
    } catch (auditErr) {
      console.error('[DEVOLUCION] Error al registrar auditoría:', auditErr.message);
    }

    return json({
      ok: true,
      cotizacionReemplazoId,
      totalDevueltoUsd,
      totalIntercambioUsd,
      balanceNetoUsd: netBalanceUsd,
      abonoRegistrado,
      abonoMonto,
      creditoRegistrado,
      creditoMonto,
      cargoRegistrado,
      cargoMonto
    }, 200, request);

  } catch (e) {
    console.error('[DEVOLUCION] Error unhandled:', e);
    return jsonError(e.message || 'Error interno al registrar devolución parcial', 500, request);
  }
}


// ─── OP-2026-042: vista previa de cómo afecta una devolución a la deuda ──────
// Calcula lo pendiente del despacho con el MISMO reparto que la pantalla de CxC
// y la RPC (cxc_pendiente_despacho), y lista los abonos que ya lo cubren. Así la
// pantalla puede avisar: "este crédito ya lo canceló tal abono; ¿era esta misma
// devolución?". Solo lectura.
export async function handlePreviewDevolucionCxc(request, env, url) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { operador, headers } = v;

  if (!['administracion', 'logistica', 'desarrollador', 'jefe'].includes(operador.rol)) {
    return jsonError('No tienes permiso para consultar esta devolución', 403, request);
  }
  const despachoId = url.searchParams.get('despachoId');
  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);

  try {
    const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}&select=id,numero,cliente_id,cliente_factura_id`, { headers });
    const [desp] = dRes.ok ? await dRes.json() : [];
    if (!desp) return jsonError('Despacho no encontrado', 404, request);
    const clienteId = desp.cliente_factura_id || desp.cliente_id;
    if (!clienteId) {
      return json({ despachoId, clienteId: null, pendienteDespacho: 0, pendienteSoloEnlazado: 0, cargoDespacho: 0, abonosQueCubren: [] }, 200, request);
    }

    const movRes = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar?cliente_id=eq.${clienteId}&tipo=in.(cargo,abono)&select=id,tipo,monto_usd,despacho_id,metodo_pago,forma_pago_abono,referencia,descripcion,creado_en&order=creado_en.asc,id.asc&limit=10000`, { headers });
    if (!movRes.ok) return jsonError('No se pudieron leer los movimientos del cliente', 500, request);
    const movs = await movRes.json();

    const cargoDespacho = Math.round(movs.filter(m => m.tipo === 'cargo' && m.despacho_id === despachoId)
      .reduce((s, m) => s + Number(m.monto_usd || 0), 0) * 10000) / 10000;
    const abonosQueCubren = abonosQueCubrenDespacho(movs, despachoId)
      .filter(a => !a.enlazado)
      .map(a => ({ ...a, anulable: abonoAnulableEnDevolucion(a, despachoId) }));

    return json({
      despachoId,
      numero: desp.numero,
      clienteId,
      cargoDespacho,
      pendienteDespacho: pendienteDeDespacho(movs, despachoId),
      pendienteSoloEnlazado: pendienteSoloEnlazado(movs, despachoId),
      abonosQueCubren,
    }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al calcular la vista previa', 500, request);
  }
}

// OP-2026-052 (G2, N1): qué dinero está en juego antes de reabrir o anular un despacho.
// La pantalla lo muestra y pide la decisión antes de confirmar.
export async function handlePagosEnJuegoDespacho(request, env, url) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { operador, headers } = v;
  const despachoId = url.searchParams.get('despachoId');
  if (!despachoId || !isValidUuid(despachoId)) return jsonError('despachoId inválido', 400, request);
  try {
    const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?id=eq.${despachoId}&cuenta_id=eq.${operador.cuenta_id}&select=id`, { headers });
    const [d] = dRes.ok ? await dRes.json() : [];
    if (!d) return jsonError('Despacho no encontrado', 404, request);
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/cxc_pagos_en_juego_despacho`, {
      method: 'POST', headers, body: JSON.stringify({ p_despacho_id: despachoId }),
    });
    if (!r.ok) return jsonError('No se pudo revisar los pagos del despacho', 500, request);
    return json(await r.json(), 200, request);
  } catch (e) {
    return jsonError(e.message || 'No se pudo revisar los pagos del despacho', 500, request);
  }
}
