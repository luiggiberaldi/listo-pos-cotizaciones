// api/handlers/clientes.js
import { json, jsonError, corsHeaders, isValidUuid, isSameOriginRequest } from '../lib/utils.js'
import { rankSearch } from '../lib/entitySearch.js'
import { verifyAuth, validateOperator } from '../lib/auth.js'
import { registrarAuditoria } from '../lib/audit.js'
import { recalcularSaldoPendienteCliente } from '../lib/cxcUtils.js'
import { enviarPush, programar } from '../lib/notificarPush.js'

function resolverIdempotencyKey(request, body) {
  const fromBody = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : ''
  const fromHeader = (request.headers.get('Idempotency-Key') || '').trim()
  return fromBody || fromHeader || crypto.randomUUID()
}

// ─── OP-2026-113 Fase 4: RIF/cédula normalizado ──────────────────────────────
// Misma regla que la función de la base op113_normalizar_rif: mayúsculas, solo letras y números.
export function normalizarRif(rif) {
  const n = String(rif ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return n || null;
}

/** Busca un cliente de la empresa con el mismo RIF normalizado (activo o inactivo). */
async function buscarRifExistente(env, headers, cuentaId, rif, excluirId = null) {
  const norm = normalizarRif(rif);
  if (!norm) return null;
  let url = `${env.SUPABASE_URL}/rest/v1/clientes?rif_normalizado=eq.${encodeURIComponent(norm)}&cuenta_id=eq.${cuentaId}` +
    `&select=id,nombre,activo,vendedor:usuarios!clientes_vendedor_id_fkey(nombre)&limit=1`;
  if (excluirId) url += `&id=neq.${encodeURIComponent(excluirId)}`;
  const res = await fetch(url, { headers });
  if (!res.ok) return null;
  const [c] = await res.json();
  return c || null;
}

/** Mensaje del 409: solo nombre del cliente y de su dueño (nada más). */
function mensajeRifDuplicado(c) {
  const dueno = c?.vendedor?.nombre || 'sin vendedor';
  return `Ya existe un cliente con ese RIF/cédula: "${c?.nombre || '—'}" — asignado a ${dueno}` +
    (c && c.activo === false ? ' (está inactivo: reactívalo en lugar de crear uno nuevo)' : '');
}
const esRifDuplicadoDeBase = (txt) => /23505|clientes_cuenta_rif_normalizado_uniq/.test(String(txt || ''));

// ─── OP-2026-113 Fase 5: clientes parecidos (nombre, teléfono, documento) ───────
// Interruptor CLIENTES_ANTIDUPLICADO_MODO: 'apagado' (por defecto) | 'avisar' | 'bloquear'.
//   avisar   → la pantalla avisa en amarillo; si se guarda igual, el cliente queda marcado posible_duplicado_de.
//   bloquear → además, un vendedor no puede crear un cliente con el MISMO teléfono o documento que otro;
//              administración, jefe y desarrollador sí (quedan marcados). Parecido solo por nombre nunca bloquea.
// OP-2026-113 Fase 6: el tipo de cliente se ata a la letra del documento.
// Natural (persona): V, E, P. Jurídico (empresa): J, G, C. "personal" y otros tipos no se revisan.
const LETRAS_POR_TIPO = { natural: ['V', 'E', 'P'], juridico: ['J', 'G', 'C'] };
export function tipoDocumentoEstricto(env) {
  return String(env?.TIPO_DOCUMENTO_ESTRICTO || '').trim().toLowerCase() === 'true';
}
/** Devuelve el mensaje de error si el documento no corresponde al tipo, o null si está bien (o no aplica). */
export function errorTipoDocumento(tipo, rif) {
  const letras = LETRAS_POR_TIPO[tipo];
  const norm = normalizarRif(rif);
  if (!letras || !norm) return null;
  const letra = norm[0];
  if (letras.includes(letra)) return null;
  const nombreTipo = tipo === 'juridico' ? 'Jurídico (empresa)' : 'Natural (persona)';
  if (LETRAS_POR_TIPO.natural.includes(letra) || LETRAS_POR_TIPO.juridico.includes(letra)) {
    const otro = LETRAS_POR_TIPO.juridico.includes(letra) ? 'Jurídico (empresa)' : 'Natural (persona)';
    return `El documento empieza con ${letra}, que es de ${otro.includes('empresa') ? 'empresa' : 'persona'}, pero el tipo es ${nombreTipo}. ` +
      `Cambia el tipo a ${otro} o corrige la letra del documento (${nombreTipo} usa ${letras.join(', ')}).`;
  }
  return `El documento de un cliente ${nombreTipo} debe empezar con ${letras.join(', ')}.`;
}

export function modoAntiduplicado(env) {
  const m = String(env?.CLIENTES_ANTIDUPLICADO_MODO || '').trim().toLowerCase();
  return m === 'avisar' || m === 'bloquear' ? m : 'apagado';
}
const MOTIVO_PARECIDO = {
  documento: 'mismo documento',
  documento_otro_prefijo: 'mismo número con otra letra',
  telefono: 'mismo teléfono',
  nombre: 'mismo nombre',
  telefono_trabajador: 'teléfono de un trabajador',
};
const textoMotivos = (motivos = []) => motivos.map(m => MOTIVO_PARECIDO[m] || m).join(', ');

// ─── OP-2026-137: cuarentena por mismo número de documento y distinto prefijo ──
// Solo Administración y Jefe reciben avisos, ven la bandeja y aprueban/descartan.
const ROLES_CUARENTENA_ADMIN = ['administracion', 'jefe'];

/** Busca clientes con el mismo número de documento pero distinta letra (V vs J, etc.). */
async function buscarMismoNumeroDistintoPrefijo(env, headers, cuentaId, rif, excluir = null) {
  if (!rif?.trim()) return [];
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/buscar_mismo_numero_distinto_prefijo`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_cuenta_id: cuentaId, p_rif: rif, p_excluir: excluir || null, p_limite: 5 }),
    });
    if (!res.ok) return [];
    const filas = await res.json();
    return Array.isArray(filas) ? filas : [];
  } catch { return []; }
}

/** Llama a buscar_clientes_parecidos. Si falla, devuelve [] (nunca impide guardar por un error del aviso). */
async function buscarParecidos(env, headers, cuentaId, { nombre, telefono, rif, excluir = null }) {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/buscar_clientes_parecidos`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_cuenta_id: cuentaId, p_nombre: nombre || null, p_telefono: telefono || null, p_rif: rif || null, p_excluir: excluir || null, p_limite: 5 }),
    });
    if (!res.ok) return [];
    const filas = await res.json();
    return Array.isArray(filas) ? filas : [];
  } catch { return []; }
}

/** POST /api/clientes/parecidos — para el aviso amarillo del formulario (no guarda nada). */
export async function handleBuscarParecidos(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;
  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const modo = modoAntiduplicado(env);
  const { nombre, telefono, rif_cedula, exclude, tipo_cliente } = body || {};
  if (exclude && !isValidUuid(exclude)) return jsonError('ID inválido', 400, request);
  if (modo === 'apagado' || tipo_cliente === 'personal') return json({ modo, parecidos: [] }, 200, request);

  const [filasParecidos, filasOtroPrefijo] = await Promise.all([
    buscarParecidos(env, headers, user.id, { nombre, telefono, rif: rif_cedula, excluir: exclude }),
    rif_cedula?.trim() ? buscarMismoNumeroDistintoPrefijo(env, headers, user.id, rif_cedula, exclude) : Promise.resolve([]),
  ]);

  const porId = new Map();
  for (const p of filasParecidos) {
    porId.set(p.cliente_id || `trab-${p.nombre}`, {
      id: p.cliente_id,
      nombre: p.nombre,
      vendedor: p.vendedor_nombre || 'Sin vendedor',
      activo: p.activo !== false,
      motivos: [...(p.motivos || [])],
    });
  }
  for (const p of filasOtroPrefijo) {
    const prev = porId.get(p.cliente_id);
    if (prev) {
      if (!prev.motivos.includes('documento_otro_prefijo')) prev.motivos.unshift('documento_otro_prefijo');
      prev.rif_cedula = p.rif_cedula || prev.rif_cedula;
    } else {
      porId.set(p.cliente_id, {
        id: p.cliente_id,
        nombre: p.nombre,
        rif_cedula: p.rif_cedula || null,
        vendedor: p.vendedor_nombre || 'Sin vendedor',
        activo: p.activo !== false,
        motivos: ['documento_otro_prefijo'],
      });
    }
  }

  const parecidos = Array.from(porId.values()).map(p => ({
    ...p,
    motivo_texto: textoMotivos(p.motivos),
  }));
  const iraACuarentena = filasOtroPrefijo.length > 0 && !ROLES_CUARENTENA_ADMIN.includes(operador.rol);

  return json(iraACuarentena ? { modo, parecidos, ira_a_cuarentena: true } : { modo, parecidos }, 200, request);
}

