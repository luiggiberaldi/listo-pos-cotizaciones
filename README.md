# Construacero Carabobo

Sistema de gestión para la empresa: cotizaciones, despachos (salidas de mercancía), inventario, cuentas por cobrar, comisiones, transportistas y auditoría. Permite a cada persona ver y hacer solo lo que le corresponde según su rol.

**¿Por dónde empiezo?**
1. **[Memoria Viva (`ESTADO-ACTUAL.md`)](docs/ESTADO-ACTUAL.md)**: foto actual en 2 páginas de cómo funciona Construacero hoy.
2. **[Diagramas de flujos](docs/operaciones/OP-2026-126_diagrama-flujos-y-auditoria.md)** y **[Mapa del negocio](docs/operaciones/OP-2026-015_mapa-de-negocio.md)**: dibujos visuales de cada flujo y quién hace qué según su rol.
3. **[Registro maestro de casos](docs/operaciones/REGISTRO.md)**: índice rápido y numerado de todo lo que se ha hecho, arreglado o revisado. El **diagrama completo de cada flujo** está en [OP-2026-126](docs/operaciones/OP-2026-126_diagrama-flujos-y-auditoria.md).

## Stack

- **React 19** + **Vite**: pantalla (frontend)
- **Tailwind CSS**: estilos
- **Zustand**: memoria de la sesión (quién entró y con qué rol)
- **TanStack Query**: consultas al servidor
- **Supabase**: base de datos (PostgreSQL), inicio de sesión y permisos por fila
- **Cloudflare Worker**: servidor que hace la lógica de negocio (carpeta `api/`)
- **jsPDF**: generación de PDFs (notas de entrega, órdenes de despacho)

## Roles

Cada persona entra con un rol. El rol define qué puede ver y hacer. La lista oficial está en `src/utils/dashboardAccess.js`.

| Rol (nombre en el sistema) | Qué puede hacer, en general |
|---|---|
| `jefe` | Ve toda la empresa: ventas, comisiones, equipo y auditoría |
| `administracion` | Aprueba despachos, maneja cobros, cuentas por cobrar e inventario |
| `supervisor` | Ve sus propias ventas y las de su equipo |
| `vendedor` | Sus propios clientes y cotizaciones; gana comisión. Puede editar productos y cantidades de **sus** despachos que esperan aprobación (ver abajo) |
| `vendedor_sin_comision` | Ventas de empresa, sin comisión. Mismo permiso de edición de sus despachos que esperan aprobación |
| `logistica` | Ve los despachos por entregar y registra las entregas |
| `desarrollador` | Acceso técnico |

## Estructura del proyecto

```
src/
├── views/        # Pantallas completas (Ventas, Despachos, Auditoría, Reportes…)
├── components/   # Piezas reutilizables de pantalla (tarjetas, ventanas, botones)
├── hooks/        # Consultas y lógica que usan las pantallas
├── services/
│   └── pdf/      # Generación de PDFs (nota de entrega, orden de despacho)
├── utils/        # Funciones de cálculo y reglas (dinero, fechas, cobranza, permisos)
├── constants/    # Valores fijos del sistema
├── store/        # Memoria de la sesión
├── lib/          # Conexiones (por ejemplo, a Supabase)
└── modules/      # Piezas por área (auth, clientes, cotizaciones, usuarios)

api/
├── handlers/     # Respuestas del servidor (Worker) por tipo de consulta
└── lib/          # Utilidades del servidor

supabase/
└── migrations/   # Cambios de la base de datos, numerados y en orden
                  # (lista y explicación en docs/operaciones/matriz-migraciones.md)

docs/
├── operaciones/  # Casos, auditorías, informes (ver REGISTRO.md)
├── plans/        # Planes de trabajo
├── runbooks/     # Pasos para desplegar y revertir
├── decisiones/   # Decisiones de diseño (ADR)
└── incidentes/   # Fallos graves y sus causas (INC)
```

## Despliegue (Producción)

La aplicación usa dos servicios:

| Capa | Servicio | URL |
|------|----------|-----|
| **Frontend** | Vercel | `https://listo-pos-cotizaciones.vercel.app` |
| **Servidor (API)** | Cloudflare Worker | `https://listo-pos-cotizaciones.luigistorelogistics.workers.dev` |

### Cómo funciona