// OP-2026-113 Fase 7: listados de revisión (solo lectura). Desde 2026-11-30, solo para el desarrollador.
// Lee tres vistas de la base (migración 337), siempre filtradas por la empresa de quien consulta.
const VISTAS_REVISION = {
  comisiones: 'v_comisiones_distintas_dueno?select=comision_id,despacho_numero,cliente_id,cliente_nombre,dueno_nombre,vendedor_comision_nombre,estado,monto,tiene_pago,creado_en&order=creado_en.desc',
  duplicados: 'v_clientes_posibles_duplicados?select=motivos,marcado,cliente_a_id,cliente_a_nombre,cliente_a_rif,cliente_a_telefono,cliente_a_vendedor,cliente_a_activo,cliente_b_id,cliente_b_nombre,cliente_b_rif,cliente_b_telefono,cliente_b_vendedor,cliente_b_activo&order=marcado.desc,cliente_a_nombre.asc',
  corregir: 'v_clientes_datos_a_corregir?select=cliente_id,cliente_nombre,rif_cedula,telefono,tipo_cliente,vendedor_nombre,activo,problema,detalle&order=problema.asc,cliente_nombre.asc',
};
export async function handleRevisionClientes(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;
  // Pedido del dueño (2026-11-30): los listados de revisión son solo para el desarrollador.
  if (operador.rol !== 'desarrollador') {
    return jsonError('Solo el desarrollador puede ver los listados de revisión', 403, request);
  }
  const partes = await Promise.all(Object.entries(VISTAS_REVISION).map(async ([clave, ruta]) => {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${ruta}&cuenta_id=eq.${user.id}&limit=2000`, { headers });
    if (!res.ok) throw new Error(`${clave}: ${(await res.text()).slice(0, 200)}`);
    return [clave, await res.json()];
  })).catch(e => ({ error: e.message }));
  if (partes.error) return jsonError(`No se pudieron leer los listados de revisión (${partes.error})`, 500, request);
  const datos = Object.fromEntries(partes);
  const comisiones = datos.comisiones.map(r => ({ ...r, monto: Number(r.monto) || 0 }));
  return json({
    resumen: {
      comisiones: comisiones.length,
      comisiones_monto: Math.round(comisiones.reduce((s, r) => s + r.monto, 0) * 100) / 100,
      duplicados: datos.duplicados.length,
      tipo_cruzado: datos.corregir.filter(r => r.problema === 'tipo_cruzado').length,
      telefono_trabajador: datos.corregir.filter(r => r.problema === 'telefono_trabajador').length,
    },
    comisiones,
    duplicados: datos.duplicados,
    corregir: datos.corregir,
  }, 200, request);
}

export async function handleCheckRif(request, env) {
  const user = await verifyAuth(request, env);
  if (!user?.id) return jsonError('No autenticado', 401, request);

  const url = new URL(request.url);
  const rif = url.searchParams.get('rif');
  const exclude = url.searchParams.get('exclude');
  if (!rif || !normalizarRif(rif)) return json({ existe: false }, 200, request);
  if (exclude && !isValidUuid(exclude)) return jsonError('ID inválido', 400, request);

  const c = await buscarRifExistente(env, {
    apikey: env.SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
  }, user.id, rif, exclude);
  if (!c) return json({ existe: false }, 200, request);

  return json({
    existe: true,
    nombre: c.nombre,
    vendedor: c.vendedor?.nombre || 'Sin vendedor',
    activo: c.activo !== false,
  }, 200, request);
}

// ─── OP-2026-143: filtro PostgREST para búsquedas en GET /api/clientes ────────
// Evita descargar los 1.424+ clientes (~1 MB) desde Supabase cada vez que alguien
// busca por nombre, RIF, teléfono o número de despacho en Despachos/Cotizaciones.
// Reemplaza vocales por comodín `_` para tolerar tildes (ej. "gomez" → "Gómez").
export function construirFiltroBusquedaClientes(busqueda = '') {
  const limpio = String(busqueda || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!limpio) return null;

  const tokens = limpio
    .split(/\s+/)
    .map(t => t.replace(/[,()*%\\"']/g, '').trim())
    .filter(Boolean)
    .slice(0, 4);
  if (!tokens.length) return null;

  const clausulas = tokens.map(token => {
    const patron = token.length >= 3 ? token.replace(/[aeiouAEIOU]/g, '_') : token;
    const compacto = token.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const partes = [
      `nombre.ilike.*${patron}*`,
      `rif_cedula.ilike.*${patron}*`,
      `codigo_cliente.ilike.*${patron}*`,
      `telefono.ilike.*${patron}*`,
      `email.ilike.*${patron}*`,
      `ciudad.ilike.*${patron}*`,
      `estado.ilike.*${patron}*`,
      `categoria.ilike.*${patron}*`,
    ];
    if (compacto && compacto.length >= 2) {
      partes.push(`rif_normalizado.ilike.*${compacto}*`);
    }
    return `or(${partes.join(',')})`;
  });

  return clausulas.length === 1
    ? `or=(${clausulas[0].slice(3, -1)})`
    : `and=(${clausulas.join(',')})`;
}

export async function handleListarClientes(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers: supaHeaders } = v;

  const url = new URL(request.url);
  const busqueda = (url.searchParams.get('busqueda') || '').trim();
  const soloIds = url.searchParams.get('soloIds') === '1';

  const esExterno = !!operador.es_externo;
  const filtroBusqueda = busqueda ? construirFiltroBusquedaClientes(busqueda) : null;

  const selectCols = soloIds && busqueda
    ? 'id,nombre,rif_cedula,codigo_cliente,telefono,email,ciudad,estado,categoria'
    : 'id,codigo_cliente,nombre,rif_cedula,telefono,email,direccion,estado,ciudad,notas,tipo_cliente,activo,pendiente_revision_duplicado,revision_duplicado_motivo,vendedor_id,saldo_pendiente,saldo_a_favor,creado_en,categoria,vendedor:usuarios!clientes_vendedor_id_fkey(id,nombre,color,rol,codigo)';

  // PostgREST tiene un límite duro de 1000 filas (max-rows).
  // Sin búsqueda paginamos en bloques de 1000 para cargar todos los clientes (>1000).
  // Con búsqueda (OP-2026-143), filtramos directo en Supabase para traer solo los
  // coincidentes (unos pocos KB en vez de ~1 MB) y evitamos la 2ª página especulativa.
  let baseUrl = `${env.SUPABASE_URL}/rest/v1/clientes?cuenta_id=eq.${user.id}&order=nombre.asc,id.asc&select=${selectCols}`;

  if (esExterno) {
    baseUrl += `&vendedor_id=eq.${operador.id}`;
  }
  if (filtroBusqueda) {
    baseUrl += `&${encodeURI(filtroBusqueda)}`;
  }

  const necesitaPrestamos = !(soloIds && busqueda);
  const prestamosUrl = `${env.SUPABASE_URL}/rest/v1/cliente_prestamos?estado=in.("pendiente","devuelto_parcial")&select=cliente_id`;

  const rawClientes = [];
  let offset = 0;
  const BATCH_SIZE = 1000;

  let primeraPaginaRes;
  let segundaPaginaRes = null;
  let prestamosRes = null;

  if (filtroBusqueda) {
    // Búsqueda filtrada: rara vez supera 100 filas; 1 sola consulta a clientes.
    const tareas = [fetch(`${baseUrl}&limit=${BATCH_SIZE}&offset=0`, { headers: supaHeaders })];
    if (necesitaPrestamos) tareas.push(fetch(prestamosUrl, { headers: supaHeaders }));
    const resultados = await Promise.all(tareas);
    primeraPaginaRes = resultados[0];
    prestamosRes = necesitaPrestamos ? resultados[1] : null;
  } else {
    // Lista completa sin filtro: 1ª y 2ª página en paralelo para ahorrar una ida y vuelta.
    [primeraPaginaRes, segundaPaginaRes, prestamosRes] = await Promise.all([
      fetch(`${baseUrl}&limit=${BATCH_SIZE}&offset=0`, { headers: supaHeaders }),
      fetch(`${baseUrl}&limit=${BATCH_SIZE}&offset=${BATCH_SIZE}`, { headers: supaHeaders }).catch(() => null),
      fetch(prestamosUrl, { headers: supaHeaders })
    ]);
  }

  if (!primeraPaginaRes.ok) {
    const errText = await primeraPaginaRes.text();
    return jsonError(`Error al cargar clientes: ${errText}`, primeraPaginaRes.status, request);
  }

  const primeraPagina = await primeraPaginaRes.json();
  if (Array.isArray(primeraPagina)) rawClientes.push(...primeraPagina);

  let ultimosResultados = primeraPagina;
  if (Array.isArray(primeraPagina) && primeraPagina.length === BATCH_SIZE && segundaPaginaRes?.ok) {
    const segundaPagina = await segundaPaginaRes.json();
    if (Array.isArray(segundaPagina)) {
      offset = BATCH_SIZE;
      rawClientes.push(...segundaPagina);
      ultimosResultados = segundaPagina;
    }
  }

  // Si la última página vino llena (1000 filas), traer las páginas restantes
  while (Array.isArray(ultimosResultados) && ultimosResultados.length === BATCH_SIZE) {
    offset += BATCH_SIZE;
    const sigRes = await fetch(`${baseUrl}&limit=${BATCH_SIZE}&offset=${offset}`, { headers: supaHeaders });
    if (!sigRes.ok) break;
    ultimosResultados = await sigRes.json();
    if (!Array.isArray(ultimosResultados) || ultimosResultados.length === 0) break;
    rawClientes.push(...ultimosResultados);
  }
  const clientesConPrestamosActivos = new Set();

  if (prestamosRes?.ok) {
    const prestamosList = await prestamosRes.json();
    if (Array.isArray(prestamosList)) {
      prestamosList.forEach(p => {
        if (p.cliente_id) clientesConPrestamosActivos.add(p.cliente_id);
      });
    }
  }

  let data = necesitaPrestamos
    ? rawClientes.map(c => ({
        ...c,
        tiene_prestamos_activos: clientesConPrestamosActivos.has(c.id)
      }))
    : rawClientes;

  if (busqueda) {
    data = rankSearch(data, busqueda, [
      { key: 'nombre', weight: 10 },
      { key: 'rif_cedula', weight: 9 },
      { key: 'codigo_cliente', weight: 8 },
      { key: 'telefono', weight: 7 },
      { key: 'email', weight: 4 },
      { key: 'ciudad', weight: 3 },
      { key: 'estado', weight: 2 },
      { key: 'categoria', weight: 2 },
    ]);
  }

  if (soloIds && busqueda) {
    data = data.map(c => ({ id: c.id }));
  }

  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
  });
}

// ── Lookup clientes by IDs (service key, bypasses RLS) ──────────────────────
export async function handleClientesLookup(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers: supaHeaders } = v;

  const { ids } = await request.json();
  if (!Array.isArray(ids) || !ids.length || ids.length > 200) {
    return jsonError('ids debe ser un array de 1-200 UUIDs', 400, request);
  }

  const esExterno = !!operador.es_externo;

  let queryUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=in.(${ids.map(encodeURIComponent).join(',')})&cuenta_id=eq.${user.id}&select=id,codigo_cliente,nombre,rif_cedula,telefono,email,direccion,estado,ciudad,tipo_cliente,vendedor_id,saldo_a_favor,saldo_pendiente,creado_en,categoria,vendedor:usuarios!clientes_vendedor_id_fkey(id,nombre,color,rol,codigo)`;

  if (esExterno) {
    queryUrl += `&vendedor_id=eq.${operador.id}`;
  }

  const res = await fetch(queryUrl, { headers: supaHeaders });

  if (!res.ok) {
    return jsonError('Error al buscar clientes', res.status, request);
  }

  const data = await res.json();
  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
  });
}

// ─── OP-2026-113 Fase 3: reasignación atómica ───────────────────────────────
// Interruptor REASIGNAR_MUEVE_COMISIONES: 'true' = usa las funciones atómicas de la base
// (migración 334); cualquier otro valor = comportamiento anterior (vuelta atrás en segundos).
export function reasignacionAtomicaActiva(env) {
  return String(env?.REASIGNAR_MUEVE_COMISIONES || '').trim().toLowerCase() === 'true';
}
const ROLES_REASIGNAN = ['administracion', 'jefe', 'desarrollador'];
const motivoValido = (m) => typeof m === 'string' && m.replace(/\s/g, '').length >= 10;

/** Traduce los errores OP113_* de la base a respuestas claras para la pantalla. */
async function errorRpcReasignacion(res, request) {
  const txt = await res.text();
  let msg = txt;
  try { msg = JSON.parse(txt).message || txt; } catch { /* texto plano */ }
  if (msg.includes('OP113_CLIENTE_NO_ENCONTRADO')) return jsonError('Cliente no encontrado o inactivo', 404, request);
  if (msg.includes('OP113_MISMO_VENDEDOR')) return jsonError('El cliente ya pertenece a ese vendedor', 400, request);
  if (msg.includes('OP113_MOTIVO_CORTO')) return jsonError('El motivo debe tener al menos 10 letras', 400, request);
  if (msg.includes('OP113_DESTINO_INVALIDO')) return jsonError('Vendedor destino no encontrado, inactivo o de otra empresa', 400, request);
  if (msg.includes('OP113_COMISIONES_CAMBIARON')) return jsonError('Las comisiones cambiaron mientras se reasignaba. Intenta de nuevo.', 409, request);
  return jsonError(`Error al reasignar: ${msg}`, 500, request);
}

async function rpc(env, headers, nombre, args) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${nombre}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  });
}

/** GET /api/clientes/reasignar/preview?clienteId=…&nuevoVendedorId=… — cuántas comisiones sin pagar pasarían. */
export async function handlePreviewReasignacion(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;
  if (!ROLES_REASIGNAN.includes(operador.rol)) {
    return jsonError('Solo administración, jefe o desarrollador pueden reasignar clientes', 403, request);
  }
  const url = new URL(request.url);
  const clienteId = url.searchParams.get('clienteId');
  const nuevoVendedorId = url.searchParams.get('nuevoVendedorId');
  if (!isValidUuid(clienteId) || (nuevoVendedorId && !isValidUuid(nuevoVendedorId))) return jsonError('IDs inválidos', 400, request);
  if (!reasignacionAtomicaActiva(env)) return json({ disponible: false }, 200, request);
  const res = await rpc(env, headers, 'preview_reasignacion_cliente', {
    p_cuenta_id: user.id, p_cliente_id: clienteId, p_nuevo_vendedor: nuevoVendedorId || null,
  });
  if (!res.ok) return errorRpcReasignacion(res, request);
  return json({ disponible: true, ...(await res.json()) }, 200, request);
}

async function esDestinoSinComision(env, headers, cuentaId, usuarioId) {
  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${usuarioId}&cuenta_id=eq.${cuentaId}&select=rol,es_externo&limit=1`,
      { headers },
    );
    if (!res.ok) return false;
    const rows = await res.json();
    const u = Array.isArray(rows) ? rows[0] : null;
    return u?.rol === 'vendedor_sin_comision' && !u?.es_externo;
  } catch {
    return false;
  }
}

async function reasignarClienteAtomico(request, env, v, body) {
  const { user, operador, headers, ip } = v;
  if (!ROLES_REASIGNAN.includes(operador.rol)) {
    return jsonError('Solo administración, jefe o desarrollador pueden reasignar clientes', 403, request);
  }
  const { clienteId, nuevoVendedorId, motivo } = body;
  if (!clienteId || !nuevoVendedorId) return jsonError('Faltan campos', 400, request);
  if (!isValidUuid(clienteId) || !isValidUuid(nuevoVendedorId)) return jsonError('IDs inválidos', 400, request);
  if (!motivoValido(motivo)) return jsonError('El motivo es obligatorio (al menos 10 letras)', 400, request);
  const destinoSinComision = await esDestinoSinComision(env, headers, user.id, nuevoVendedorId);
  const moverComisiones = destinoSinComision ? false : body.moverComisiones !== false; // OP-2026-150: nunca mover comisiones a EMPRESA

  const res = await rpc(env, headers, 'reasignar_cliente_atomico', {
    p_cuenta_id: user.id, p_cliente_id: clienteId, p_nuevo_vendedor: nuevoVendedorId,
    p_motivo: motivo.trim(), p_mover_comisiones: moverComisiones, p_operador_id: user.operator_id || null,
  });
  if (!res.ok) return errorRpcReasignacion(res, request);
  const r = await res.json();

  await registrarAuditoria(env, headers, {
    usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
    categoria: 'REASIGNACION', accion: 'REASIGNAR_CLIENTE',
    descripcion: `Cliente "${r.nombre}" reasignado. Motivo: ${motivo.trim()}. ` +
      (moverComisiones
        ? `${r.comisiones_movidas.length} comisión(es) sin pagar pasaron al nuevo dueño ($${r.monto_movido})`
        : 'Las comisiones se quedaron con el vendedor anterior'),
    entidadTipo: 'cliente', entidadId: clienteId,
    meta: {
      vendedor_origen: r.vendedor_origen, vendedor_destino: r.vendedor_destino, motivo: motivo.trim(),
      mover_comisiones: moverComisiones, comisiones_movidas: r.comisiones_movidas, monto_movido: r.monto_movido,
      comisiones_no_movidas: r.comisiones_no_movidas, liberaciones_movidas: r.liberaciones_movidas,
    }, ip,
  });
  return json({ ok: true, ...r }, 200, request);
}

async function reasignarBulkAtomico(request, env, v, body) {
  const { user, operador, headers, ip } = v;
  if (!ROLES_REASIGNAN.includes(operador.rol)) {
    return jsonError('Solo administración, jefe o desarrollador pueden reasignar clientes', 403, request);
  }
  const { vendedorOrigenId, vendedorDestinoId, motivo } = body;
  if (!vendedorOrigenId || !vendedorDestinoId) return jsonError('Faltan campos: vendedorOrigenId, vendedorDestinoId', 400, request);
  if (!isValidUuid(vendedorOrigenId) || !isValidUuid(vendedorDestinoId)) return jsonError('IDs inválidos', 400, request);
  if (vendedorOrigenId === vendedorDestinoId) return jsonError('El origen y destino no pueden ser el mismo usuario', 400, request);
  if (!motivoValido(motivo)) return jsonError('El motivo es obligatorio (al menos 10 letras)', 400, request);
  const destinoSinComision = await esDestinoSinComision(env, headers, user.id, vendedorDestinoId);
  const moverComisiones = destinoSinComision ? false : body.moverComisiones !== false;

  const res = await rpc(env, headers, 'reasignar_clientes_bulk_atomico', {
    p_cuenta_id: user.id, p_vendedor_origen: vendedorOrigenId, p_vendedor_destino: vendedorDestinoId,
    p_motivo: motivo.trim(), p_mover_comisiones: moverComisiones, p_operador_id: user.operator_id || null,
  });
  if (!res.ok) return errorRpcReasignacion(res, request);
  const r = await res.json();

  await registrarAuditoria(env, headers, {
    usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
    categoria: 'REASIGNACION', accion: 'REASIGNAR_CLIENTES_BULK',
    descripcion: `${r.reasignados} clientes reasignados de vendedor ${vendedorOrigenId} a ${vendedorDestinoId}. Motivo: ${motivo.trim()}. ` +
      (moverComisiones ? `${r.comisiones_movidas} comisión(es) sin pagar movidas ($${r.monto_movido})` : 'Comisiones sin mover'),
    entidadTipo: 'usuario', entidadId: vendedorOrigenId,
    meta: {
      vendedor_origen: vendedorOrigenId, vendedor_destino: vendedorDestinoId, total: r.reasignados, motivo: motivo.trim(),
      mover_comisiones: moverComisiones, comisiones_movidas: r.comisiones_movidas, monto_movido: r.monto_movido,
      comisiones_no_movidas: r.comisiones_no_movidas, detalle: r.detalle,
    }, ip,
  });
  return json({ ok: true, ...r }, 200, request);
}

export async function handleReasignarCliente(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  if (reasignacionAtomicaActiva(env)) {
    let bodyAtomico;
    try { bodyAtomico = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
    return reasignarClienteAtomico(request, env, v, bodyAtomico);
  }

    // ── Solo administración, jefe y desarrollador pueden reasignar clientes ─────
  const rolesPermitidos = ['administracion', 'jefe', 'desarrollador'];
  if (!rolesPermitidos.includes(operador.rol)) {
    return jsonError('Solo administración, jefe o desarrollador pueden reasignar clientes', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { clienteId, nuevoVendedorId, motivo } = body;
  if (!clienteId || !nuevoVendedorId) return jsonError('Faltan campos', 400, request);
  if (!isValidUuid(clienteId) || !isValidUuid(nuevoVendedorId)) return jsonError('IDs inválidos', 400, request);
  const motivoFinal = (motivo || '').trim() || null;

  try {
    // 1. Obtener cliente
    const cRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}&activo=eq.true&select=id,nombre,vendedor_id`, { headers });
    const [cliente] = await cRes.json();
    if (!cliente) return jsonError('Cliente no encontrado o inactivo', 404, request);
    if (cliente.vendedor_id === nuevoVendedorId) return jsonError('El cliente ya pertenece a ese vendedor', 400, request);

    // 2. Validar vendedor destino
    const vRes = await fetch(`${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${nuevoVendedorId}&activo=eq.true&select=id`, { headers });
    const [vendDest] = await vRes.json();
    if (!vendDest) return jsonError('Vendedor destino no encontrado o inactivo', 400, request);

    // 3. Actualizar cliente
    await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}`, {
      method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        vendedor_id: nuevoVendedorId,
        ultima_reasig_por: user.operator_id,
        ultima_reasig_motivo: motivoFinal,
        ultima_reasig_en: new Date().toISOString(),
        actualizado_en: new Date().toISOString(),
      }),
    });

    // 3.5. Reasignar comisiones no pagadas del cliente al nuevo vendedor
    const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?cliente_id=eq.${clienteId}&select=id`, { headers });
    if (dRes.ok) {
      const despachos = await dRes.json();
      const despIds = despachos.map(d => d.id);
      if (despIds.length > 0) {
        const comsRes = await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=in.(${despIds.join(',')})&estado=in.(pendiente,cta_cobrar)&select=id`, { headers });
        if (comsRes.ok) {
          const coms = await comsRes.json();
          const comIds = coms.map(c => c.id);
          
          if (comIds.length > 0) {
            // Actualizar vendedor en comisiones
            await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?id=in.(${comIds.join(',')})`, {
              method: 'PATCH',
              headers: { ...headers, Prefer: 'return=minimal' },
              body: JSON.stringify({
                vendedorid: nuevoVendedorId,
                actualizadoen: new Date().toISOString()
              })
            });

            // Actualizar vendedor en liberaciones correspondientes
            await fetch(`${env.SUPABASE_URL}/rest/v1/comision_liberaciones?comision_id=in.(${comIds.join(',')})`, {
              method: 'PATCH',
              headers: { ...headers, Prefer: 'return=minimal' },
              body: JSON.stringify({
                vendedor_id: nuevoVendedorId
              })
            });
          }
        }
      }
    }

    // 4. Insertar registro de reasignación
    await fetch(`${env.SUPABASE_URL}/rest/v1/reasignaciones_clientes`, {
      method: 'POST', headers,
      body: JSON.stringify({
        cliente_id: clienteId,
        vendedor_origen: cliente.vendedor_id,
        vendedor_destino: nuevoVendedorId,
        supervisor_id: user.operator_id,
        motivo: motivoFinal,
      }),
    });

    // 5. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'REASIGNACION', accion: 'REASIGNAR_CLIENTE',
      descripcion: `Cliente "${cliente.nombre}" reasignado${motivoFinal ? `. Motivo: ${motivoFinal}` : ''}`,
      entidadTipo: 'cliente', entidadId: clienteId,
      meta: { vendedor_origen: cliente.vendedor_id, vendedor_destino: nuevoVendedorId, motivo: motivoFinal }, ip,
    });

    return json({ ok: true }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al reasignar cliente', 500, request);
  }
}