1. **Vercel** sirve la pantalla de la aplicación.
2. Las llamadas a `/api/*` se redirigen al **Worker** mediante las reglas de `vercel.json`.
3. El Worker verifica quién entra (Supabase), consulta la base de datos y aplica las reglas del negocio.

### Variables de entorno en Vercel

| Variable | Valor | Notas |
|----------|-------|-------|
| `VITE_SUPABASE_URL` | `https://xxx.supabase.co` | URL del proyecto Supabase |
| `VITE_SUPABASE_ANON_KEY` | `eyJ...` | Clave pública de Supabase |
| `VITE_WORKER_ORIGIN` | *(vacío o sin definir)* | **Dejar vacío** para usar las rutas de `vercel.json` |

> **Importante sobre `VITE_WORKER_ORIGIN`:** si se deja vacío, la pantalla llama a `/api/...` y Vercel lo envía al Worker. Esta es la configuración recomendada. Si se define, la pantalla llama al Worker directamente, y el Worker ya acepta las llamadas desde `*.vercel.app`.

### Cómo se publica un cambio

```bash
# Pantalla → Vercel (se publica al subir cambios a GitHub)
git push origin main

# Servidor → Cloudflare Worker (GitHub Actions, al subir cambios a main)
# Ver .github/workflows/deploy-worker.yml y docs/runbooks/deploy-produccion.md
```

Antes de publicar en producción hay que probar primero en **staging** (una copia de pruebas). Ver `docs/runbooks/deploy-staging.md`.

### vercel.json

```json
{
  "rewrites": [
    { "source": "/api/:path*", "destination": "https://listo-pos-cotizaciones.luigistorelogistics.workers.dev/api/:path*" },
    { "source": "/((?!api/).*)", "destination": "/index.html" }
  ]
}
```

La primera regla envía todas las llamadas de `/api/` al Worker. La segunda hace que las rutas de la pantalla funcionen al recargar.

El Worker usa "ubicación inteligente" (`[placement] mode = "smart"` en `wrangler.toml`): Cloudflare lo ejecuta cerca de la base de datos. Ver `docs/operaciones/OP-2026-021_velocidad-cambios-bajo-riesgo.md`.

## Configuración local

Estos pasos son para una computadora de desarrollo. **Nunca** conectar una copia local a la base de datos de producción.

```bash
# 1. Instalar dependencias
npm install

# 2. Variables de entorno
cp .env.example .env
# Editar .env con las credenciales del proyecto de PRUEBAS (staging)

# 3. Base de datos de pruebas
# Las migraciones (supabase/migrations) se aplican en orden, de la 001 en adelante.
# Ver docs/operaciones/matriz-migraciones.md antes de aplicar cualquiera.

# 4. Iniciar la pantalla y el servidor local
npm run dev
```

El servidor local (Worker) corre en `localhost:8787` (con `npm run dev:worker`).

## Cuentas por Cobrar y despachos — cambios publicados en producción (OP-2026-059)