export async function handleBorrarCliente(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { id } = body;
  if (!id || !isValidUuid(id)) return jsonError('ID inválido', 400, request);

  const esExterno = !!operador.es_externo;

  // Verificar que el cliente pertenece a este tenant (y a este vendedor si es externo)
  let queryUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${id}&cuenta_id=eq.${user.id}&select=id,nombre,saldo_pendiente,activo,vendedor_id&limit=1`;
  if (esExterno) {
    queryUrl += `&vendedor_id=eq.${operador.id}`;
  }

  const cRes = await fetch(queryUrl, { headers });
  const [cliente] = await cRes.json();
  if (!cliente) return jsonError('Cliente no encontrado o no tienes permisos para borrarlo', 404, request);

  // NIVEL 3: Deuda activa → bloqueo total
  if (Number(cliente.saldo_pendiente || 0) > 0) {
    return jsonError(
      `No se puede eliminar "${cliente.nombre}" porque tiene una deuda pendiente de $${Number(cliente.saldo_pendiente).toFixed(2)}. Sáldale la deuda primero.`,
      409,
      request
    );
  }

  // NIVEL 2: ¿Tiene cotizaciones o despachos? → solo desactivar
  const [cotRes, ndRes] = await Promise.all([
    fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?cliente_id=eq.${id}&select=id&limit=1`, { headers }),
    fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?cliente_id=eq.${id}&select=id&limit=1`, { headers }),
  ]);
  const cots = await cotRes.json();
  const nds  = await ndRes.json();
  const tieneHistorial = (Array.isArray(cots) && cots.length > 0) || (Array.isArray(nds) && nds.length > 0);

  if (tieneHistorial) {
    // Solo desactivar — preservar integridad histórica
    let patchUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${id}&cuenta_id=eq.${user.id}`;
    if (esExterno) {
      patchUrl += `&vendedor_id=eq.${operador.id}`;
    }
    await fetch(patchUrl, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ activo: false, actualizado_en: new Date().toISOString() }),
    });
    return json({ accion: 'desactivado', nombre: cliente.nombre }, 200, request);
  }

  // NIVEL 1: Sin historial → borrado físico real
  let delUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${id}&cuenta_id=eq.${user.id}`;
  if (esExterno) {
    delUrl += `&vendedor_id=eq.${operador.id}`;
  }
  const delRes = await fetch(delUrl, {
    method: 'DELETE',
    headers: { ...headers, Prefer: 'return=minimal' },
  });

  if (!delRes.ok && delRes.status !== 204) {
    const err = await delRes.text();
    return jsonError(`Error al borrar cliente: ${err}`, delRes.status, request);
  }

  return json({ accion: 'eliminado', nombre: cliente.nombre }, 200, request);
}

export async function handleCrearCliente(request, env) {

  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }

  const { nombre, rif_cedula, telefono, email, direccion, estado, ciudad, notas, tipo_cliente, vendedor_id, categoria } = body;
  if (!nombre?.trim()) return jsonError('El nombre es obligatorio', 400, request);

  const esExterno = !!operador.es_externo;

  // OP-2026-113 Fase 6: tipo de cliente según la letra del documento (interruptor TIPO_DOCUMENTO_ESTRICTO).
  if (tipoDocumentoEstricto(env)) {
    const errTipo = errorTipoDocumento(tipo_cliente || 'natural', rif_cedula);
    if (errTipo) return jsonError(errTipo, 400, request);
  }

  // OP-2026-113 Fase 4: duplicado por RIF normalizado (activo o inactivo). La base también lo bloquea.
  if (rif_cedula?.trim()) {
    const existente = await buscarRifExistente(env, headers, user.id, rif_cedula);
    if (existente) return jsonError(mensajeRifDuplicado(existente), 409, request);
  }

  // OP-2026-137: mismo número de documento con distinta letra (ej. V-12345678 vs J-12345678).
  // Activo siempre que CLIENTES_ANTIDUPLICADO_MODO no esté apagado (permite vuelta atrás en segundos).
  // - Administración o Jefe: se crea activo de una vez (ya vieron el aviso amarillo) y se anota en Auditoría.
  // - Cualquier otro rol: se crea desactivado en cuarentena y se notifica por push a Administración y Jefe.
  const modoDup = modoAntiduplicado(env);
  let matchOtroPrefijo = null;
  let enCuarentena = false;
  if (modoDup !== 'apagado' && rif_cedula?.trim() && tipo_cliente !== 'personal') {
    const matchesOtro = await buscarMismoNumeroDistintoPrefijo(env, headers, user.id, rif_cedula);
    if (matchesOtro.length > 0) {
      matchOtroPrefijo = matchesOtro[0];
      if (!ROLES_CUARENTENA_ADMIN.includes(operador.rol)) {
        enCuarentena = true;
      }
    }
  }

  // OP-2026-113 Fase 5: clientes parecidos (no bloquea en modo "avisar"; marca para revisión).
  let posibleDuplicadoDe = matchOtroPrefijo?.cliente_id || null;
  let telefonoTrabajador = null;
  if (modoDup !== 'apagado' && tipo_cliente !== 'personal') {
    const parecidos = await buscarParecidos(env, headers, user.id, { nombre, telefono, rif: rif_cedula });
    // El teléfono de un trabajador puesto a un cliente es un error de carga, no un duplicado.
    telefonoTrabajador = parecidos.find(p => (p.motivos || []).includes('telefono_trabajador'))?.nombre || null;
    const duplicados = parecidos.filter(p => !(p.motivos || []).includes('telefono_trabajador'));
    const puedeForzar = ['administracion', 'jefe', 'desarrollador'].includes(operador.rol);
    if (modoDup === 'bloquear' && telefonoTrabajador && !puedeForzar) {
      return jsonError(`Ese teléfono es de un trabajador (${telefonoTrabajador}). Usa el teléfono del cliente.`, 409, request);
    }
    if (duplicados.length) {
      const fuerte = duplicados.find(p => (p.motivos || []).some(m => m === 'documento' || m === 'telefono'));
      if (modoDup === 'bloquear' && fuerte && !puedeForzar) {
        return jsonError(
          `Se parece a "${fuerte.nombre}" — asignado a ${fuerte.vendedor_nombre || 'sin vendedor'} (${textoMotivos(fuerte.motivos)}). Pide a administración que lo revise.`,
          409, request);
      }
      if (!posibleDuplicadoDe) posibleDuplicadoDe = duplicados[0].cliente_id;
    }
  }

  // OP-2026-113 Fase 2: el cliente es de quien lo crea. Solo administración, jefe y
  // desarrollador pueden crearlo directamente a nombre de otro vendedor; para el resto,
  // el vendedor_id que venga en la petición se ignora.
  const ROLES_ASIGNAN_DUENO = ['administracion', 'jefe', 'desarrollador'];
  const puedeAsignarDueno = !esExterno && ROLES_ASIGNAN_DUENO.includes(operador.rol);
  if (puedeAsignarDueno && vendedor_id && !isValidUuid(vendedor_id)) {
    return jsonError('Vendedor inválido', 400, request);
  }
  let finalVendedorId = (puedeAsignarDueno && vendedor_id) ? vendedor_id : operador.id;
  if (tipo_cliente === 'personal') {
    const empRes = await fetch(`${env.SUPABASE_URL}/rest/v1/usuarios?cuenta_id=eq.${user.id}&activo=eq.true&or=(rol.eq.vendedor_sin_comision,nombre.ilike.EMPRESA)&select=id,rol&order=creado_en.asc`, { headers });
    if (empRes.ok) {
      const empUsers = await empRes.json();
      const elegido = empUsers.find(u => u.rol === 'vendedor_sin_comision') || empUsers[0];
      if (elegido) {
        finalVendedorId = elegido.id;
      }
    }
  }

  const payload = {
    nombre: nombre.trim(),
    rif_cedula: rif_cedula?.trim() || null,
    telefono: telefono?.trim() || null,
    email: email?.trim() || null,
    direccion: direccion?.trim() || null,
    estado: estado?.trim() || null,
    ciudad: ciudad?.trim() || null,
    notas: notas?.trim() || null,
    tipo_cliente: tipo_cliente || 'natural',
    categoria: categoria?.trim() || null,
    vendedor_id: finalVendedorId,
    cuenta_id: user.id,
    activo: !enCuarentena,
    // OP-2026-113 Fase 1: prueba de quién creó el cliente (la base impide cambiarlo después).
    creado_por: operador.id || null,
    creado_por_nombre: operador.nombre || null,
  };
  if (posibleDuplicadoDe) payload.posible_duplicado_de = posibleDuplicadoDe;
  if (enCuarentena) {
    payload.pendiente_revision_duplicado = true;
    payload.revision_duplicado_motivo = 'mismo_numero_distinto_prefijo';
  }

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.text();
    if (esRifDuplicadoDeBase(err)) {
      // Dos altas casi simultáneas: la base frenó la segunda.
      return jsonError(mensajeRifDuplicado(await buscarRifExistente(env, headers, user.id, rif_cedula)), 409, request);
    }
    return jsonError(`Error al crear cliente: ${err}`, res.status, request);
  }

  const [data] = await res.json();

  // OP-2026-113 Fase 1: anotación en la bitácora (regla OP-2026-110: siempre con await).
  await registrarAuditoria(env, headers, {
    usuarioId: operador.id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
    categoria: 'CLIENTE', accion: 'CREAR_CLIENTE',
    descripcion: `Cliente "${payload.nombre}" registrado${enCuarentena ? ' en cuarentena (mismo número de documento con otro prefijo)' : (finalVendedorId !== operador.id ? ' a nombre de otro vendedor' : '')}`,
    entidadTipo: 'cliente', entidadId: data?.id || null,
    meta: {
      vendedor_id: finalVendedorId,
      creado_por: operador.id || null,
      tipo_cliente: payload.tipo_cliente,
      posible_duplicado_de: posibleDuplicadoDe,
      telefono_trabajador: telefonoTrabajador,
      en_cuarentena: enCuarentena,
      coincidencia_otro_prefijo_con: matchOtroPrefijo?.cliente_id || null,
    },
    ip: v.ip,
  });

  if (enCuarentena && matchOtroPrefijo) {
    programar(env, () => enviarPush(env, {
      title: 'Cliente en cuarentena por revisar',
      message: `${operador.nombre} registró "${payload.nombre}" (${payload.rif_cedula}), mismo número que "${matchOtroPrefijo.nombre}" (${matchOtroPrefijo.rif_cedula}). Quedó desactivado esperando tu revisión.`,
      tag: `cuarentena-cliente-${data?.id || Date.now()}`,
      url: '/clientes',
      roles: ROLES_CUARENTENA_ADMIN,
      cuentaId: user.id,
      excluirUsuarioId: operador.id,
      usuarioNombre: operador.nombre,
    }));
  }

  return json({
    ...data,
    en_cuarentena: enCuarentena,
    cuarentena_coincide_con: enCuarentena && matchOtroPrefijo ? {
      id: matchOtroPrefijo.cliente_id,
      nombre: matchOtroPrefijo.nombre,
      rif_cedula: matchOtroPrefijo.rif_cedula,
      vendedor: matchOtroPrefijo.vendedor_nombre || 'Sin vendedor',
    } : null,
  }, 201, request);
}

export async function handleActualizarCliente(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }

  const { id, nombre, rif_cedula, telefono, email, direccion, estado, ciudad, notas, tipo_cliente, categoria } = body;
  if (!id || !isValidUuid(id)) return jsonError('ID inválido', 400, request);
  if (!nombre?.trim()) return jsonError('El nombre es obligatorio', 400, request);

  const esExterno = !!operador.es_externo;

  // OP-2026-113 Fase 6: un cliente viejo con tipo y documento cruzados se corrige al editarlo.
  if (tipoDocumentoEstricto(env)) {
    const errTipo = errorTipoDocumento(tipo_cliente || 'natural', rif_cedula);
    if (errTipo) return jsonError(errTipo, 400, request);
  }

  // OP-2026-113 Fase 4: duplicado por RIF normalizado, excluyendo este cliente (la unicidad es de toda la
  // empresa, también para vendedores externos; el mensaje solo dice nombre del cliente y de su dueño).
  if (rif_cedula?.trim()) {
    const existente = await buscarRifExistente(env, headers, user.id, rif_cedula, id);
    if (existente) return jsonError(mensajeRifDuplicado(existente), 409, request);
  }

  const payload = {
    nombre: nombre.trim(),
    rif_cedula: rif_cedula?.trim() || null,
    telefono: telefono?.trim() || null,
    email: email?.trim() || null,
    direccion: direccion?.trim() || null,
    estado: estado?.trim() || null,
    ciudad: ciudad?.trim() || null,
    notas: notas?.trim() || null,
    tipo_cliente: tipo_cliente || 'natural',
    categoria: categoria?.trim() || null,
    actualizado_en: new Date().toISOString(),
  };

  if (tipo_cliente === 'personal') {
    // Mover un cliente a Personal lo reasigna a la cuenta de empresa (rol vendedor_sin_comision):
    // aplica la misma restricción que reasignar (solo administración/jefe/desarrollador).
    if (!['administracion', 'jefe', 'desarrollador'].includes(operador.rol)) {
      return jsonError('Solo administración, jefe o desarrollador pueden mover un cliente a Personal', 403, request);
    }
    const empRes = await fetch(`${env.SUPABASE_URL}/rest/v1/usuarios?cuenta_id=eq.${user.id}&activo=eq.true&or=(rol.eq.vendedor_sin_comision,nombre.ilike.EMPRESA)&select=id,rol&order=creado_en.asc`, { headers });
    if (empRes.ok) {
      const empUsers = await empRes.json();
      const elegido = empUsers.find(u => u.rol === 'vendedor_sin_comision') || empUsers[0];
      if (elegido) {
        payload.vendedor_id = elegido.id;
      }
    }
  }

  let updateUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${id}&cuenta_id=eq.${user.id}`;
  if (esExterno) {
    updateUrl += `&vendedor_id=eq.${operador.id}`;
  }

  const res = await fetch(updateUrl, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.text();
    if (esRifDuplicadoDeBase(err)) {
      return jsonError(mensajeRifDuplicado(await buscarRifExistente(env, headers, user.id, rif_cedula, id)), 409, request);
    }
    return jsonError(`Error al actualizar cliente: ${err}`, res.status, request);
  }

  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) {
    return jsonError('Cliente no encontrado o no tienes permisos para modificarlo', 404, request);
  }
  return json(data[0], 200, request);
}

export async function handleActivarCliente(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { id } = body;
  if (!id || !isValidUuid(id)) return jsonError('ID inválido', 400, request);

  const esExterno = !!operador.es_externo;

  // OP-2026-137 (G1): un cliente en cuarentena no se puede activar por el botón normal.
  let checkUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${id}&cuenta_id=eq.${user.id}&select=id,pendiente_revision_duplicado&limit=1`;
  if (esExterno) checkUrl += `&vendedor_id=eq.${operador.id}`;
  const checkRes = await fetch(checkUrl, { headers });
  if (checkRes.ok) {
    const [actual] = await checkRes.json();
    if (!actual) return jsonError('Cliente no encontrado o no tienes permisos para activarlo', 404, request);
    if (actual.pendiente_revision_duplicado) {
      return jsonError('Este cliente está en cuarentena esperando revisión. Solo Administración o Jefe pueden aprobarlo desde la bandeja "Por revisar".', 403, request);
    }
  }

  let activateUrl = `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${id}&cuenta_id=eq.${user.id}`;
  if (esExterno) {
    activateUrl += `&vendedor_id=eq.${operador.id}`;
  }

  const res = await fetch(activateUrl, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({ activo: true, actualizado_en: new Date().toISOString() }),
  });

  if (!res.ok) {
    const err = await res.text();
    return jsonError(`Error al activar cliente: ${err}`, res.status, request);
  }

  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) {
    return jsonError('Cliente no encontrado o no tienes permisos para activarlo', 404, request);
  }
  return json(data[0], 200, request);
}



export async function handleReasignarClientesBulk(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  if (reasignacionAtomicaActiva(env)) {
    let bodyAtomico;
    try { bodyAtomico = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
    return reasignarBulkAtomico(request, env, v, bodyAtomico);
  }

  // ── Solo administración, jefe y desarrollador pueden reasignar masivamente ──
  const rolesPermitidos = ['administracion', 'jefe', 'desarrollador'];
  if (!rolesPermitidos.includes(operador.rol)) {
    return jsonError('Solo administración, jefe o desarrollador pueden reasignar clientes', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }
  const { vendedorOrigenId, vendedorDestinoId, motivo } = body;
  if (!vendedorOrigenId || !vendedorDestinoId) return jsonError('Faltan campos: vendedorOrigenId, vendedorDestinoId', 400, request);
  if (!isValidUuid(vendedorOrigenId) || !isValidUuid(vendedorDestinoId)) return jsonError('IDs inválidos', 400, request);
  if (vendedorOrigenId === vendedorDestinoId) return jsonError('El origen y destino no pueden ser el mismo usuario', 400, request);
  const motivoFinal = (motivo || '').trim() || 'Reasignación masiva';

  try {
    // 1. Validar vendedor destino
    const vRes = await fetch(`${env.SUPABASE_URL}/rest/v1/usuarios?id=eq.${vendedorDestinoId}&activo=eq.true&select=id,nombre`, { headers });
    const [vendDest] = await vRes.json();
    if (!vendDest) return jsonError('Vendedor destino no encontrado o inactivo', 400, request);

    // 2. Obtener todos los clientes del origen (solo de este tenant)
    const cRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?vendedor_id=eq.${vendedorOrigenId}&cuenta_id=eq.${user.id}&select=id,nombre,vendedor_id`, { headers });
    const clientes = await cRes.json();
    if (!Array.isArray(clientes) || clientes.length === 0) return json({ ok: true, reasignados: 0, mensaje: 'Este vendedor no tiene clientes' }, 200, request);

    const ahora = new Date().toISOString();

    // 3. Actualizar todos los clientes en bulk (solo de este tenant)
    await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?vendedor_id=eq.${vendedorOrigenId}&cuenta_id=eq.${user.id}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        vendedor_id: vendedorDestinoId,
        ultima_reasig_por: user.operator_id,
        ultima_reasig_motivo: motivoFinal,
        ultima_reasig_en: ahora,
        actualizado_en: ahora,
      }),
    });

    // 3.5. Reasignar masivamente comisiones no pagadas de los clientes al nuevo vendedor
    const clientIds = clientes.map(c => c.id);
    if (clientIds.length > 0) {
      const dRes = await fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?cliente_id=in.(${clientIds.join(',')})&select=id`, { headers });
      if (dRes.ok) {
        const despachos = await dRes.json();
        const despIds = despachos.map(d => d.id);
        if (despIds.length > 0) {
          const comsRes = await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?despachoid=in.(${despIds.join(',')})&estado=in.(pendiente,cta_cobrar)&select=id`, { headers });
          if (comsRes.ok) {
            const coms = await comsRes.json();
            const comIds = coms.map(c => c.id);

            if (comIds.length > 0) {
              // Actualizar vendedor en comisiones
              await fetch(`${env.SUPABASE_URL}/rest/v1/comisiones?id=in.(${comIds.join(',')})`, {
                method: 'PATCH',
                headers: { ...headers, Prefer: 'return=minimal' },
                body: JSON.stringify({
                  vendedorid: vendedorDestinoId,
                  actualizadoen: ahora
                })
              });

              // Actualizar vendedor en liberaciones correspondientes
              await fetch(`${env.SUPABASE_URL}/rest/v1/comision_liberaciones?comision_id=in.(${comIds.join(',')})`, {
                method: 'PATCH',
                headers: { ...headers, Prefer: 'return=minimal' },
                body: JSON.stringify({
                  vendedor_id: vendedorDestinoId
                })
              });
            }
          }
        }
      }
    }

    // 4. Registrar en reasignaciones_clientes (una por cliente)
    const registros = clientes.map(c => ({
      cliente_id: c.id,
      vendedor_origen: vendedorOrigenId,
      vendedor_destino: vendedorDestinoId,
      supervisor_id: user.operator_id,
      motivo: motivoFinal,
    }));
    await fetch(`${env.SUPABASE_URL}/rest/v1/reasignaciones_clientes`, {
      method: 'POST', headers,
      body: JSON.stringify(registros),
    });

    // 5. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'REASIGNACION', accion: 'REASIGNAR_CLIENTES_BULK',
      descripcion: `${clientes.length} clientes reasignados de vendedor ${vendedorOrigenId} a ${vendDest.nombre}. Motivo: ${motivoFinal}`,
      entidadTipo: 'usuario', entidadId: vendedorOrigenId,
      meta: { vendedor_origen: vendedorOrigenId, vendedor_destino: vendedorDestinoId, total: clientes.length, motivo: motivoFinal }, ip,
    });

    return json({ ok: true, reasignados: clientes.length }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al reasignar clientes', 500, request);
  }
}