> **Estado:** **publicados en producción el 2026-11-24** (migraciones 301 a 309 y código, solicitud #66; ver [OP-2026-059](docs/operaciones/OP-2026-059_paso-a-produccion-cxc.md)).

Cuando se publiquen, así funcionará:

- **Abonos:** se guardan en un solo paso junto con su anotación de auditoría; un doble clic o reintento no duplica; si hay un abono igual en los últimos 15 minutos se pregunta "¿Es otro pago?"; si falla, sale un aviso rojo. El abono se puede enlazar a un despacho y el detalle de formas de pago debe sumar el monto.
- **Saldo a favor** (cargar, devolver, cruzar): mismo control en un solo paso.
- **Revertir un movimiento** pasa a ser **anular con motivo** (mínimo 10 caracteres); se guarda una copia completa en el archivo de movimientos borrados, visible en la ficha del cliente.
- **Reabrir un despacho entregado** con pagos pide decidir: dejar el dinero en la cuenta o pasarlo a saldo a favor. **Anular un pendiente** con pagos anotados pide qué pasó con ese dinero (saldo a favor, otro despacho o no cobrado) y un motivo.
- **Edición profunda:** artículos y cuenta del cliente en un solo paso; si quedan pagos sin deuda, pregunta qué hacer.
- **Devoluciones:** usan el mismo reparto que la ficha (ven los pagos sueltos) y, si un abono manual ya cubría ese crédito, permiten anularlo en el mismo paso. Lo **donado** que se devuelve no da crédito, salvo autorización con motivo (administración, jefe o desarrollador).
- **"Cruce"** exige decir contra qué se cruzó.
- La ficha y el reporte de Crédito muestran los **pagos de más** que antes no se veían.

## Reportes → Por cobrar (antes "Crédito") — OP-2026-114

> **Estado:** Fases 1 y 2 **publicadas en producción el 2026-11-29** (solicitud #104). Fase 3 (una sola lista) **publicada el 2026-11-29** (solicitud #108). Plan completo en [OP-2026-114](docs/plans/OP-2026-114_plan-simplificar-reporte-cxc.md).

- La pestaña se llama **Por cobrar** y abre en **"Todas las deudas"**: todo lo que deben los clientes hoy, sin importar cuándo se hizo la deuda. Lo **cobrado** que acompaña ese modo es el de los **últimos 30 días**.
- Las fechas (**Esta semana, Este mes, Mes pasado, Personalizado**) sirven para ver qué pasó en ese período. Hoy, Ayer, Sábado y Corte viernes–jueves ya no aparecen aquí (siguen en Comisiones y Ventas).
- El resumen tiene **solo 3 números**: **Te deben** (y cuántos clientes), **Vencido** (cuántos clientes y notas; al tocarlo se abre la lista con "Solo vencidos"; avisa si alguna vence en 3 días) y **Cobrado** (últimos 30 días o las fechas elegidas). Debajo, la antigüedad en una sola barra.
- Ya **no hay recuadro "Cuadre contable"** en el resumen (OP-2026-120). Si algo no cuadra (saldo distinto al historial o pagos sin forma de pago), aparece **un aviso en rojo** con el detalle; si todo está bien, no se ve nada.
- Solo hay **dos vistas: Resumen y Clientes**. *(Fase 3)* La lista **"Clientes que deben"** sale ordenada por **lo más urgente** (vencidos primero) y tiene el botón **"Solo vencidos"**; también se puede ordenar por mayor saldo o nota más vieja. Muestra 4 datos: Cliente · Vendedor · Debe · Estado. **Al tocar un cliente** se ven sus notas por cobrar y sus pagos y notas de las fechas elegidas (antes era la pestaña Movimientos). Las antiguas pestañas *Alertas* y *Movimientos* ya no existen.
- **Proveedores ya no está aquí** *(Fase 3)*: lo que se les debe se ve en el menú **Proveedores**, que ahora muestra arriba el **Total por pagar**.
- Cada cliente tiene **un solo semáforo** según su fecha de pago: rojo *Vencido hace N días*, naranja *Vence en ≤ 3 días*, verde *al día*, gris *sin fecha de pago*. Desapareció la columna "Riesgo", que podía decir "Al día" a un cliente vencido.
- **Un solo botón PDF** con menú: Resumen o Detallado, para descargar o imprimir. En "Todas las deudas" el PDF se titula *Todas las deudas al <fecha>*.
- Palabras del negocio: *notas* (antes cargos), *pagos* (antes abonos), *Te deben* (antes CxC al cierre), *Contra entrega* (antes COD).

## Clientes: quién lo creó, repetidos y reasignar con comisiones (OP-2026-113)

> **Publicado en producción el 2026-11-29. Desde el 2026-11-30 están ENCENDIDOS la reasignación con comisiones y los avisos en modo "avisar"; el tipo de documento estricto sigue APAGADO.** Antes: publicado con los 3 interruptores apagados (solicitud #111). Ya activo: "creado por", dueño original, RIF repetido aunque se escriba distinto y botón Revisión (solo desarrollador). El resto se enciende por etapas. Guion: [OP-2026-113 Fase 9](docs/operaciones/OP-2026-113_fase9-runbook-produccion.md).

- Cada cliente nuevo guarda **quién lo creó** y su **primer dueño**; nadie puede cambiarlo después. Un vendedor no puede crear un cliente a nombre de otro (administración, jefe y desarrollador sí).
- Un RIF escrito distinto (con puntos o guiones) cuenta como **repetido**, también contra clientes inactivos.
- Tres interruptores en `wrangler.toml`, que llegan **apagados** y se encienden por etapas:
  - `REASIGNAR_MUEVE_COMISIONES`: al reasignar se pide motivo y se pregunta si pasar las comisiones sin pagar al nuevo dueño (todo o nada).
  - `CLIENTES_ANTIDUPLICADO_MODO` (`apagado` / `avisar` / `bloquear`): aviso de cliente parecido por nombre, teléfono o documento.
  - `TIPO_DOCUMENTO_ESTRICTO`: Natural (persona) solo con V/E/P; Jurídico (empresa) solo con J/G/C.
- En **Clientes**, solo el **desarrollador** ve el botón **Revisión** (decisión del dueño, 2026-11-30): comisiones a nombre de otro vendedor, posibles duplicados y datos a corregir.

## Cotizaciones: guardado, pendientes y limpieza nocturna (OP-2026-069)

> **Publicado en producción el 2026-11-24** (solicitud #72; ver [OP-2026-069](docs/operaciones/OP-2026-069_cotizaciones-que-desaparecen.md)).

- **Guardar con internet:** si el servidor tarda más de 20 segundos o falla, la pantalla avisa "No se pudo guardar" y la cotización sigue en pantalla para reintentar. Ya no se guarda a escondidas en el equipo.
- **Sin internet:** la cotización queda **PENDIENTE** en ese equipo, con el aviso de que todavía no está en el sistema. Se sube sola **como borrador** cuando hay conexión y entra con su PIN **el mismo vendedor que la hizo**; después hay que abrirla y pulsar Enviar. El aviso de pendientes (arriba en el menú) muestra cuáles hay, y descartar una pide confirmación.
- **Sin duplicados:** cada cotización nueva lleva su propia identidad desde el primer intento. Si un intento sí llegó al servidor, el reintento no crea otra.
- **Limpieza nocturna** (11:00 p. m. de Venezuela, una sola vez por noche):
  - enviada sin movimiento en **30 días** → **vencida**; borrador sin movimiento en 30 días → **anulada**. Cada una queda en la auditoría.
  - vencida, rechazada o anulada sin movimiento en **1 año** → se borra, **después de guardar una copia completa** en la auditoría. Si la copia no se guarda, no se borra.
  - Las aceptadas nunca se tocan. "Sin movimiento" cuenta desde la última modificación.

## Vendedores: editar sus despachos que esperan aprobación (OP-2026-070)

> **Publicado en producción el 2026-11-24** (solicitud #73; ver [OP-2026-070](docs/operaciones/OP-2026-070_vendedor-edita-despacho.md)).

- **Dónde:** en la ficha del despacho (botón "1 Ítem" de la tarjeta) aparece **Editar productos** si el despacho es del vendedor y está **Esperando aprobación**.
- **Qué puede cambiar:** agregar, quitar y cambiar cantidades. El precio se elige de una lista con los **precios de lista** (P1, P2 y P3 habilitados, con su recargo si es vendedor externo) o el precio que ya tenía.
- **Qué no puede:** escribir precios a mano, agregar artículos externos o préstamos, poner descuentos, elegir o cambiar pagos, ni editar despachos ajenos o ya aprobados.
- **Pagos:** si el despacho tiene un solo método de pago, su monto se ajusta solo al nuevo total (mismo método). Con pagos combinados, adelantos o saldo a favor, el vendedor no puede editar y debe pedirlo a administración.
- Lo controlan la pantalla, el servidor (`src/utils/edicionVendedorDespacho.js`) y la base de datos (`editar_despacho_profundidad`, migración 311). El supervisor sigue aprobando después.

## Acceso con PIN y tasas en el inicio (OP-2026-072)

> **Publicado en producción el 2026-11-24** (solicitud #75; ver [OP-2026-072](docs/plans/OP-2026-072_tasa-login-y-sesion-12h.md)).

- **Tasas visibles antes del PIN:** la barra superior de la pantalla de inicio muestra las mismas tasas del encabezado interno (**BCV**, **EUR**, **USDT** y tasa activa `USDT` o `Manual`) en modo solo lectura.
- **Sesión de 12 horas automática:** tras ingresar el PIN, el acceso queda guardado en el equipo durante **12 horas** (sobrevive recargas, cambios de pestaña y cierre/reapertura de la app o navegador) hasta vencer o tocar **Cerrar sesión**.
- **Validación al recargar:** cada vez que la app recarga o despierta, confirma con el servidor que el operador siga activo y su PIN no haya cambiado; si fue revocado, vuelve de inmediato a "¿Quién está operando?".
- **Salidas claras:** el menú lateral dice **Cerrar sesión** (cierra todas las pestañas y revoca el pase de 12 horas en el servidor); el botón **Salir** de la cuenta de la empresa en el login pide confirmación.

## Pantallas en teléfono y vista única en cuadrícula (OP-2026-077/079)

> **Publicado en producción el 2026-11-25** (solicitud #77, commit `fa13d0c2`; ver [OP-2026-080](docs/plans/OP-2026-080_plan-llevar-077-079-a-produccion.md)).

- **Solo cuadrícula:** **Clientes**, **Personal**, **Cotizaciones** y **Despachos** muestran siempre tarjetas; ya no existe el botón para cambiar a lista. Si un equipo tenía guardada la vista lista, pasa sola a cuadrícula (`src/utils/vistaCuadricula.js`). La **Lista de Precios en PDF** conserva su elección *Lista* / *Cuadrícula* porque es el formato del documento impreso.
- **Teléfono (360–375 px):** barras y botones de Clientes, Personal, Transportistas, Vehículos, Comisiones, Orden de Compra, Configuración, Reportes, Mis ventas y Reporte de Vendedores se acomodan en varias líneas sin salirse ni cortarse; las ventanas emergentes usan el alto real de la pantalla móvil y los botones pequeños tienen al menos 36 px para el dedo.
- **Botones flotantes en teléfono:** el **`+`** de cotización rápida aparece **solo en Inicio** (`src/components/cotizaciones/quickQuoteFabRutas.js`); el **Buzón** 💬 va abajo a la izquierda para no tapar el `+`. En computadora no hay `+` y el Buzón sigue abajo a la derecha.

## Búsquedas sin recortes en Despachos y Cotizaciones (OP-2026-025)

> **Publicado en producción el 2026-11-25** (solicitud #79, commit `eb73df7b`; ver [OP-2026-025](docs/operaciones/OP-2026-025_busqueda-sin-limites.md)).

- **Despachos:** al escribir en el buscador se traen **todos** los resultados (antes, máximo 200). El texto se busca en el servidor desde **2 letras**; con 1 sola letra se filtra lo que ya está en pantalla. Los números se buscan desde el primer dígito.
- **Cotizaciones:** si la lista de las 200 más recientes no tiene lo buscado, se busca en todo el histórico por número o por cliente, **sin tope** (antes 60 por cliente). La búsqueda por cliente envía ahora la sesión de operador (antes el servidor la rechazaba y no traía nada).
- **Sin listas a medias:** las consultas grandes van en tandas de 1000 filas, con máximo 4 consultas a la vez, y los nombres de clientes se piden en tandas de 200 (`src/services/apiBase.js`: `traerTodo`, `mapConLimite`, `lookupClientesPorIds`).
- La **lista normal** (sin escribir nada) sigue mostrando los 200 más recientes para abrir rápido.

## Documentación interna

- **[`REGISTRO.md`](docs/operaciones/REGISTRO.md)**: índice maestro de todos los casos, con número fijo (OP-2026-001 en adelante).
- **[`ARQUITECTURA.md`](docs/architecture/ARQUITECTURA.md)**: base de datos, permisos por fila, funciones y reglas de negocio.
- **[`CHANGELOG.md`](CHANGELOG.md)**: cambios publicados por versión.
- **[`ROADMAP.md`](ROADMAP.md)**: pendientes activos y mejoras futuras.
- **[`docs/runbooks/`](docs/runbooks/)**: cómo desplegar, probar en staging y revertir.
- **[`docs/decisiones/`](docs/decisiones/)**: decisiones de diseño (seguridad, secretos, finanzas).
- **[`docs/incidentes/`](docs/incidentes/)**: fallos graves y sus causas.
- **[`docs/operaciones/`](docs/operaciones/)**: casos, auditorías e informes.
- **[`BITACORA.md`](BITACORA.md)**: registro cronológico antiguo. Para casos recientes, usar `REGISTRO.md`.

**Ley de documentación:** todo cambio, error, solución o decisión se documenta en `docs/` con lenguaje claro y con un número de caso. Ver `AGENTS.md`.