// ─── LÓGICA DE PRÉSTAMO DE ARTÍCULOS ─────────────────────────────────────────

// Helper local para sincronizar saldo pendiente del cliente (importado de cxcUtils.js)

// Endpoint para consultar préstamos
export async function handleGetPrestamosCliente(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { headers } = v;

  const url = new URL(request.url);
  const clienteId = url.searchParams.get('clienteId');
  if (!clienteId || !isValidUuid(clienteId)) {
    return jsonError('clienteId inválido', 400, request);
  }

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cliente_prestamos?cliente_id=eq.${clienteId}&select=*,producto:productos(codigo,nombre,unidad,precio_usd),despacho:notas_despacho(numero)&order=creado_en.desc`,
      { headers }
    );
    if (!res.ok) {
      const err = await res.text();
      return jsonError(`Error al consultar préstamos: ${err}`, res.status, request);
    }
    const data = await res.json();
    return new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) }
    });
  } catch (e) {
    return jsonError(e.message || 'Error en consulta de préstamos', 500, request);
  }
}

// Endpoint para devolver préstamo físico
export async function handleDevolverPrestamo(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  // Permitido únicamente para administración (administracion, jefe, desarrollador)
  const rolesAbil = ['administracion', 'jefe', 'desarrollador'];
  if (!rolesAbil.includes(operador.rol)) {
    return jsonError('No tienes permisos para registrar devoluciones de préstamo', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }

  const { prestamoId, cantidad } = body || {};
  const idempotencyKey = resolverIdempotencyKey(request, body);
  const cant = Number(cantidad);
  if (!isValidUuid(prestamoId)) return jsonError('prestamoId inválido', 400, request);
  if (!Number.isFinite(cant) || cant <= 0) return jsonError('Cantidad a devolver inválida', 400, request);
  if (!isValidUuid(idempotencyKey)) return jsonError('Idempotency-Key inválida', 400, request);

  try {
    // 1. Obtener registro de préstamo actual
    const lpRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cliente_prestamos?id=eq.${prestamoId}&select=*,producto:productos(id,nombre,unidad),despacho:notas_despacho(numero)`,
      { headers }
    );
    const [prestamo] = await lpRes.json();
    if (!prestamo) return jsonError('Préstamo no encontrado', 404, request);

    const tenantRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${prestamo.cliente_id}&cuenta_id=eq.${operador.cuenta_id}&select=id`,
      { headers }
    )
    if (!tenantRes.ok) return jsonError(`Error al validar el tenant del préstamo: ${await tenantRes.text()}`, 500, request)
    const [tenantClient] = await tenantRes.json()
    if (!tenantClient) return jsonError('Préstamo no encontrado', 404, request)

    const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/devolver_prestamo_inventario_atomico`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        p_cuenta_id: operador.cuenta_id,
        p_prestamo_id: prestamoId,
        p_cantidad: cant,
        p_usuario_id: user.operator_id,
        p_usuario_nombre: operador.nombre,
        p_usuario_color: operador.color || null,
        p_idempotency_key: idempotencyKey,
      }),
    })
    const rpcText = await rpcRes.text()
    let result = null
    try { result = rpcText ? JSON.parse(rpcText) : null } catch { result = null }
    if (!rpcRes.ok) {
      return jsonError(`No se pudo registrar la devolución atómica: ${result?.message || rpcText || `HTTP ${rpcRes.status}`}`, 400, request)
    }
    if (!result?.ok) return jsonError('La RPC no confirmó la devolución atómica', 500, request)

    const nuevaCantDevuelta = result.cantidad_devuelta
    const nuevoEstado = result.nuevo_estado || result.nuevoEstado || 'pendiente'

    if (result.idempotent !== true) {
      // Los efectos auxiliares se ejecutan solo en la primera aplicación; un
      // replay devuelve el resultado persistido sin duplicar timeline/auditoría.
      // 4. Registrar en seguimiento_operativo
      const timelinesPayload = {
        cliente_id: prestamo.cliente_id,
        despacho_id: prestamo.despacho_id,
        usuario_id: user.operator_id,
        tipo: 'seguimiento',
      prioridad: 'informativa',
      titulo: 'Devolución de préstamo',
      contenido: `Se registraron de vuelta ${cant} ${prestamo.producto?.unidad || 'und'} de "${prestamo.producto?.nombre || 'Producto'}". Estado del préstamo: ${nuevoEstado.toUpperCase()}.`,
      imagenes: [],
      fijada: false,
      cuenta_id: operador.cuenta_id
    };
    await fetch(`${env.SUPABASE_URL}/rest/v1/seguimiento_operativo`, {
      method: 'POST',
      headers,
      body: JSON.stringify(timelinesPayload)
    });

    // 5. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: user.operator_id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'FINANZAS', accion: 'DEVOLVER_PRESTAMO',
      descripcion: `Devolución de préstamo #${prestamoId}: ${cant} und de ${prestamo.producto?.nombre}`,
      entidadTipo: 'cliente', entidadId: prestamo.cliente_id,
      meta: {
        prestamo_id: prestamoId,
        cantidad: cant,
        estado_nuevo: nuevoEstado,
        lote_id: result.lote_id,
        numero: result.numero,
        idempotency_key: idempotencyKey,
      },
      ip,
    });
    }

    return json({
      ok: true,
      nuevoEstado,
      cantidad_devuelta: nuevaCantDevuelta,
      lote_id: result.lote_id,
      numero: result.numero,
      idempotency_key: idempotencyKey,
      idempotent: result.idempotent === true,
    }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error en devolución', 500, request);
  }
}

// OP-2026-095/097: la facturación de préstamos queda apagada por defecto en producción hasta
// confirmar con el cliente cómo desean registrarla. Dejar visible/activo solo "Devolver".
export const FACTURACION_PRESTAMOS_HABILITADA = false;

// Endpoint para facturar préstamo (convertir a venta con saldo en cuentas por cobrar)
export async function handleFacturarPrestamo(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const habilitada = FACTURACION_PRESTAMOS_HABILITADA || env?.FACTURACION_PRESTAMOS_HABILITADA === 'true';
  if (!habilitada) {
    return jsonError('La facturación de préstamos está temporalmente deshabilitada. Por ahora solo está disponible la devolución física.', 403, request);
  }
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { operador, headers, ip } = v;

  // Permitido para administración, jefes y desarrolladores
  const rolesAbil = ['administracion', 'jefe', 'desarrollador'];
  if (!rolesAbil.includes(operador.rol)) {
    return jsonError('Solo administración o jefes pueden facturar préstamos', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }

  const { prestamoId, cantidad } = body;
  const cant = Number(cantidad);
  if (!prestamoId || !isValidUuid(prestamoId)) return jsonError('prestamoId inválido', 400, request);
  if (isNaN(cant) || cant <= 0) return jsonError('Cantidad a facturar inválida', 400, request);

  try {
    // 1. Obtener registro de préstamo actual
    const lpRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/cliente_prestamos?id=eq.${prestamoId}&select=*,producto:productos(id,precio_usd,nombre,unidad),despacho:notas_despacho(numero)`,
      { headers }
    );
    const [prestamo] = await lpRes.json();
    if (!prestamo) return jsonError('Préstamo no encontrado', 404, request);

    const cantPrestada = Number(prestamo.cantidad_prestada);
    const cantDevuelta = Number(prestamo.cantidad_devuelta || 0);
    const cantFacturadaActual = Number(prestamo.cantidad_facturada || 0);
    const restante = Math.max(0, cantPrestada - cantDevuelta - cantFacturadaActual);

    if (cant > restante + 0.0001) {
      return jsonError(`La cantidad ingresada (${cant}) supera el saldo pendiente del préstamo (${restante})`, 400, request);
    }

    const nuevaCantFacturada = cantFacturadaActual + cant;
    let nuevoEstado = 'pendiente';
    if (cantDevuelta + nuevaCantFacturada >= cantPrestada - 0.0001) {
      nuevoEstado = 'facturado';
    }

    const precioUnitario = Number(prestamo.producto?.precio_usd || 0);
    const totalCargo = Math.round((cant * precioUnitario) * 100) / 100;

    if (totalCargo <= 0) {
      return jsonError('El costo del artículo es cero. No se puede facturar un préstamo sin valor de referencia.', 400, request);
    }

    // 2. Obtener saldo pendiente actual del cliente
    const cliRes = await fetch(`${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${prestamo.cliente_id}&select=saldo_pendiente`, { headers });
    const [cliente] = await cliRes.json();
    const saldoActual = Number(cliente?.saldo_pendiente || 0);
    const nuevoSaldo = saldoActual + totalCargo;

    // 3. Crear cargo en Cuentas por Cobrar (CxC)
    const despachoNum = prestamo.despacho?.numero ? `DES-${String(prestamo.despacho.numero).padStart(5, '0')}` : 'Préstamo';
    const cargoBody = {
      cliente_id: prestamo.cliente_id,
      despacho_id: prestamo.despacho_id,
      tipo: 'cargo',
      monto_usd: totalCargo,
      saldo_usd: nuevoSaldo,
      descripcion: `Facturación de préstamo de ${cant} und ${prestamo.producto?.nombre || 'Producto'} (Orig: ${despachoNum})`,
      registrado_por: operador.id
    };
    const cxcPost = await fetch(`${env.SUPABASE_URL}/rest/v1/cuentas_por_cobrar`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(cargoBody)
    });
    if (!cxcPost.ok) {
      const err = await cxcPost.text();
      return jsonError(`Error al crear cargo de cuentas por cobrar: ${err}`, 500, request);
    }

    // 4. Actualizar préstamo a facturado
    const patchLp = await fetch(`${env.SUPABASE_URL}/rest/v1/cliente_prestamos?id=eq.${prestamoId}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        cantidad_facturada: nuevaCantFacturada,
        estado: nuevoEstado
      })
    });
    if (!patchLp.ok) {
      const err = await patchLp.text();
      return jsonError(`Error al actualizar préstamo: ${err}`, 500, request);
    }

    // 5. Sincronizar saldo de clientes
    await recalcularSaldoPendienteCliente(prestamo.cliente_id, env, headers);

    // 6. Registrar en seguimiento_operativo
    const timelinesPayload = {
      cliente_id: prestamo.cliente_id,
      despacho_id: prestamo.despacho_id,
      usuario_id: operador.id,
      tipo: 'seguimiento',
      prioridad: 'informativa',
      titulo: 'Conversión de préstamo a venta',
      contenido: `Se facturaron y cargaron a cuenta ${cant} ${prestamo.producto?.unidad || 'und'} de "${prestamo.producto?.nombre || 'Producto'}" por un total de $${totalCargo.toFixed(2)} USD.`,
      imagenes: [],
      fijada: false,
      cuenta_id: operador.cuenta_id
    };
    await fetch(`${env.SUPABASE_URL}/rest/v1/seguimiento_operativo`, {
      method: 'POST',
      headers,
      body: JSON.stringify(timelinesPayload)
    });

    // 7. Auditoría
    await registrarAuditoria(env, headers, {
      usuarioId: operador.id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'FINANZAS', accion: 'FACTURAR_PRESTAMO',
      descripcion: `Facturación de préstamo #${prestamoId}: ${cant} und de ${prestamo.producto?.nombre} por $${totalCargo}`,
      entidadTipo: 'cliente', entidadId: prestamo.cliente_id,
      meta: { prestamo_id: prestamoId, cantidad: cant, monto: totalCargo, estado_nuevo: nuevoEstado }, ip
    });

    return json({ ok: true, nuevoEstado, cantidad_facturada: nuevaCantFacturada, cargo: totalCargo }, 200, request);
  } catch (e) {
    return jsonError(e.message || 'Error al facturar préstamo', 500, request);
  }
}


// ─── OP-2026-137: Bandeja de clientes en cuarentena (solo Administración y Jefe) ─
export async function handleListarCuarentenaClientes(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers } = v;

  if (!ROLES_CUARENTENA_ADMIN.includes(operador.rol)) {
    return jsonError('Solo Administración o Jefe pueden ver la bandeja de clientes en cuarentena', 403, request);
  }

  const pendUrl =
    `${env.SUPABASE_URL}/rest/v1/clientes` +
    `?cuenta_id=eq.${user.id}&pendiente_revision_duplicado=eq.true` +
    `&order=creado_en.desc` +
    `&select=id,codigo_cliente,nombre,rif_cedula,telefono,email,direccion,ciudad,estado,tipo_cliente,activo,creado_en,creado_por,creado_por_nombre,posible_duplicado_de,revision_duplicado_motivo,vendedor_id,vendedor:usuarios!clientes_vendedor_id_fkey(id,nombre,rol,color)`;

  const pendRes = await fetch(pendUrl, { headers });
  if (!pendRes.ok) {
    const err = await pendRes.text();
    return jsonError(`No se pudo cargar la bandeja de revisión: ${err.slice(0, 200)}`, pendRes.status, request);
  }

  const pendientes = await pendRes.json();
  if (!Array.isArray(pendientes) || pendientes.length === 0) {
    return json({ total: 0, items: [] }, 200, request);
  }

  const refIds = [...new Set(pendientes.map(p => p.posible_duplicado_de).filter(isValidUuid))];
  const existentesPorId = new Map();

  if (refIds.length > 0) {
    const inIds = refIds.map(encodeURIComponent).join(',');
    const refUrl =
      `${env.SUPABASE_URL}/rest/v1/clientes` +
      `?cuenta_id=eq.${user.id}&id=in.(${inIds})` +
      `&select=id,codigo_cliente,nombre,rif_cedula,telefono,email,ciudad,estado,tipo_cliente,activo,saldo_pendiente,creado_en,creado_por,creado_por_nombre,vendedor_id,vendedor:usuarios!clientes_vendedor_id_fkey(id,nombre,rol,color)`;
    const despUrl = `${env.SUPABASE_URL}/rest/v1/notas_despacho?cuenta_id=eq.${user.id}&cliente_id=in.(${inIds})&select=cliente_id`;
    const cotUrl = `${env.SUPABASE_URL}/rest/v1/cotizaciones?cuenta_id=eq.${user.id}&cliente_id=in.(${inIds})&select=cliente_id`;

    const [refRes, despRes, cotRes] = await Promise.all([
      fetch(refUrl, { headers }),
      fetch(despUrl, { headers }).catch(() => null),
      fetch(cotUrl, { headers }).catch(() => null),
    ]);

    const despPorCliente = new Map();
    if (despRes?.ok) {
      const filas = await despRes.json();
      if (Array.isArray(filas)) {
        for (const f of filas) despPorCliente.set(f.cliente_id, (despPorCliente.get(f.cliente_id) || 0) + 1);
      }
    }
    const cotPorCliente = new Map();
    if (cotRes?.ok) {
      const filas = await cotRes.json();
      if (Array.isArray(filas)) {
        for (const f of filas) cotPorCliente.set(f.cliente_id, (cotPorCliente.get(f.cliente_id) || 0) + 1);
      }
    }

    if (refRes.ok) {
      const refs = await refRes.json();
      if (Array.isArray(refs)) {
        for (const r of refs) {
          existentesPorId.set(r.id, {
            ...r,
            total_despachos: despPorCliente.get(r.id) || 0,
            total_cotizaciones: cotPorCliente.get(r.id) || 0,
          });
        }
      }
    }
  }

  const items = pendientes.map(nuevo => ({
    nuevo,
    existente: nuevo.posible_duplicado_de ? (existentesPorId.get(nuevo.posible_duplicado_de) || null) : null,
  }));

  return json({ total: items.length, items }, 200, request);
}

export async function handleResolverCuarentenaCliente(request, env) {
  if (!isSameOriginRequest(request)) return jsonError('Origen de la petición no permitido', 403, request);
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { user, operador, headers, ip } = v;

  if (!ROLES_CUARENTENA_ADMIN.includes(operador.rol)) {
    return jsonError('Solo Administración o Jefe pueden aprobar o descartar clientes en cuarentena', 403, request);
  }

  let body;
  try { body = await request.json(); } catch { return jsonError('Body inválido', 400, request); }

  const { clienteId, accion, motivo } = body || {};
  if (!clienteId || !isValidUuid(clienteId)) return jsonError('ID de cliente inválido', 400, request);
  if (accion !== 'aprobar' && accion !== 'descartar') {
    return jsonError('Acción inválida (usa "aprobar" o "descartar")', 400, request);
  }
  const motivoLimpio = typeof motivo === 'string' ? motivo.trim().slice(0, 300) : '';

  const cRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}&cuenta_id=eq.${user.id}&pendiente_revision_duplicado=eq.true&select=id,nombre,rif_cedula,telefono,saldo_pendiente,creado_por,creado_por_nombre,posible_duplicado_de,revision_duplicado_motivo&limit=1`,
    { headers }
  );
  if (!cRes.ok) return jsonError('Error al consultar el cliente en cuarentena', cRes.status, request);
  const [cliente] = await cRes.json();
  if (!cliente) {
    return jsonError('Cliente en cuarentena no encontrado o ya fue revisado', 404, request);
  }

  if (accion === 'aprobar') {
    const patchRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}&cuenta_id=eq.${user.id}&pendiente_revision_duplicado=eq.true`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          activo: true,
          pendiente_revision_duplicado: false,
          revision_duplicado_motivo: null,
          posible_duplicado_de: null,
          actualizado_en: new Date().toISOString(),
        }),
      }
    );
    if (!patchRes.ok) {
      const err = await patchRes.text();
      return jsonError(`No se pudo aprobar el cliente: ${err.slice(0, 200)}`, patchRes.status, request);
    }
    const [updated] = await patchRes.json();

    await registrarAuditoria(env, headers, {
      usuarioId: operador.id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
      categoria: 'CLIENTE', accion: 'APROBAR_CLIENTE_CUARENTENA',
      descripcion: `Aprobó y activó cliente "${cliente.nombre}" (${cliente.rif_cedula || 'sin doc.'}) que estaba en cuarentena`,
      entidadTipo: 'cliente', entidadId: clienteId,
      meta: {
        nombre: cliente.nombre,
        rif_cedula: cliente.rif_cedula,
        creado_por: cliente.creado_por,
        creado_por_nombre: cliente.creado_por_nombre,
        posible_duplicado_de: cliente.posible_duplicado_de,
        motivo: motivoLimpio || null,
      },
      ip,
    });

    if (cliente.creado_por && cliente.creado_por !== operador.id) {
      programar(env, () => enviarPush(env, {
        title: 'Cliente aprobado',
        message: `${operador.nombre} aprobó tu cliente "${cliente.nombre}" (${cliente.rif_cedula || 'sin doc.'}). Ya está activo para cotizar y despachar.`,
        tag: `cuarentena-resuelta-${clienteId}`,
        url: '/clientes',
        userId: cliente.creado_por,
        usuarioNombre: operador.nombre,
      }));
    }

    return json({ ok: true, accion: 'aprobado', cliente: updated }, 200, request);
  }

  // accion === 'descartar' — G3: verificar que no tenga movimientos ni deudas antes de eliminar
  if (Number(cliente.saldo_pendiente || 0) > 0) {
    return jsonError('No se puede descartar: el cliente tiene saldo pendiente.', 409, request);
  }
  const [cotRes, ndRes] = await Promise.all([
    fetch(`${env.SUPABASE_URL}/rest/v1/cotizaciones?cliente_id=eq.${clienteId}&select=id&limit=1`, { headers }),
    fetch(`${env.SUPABASE_URL}/rest/v1/notas_despacho?cliente_id=eq.${clienteId}&select=id&limit=1`, { headers }),
  ]);
  const cots = cotRes.ok ? await cotRes.json() : [];
  const nds = ndRes.ok ? await ndRes.json() : [];
  if ((Array.isArray(cots) && cots.length > 0) || (Array.isArray(nds) && nds.length > 0)) {
    return jsonError('No se puede descartar: el cliente ya tiene cotizaciones o despachos asociados.', 409, request);
  }

  const delRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/clientes?id=eq.${clienteId}&cuenta_id=eq.${user.id}&pendiente_revision_duplicado=eq.true`,
    { method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' } }
  );
  if (!delRes.ok && delRes.status !== 204) {
    const err = await delRes.text();
    return jsonError(`No se pudo descartar el cliente: ${err.slice(0, 200)}`, delRes.status, request);
  }

  await registrarAuditoria(env, headers, {
    usuarioId: operador.id, usuarioNombre: operador.nombre, usuarioRol: operador.rol,
    categoria: 'CLIENTE', accion: 'DESCARTAR_CLIENTE_CUARENTENA',
    descripcion: `Descartó y eliminó cliente en cuarentena "${cliente.nombre}" (${cliente.rif_cedula || 'sin doc.'}) por duplicado${motivoLimpio ? `. Nota: ${motivoLimpio}` : ''}`,
    entidadTipo: 'cliente', entidadId: clienteId,
    meta: {
      nombre: cliente.nombre,
      rif_cedula: cliente.rif_cedula,
      telefono: cliente.telefono,
      creado_por: cliente.creado_por,
      creado_por_nombre: cliente.creado_por_nombre,
      posible_duplicado_de: cliente.posible_duplicado_de,
      motivo: motivoLimpio || null,
    },
    ip,
  });

  if (cliente.creado_por && cliente.creado_por !== operador.id) {
    programar(env, () => enviarPush(env, {
      title: 'Cliente descartado por duplicado',
      message: `${operador.nombre} descartó "${cliente.nombre}" (${cliente.rif_cedula || 'sin doc.'}) porque ya existe en el sistema.${motivoLimpio ? ` Nota: ${motivoLimpio}` : ''}`,
      tag: `cuarentena-resuelta-${clienteId}`,
      url: '/clientes',
      userId: cliente.creado_por,
      usuarioNombre: operador.nombre,
    }));
  }

  return json({ ok: true, accion: 'descartado', nombre: cliente.nombre }, 200, request);
}


/** GET /api/clientes/cuarentena/avisos — decisiones recientes de cuarentena para el creador del cliente. */
export async function handleAvisosCuarentenaVendedor(request, env) {
  const v = await validateOperator(request, env);
  if (v.error) return v.error;
  const { operador, headers } = v;

  const desde = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  // OP-2026-144: la tabla `auditoria` usa columna `ts` (no `creado_en`).
  // Se conserva `creado_en: r.ts` en la respuesta JSON para mantener compatibilidad con la pantalla.
  const url =
    `${env.SUPABASE_URL}/rest/v1/auditoria` +
    `?accion=in.(APROBAR_CLIENTE_CUARENTENA,DESCARTAR_CLIENTE_CUARENTENA)` +
    `&meta->>creado_por=eq.${encodeURIComponent(operador.id)}` +
    `&ts=gte.${encodeURIComponent(desde)}` +
    `&order=ts.desc&limit=15` +
    `&select=id,accion,usuario_nombre,descripcion,meta,ts`;

  const res = await fetch(url, { headers });
  if (!res.ok) return json({ avisos: [] }, 200, request);
  const filas = await res.json();
  const avisos = Array.isArray(filas)
    ? filas.map(r => ({
        id: r.id,
        accion: r.accion === 'APROBAR_CLIENTE_CUARENTENA' ? 'aprobado' : 'descartado',
        decidido_por: r.usuario_nombre || 'Administración',
        cliente_nombre: r.meta?.nombre || 'Cliente',
        rif_cedula: r.meta?.rif_cedula || null,
        motivo: r.meta?.motivo || null,
        descripcion: r.descripcion || '',
        creado_en: r.ts ?? null,
      }))
    : [];
  return json({ avisos }, 200, request);
}
