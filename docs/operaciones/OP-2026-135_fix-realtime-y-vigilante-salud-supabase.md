# OP-2026-135 — Corrección de bucle de reconexión en Tiempo Real y Vigilante de Salud de Supabase

**Fecha:** 2026-12-06 · **Estado:** Publicado en producción (2026-12-06) · **Solicitud / commit:** [#140](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/140) · `e086c800`

## En resumen

- **Qué se revisó y arregló:** se auditó la tormenta de **33.715 errores** de Tiempo Real en Supabase (40.605 en total entre el sábado 5-dic 8:09 a. m. y el domingo 6-dic 8:11 a. m. hora VE). La causa fue un bucle infinito de reconexión en la pantalla (`SocketJoinRateLimitReached`) disparado tras dos tiempos agotados puntuales de conexión (`IncreaseSubscriptionConnectionPool`), agravado porque el código reintentaba cada 3 segundos fijos sin descanso ni pausa en segundo plano.
- **Qué significa para el negocio:** **no se perdió ningún dato ni falló ninguna venta, pago o ajuste de inventario** (0 errores en consultas de la app). Con el arreglo, si una computadora sufre un microcorte de internet, espera progresivamente y se reconecta sin bloquearse ni llenar de errores a Supabase. Además, el **Auditor nocturno (2:00 a. m.)** ahora vigila la salud de Supabase y avisa automáticamente si vuelve a ocurrir un pico de errores.
- **Estado y siguiente paso:** **publicado en producción el 2026-12-06** vía solicitud [#140](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/140). A partir de la próxima madrugada (2:00 a. m. VE), el Auditor nocturno incluye la vigilancia automática de salud de Supabase.

---

## 1. Qué cambió para el negocio

### A. Reconexión ordenada en las pantallas (`useRealtimeSync.js`)
1. **Espera progresiva ("respirar" antes de reintentar):** en vez de insistir cada 3 segundos fijos para siempre, ahora espera **5 s → 15 s → 30 s → 60 s** (con pequeña variación aleatoria ±20 % para que varias computadoras no reconecten todas en el mismo milisegundo).
2. **Sin reintentos duplicados al cerrar un canal viejo:** la referencia del canal anterior se limpia *antes* de cerrarlo para no disparar un reintento paralelo.
3. **Pausa en segundo plano y límite de intentos:** si la pestaña está oculta (por ejemplo, una computadora encendida toda la noche) o falla 5 veces seguidas, deja de martillar al servidor y reconecta limpiamente apenas el usuario regresa a la pestaña o vuelve internet.
4. **Menos carga al conectar:** se quitó la tabla `comisiones` de la suscripción directa de base de datos porque no está en la publicación `supabase_realtime` y ya se actualiza al instante por el canal rápido entre dispositivos.

### B. Vigilante de Salud de Supabase dentro del Auditor nocturno (2:00 a. m. VE)
- Se agregó la **Sección 4 (Salud de Supabase, últimas 24 h, solo lectura)** en `scripts/auditor-saldos-main.mjs`.
- Revisa cada madrugada los registros de **Tiempo Real**, **consultas de la app (PostgREST)**, **base de datos (Postgres)** e **inicios de sesión (Auth)**.
- Si algún servicio supera el umbral seguro (ej. > 100 bloqueos de reconexión o > 20 tiempos agotados en Tiempo Real, o > 30 errores graves en API/BD/Auth), el auditor marca **FALLO** y GitHub envía aviso automático por correo (y por webhook si está configurado).
- Si la consulta de registros falla momentáneamente, reporta una advertencia sin tumbar el control de saldos ni comisiones.

---

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:**
  - Pruebas automáticas locales (`vitest`): **156/156 archivos en verde** (`1.473` pruebas), incluyendo las 5 nuevas de `realtimeSyncOp135.test.js`, el ajuste de `realtimeSync061.test.js` y `documentacionOp127.test.js`.
  - Compilación de producción (`npm run build` + PWA): en verde.
  - **Prueba en vivo contra staging (`spupqgkdsgohxxfoxydl`):**
    1. Canal de base de datos conectado en **364 ms** con las 6 tablas exactas (`usuarios`, `configuracion_negocio`, `cotizaciones`, `notas_despacho`, `clientes`, `cuentas_por_cobrar`, sin `comisiones`).
    2. Aviso en vivo entre 2 dispositivos simultáneos recibido en **66 ms**.
    3. Cierre y reconexión limpia sin reintentos duplicados (`0` reintentos espurios).
    4. Registro de Tiempo Real en staging tras la prueba: **0 errores**.
  - Prueba en vivo del Auditor nocturno (solo lectura contra `oyfyuszgjwcepjpngclv`): detectó correctamente en 3,1 s la tormenta de las últimas 24 h (`33.935` errores de bloqueo + `31` tiempos agotados), confirmando que la alarma dispara exactamente como se esperaba.
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario en staging (12:00 a. m.):** sin impacto.
  - **Probador nocturno completo en staging (1:00 a. m.):** sin impacto.
  - **Auditor de saldos y comisiones en producción (2:00 a. m.):** **ampliado** con la Sección 4 de Salud de Supabase (solo lectura) y mensaje de webhook actualizado en `.github/workflows/auditor-saldos-main.yml`.
  - **Pruebas automáticas (`vitest`):** **ampliadas** con `src/utils/__tests__/realtimeSyncOp135.test.js` y actualización menor en `src/utils/__tests__/realtimeSync061.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- **Diagnóstico en producción (`oyfyuszgjwcepjpngclv`):**
  - 2026-12-05 12:07:50 UTC (8:07 a. m. VE): Chrome en Windows (Valencia, `38.41.50.50`) abre WebSocket `/realtime/v1/websocket`.
  - 2026-12-05 12:08:26 UTC: `IncreaseSubscriptionConnectionPool: Too many database timeouts` (2 eventos) dispara `CHANNEL_ERROR`/`TIMED_OUT`.
  - 2026-12-05 12:09:25 UTC → 2026-12-06 12:11:36 UTC: `SocketJoinRateLimitReached: Too many joins on this socket` cada ~2 s (`40.605` eventos en total; `35.284` en la ventana de 24 h; `2.779` también detectados el 3–4 dic).
  - `postgrest_logs`: 0 errores; `postgres_logs`: 3 errores menores; `auth_logs`: 1 error.
- **Archivos modificados:**
  - `src/hooks/useRealtimeSync.js`: `RECONNECT_BACKOFF_MS`, `MAX_RECONNECT_ATTEMPTS`, `computeReconnectDelay`, `teardownChannel`, pausa por `visibilityState === 'hidden'`, reanudación en `visibilitychange` y `online`, reset en `SUBSCRIBED`, retiro de `comisiones` de `TABLAS_LAZY`.
  - `src/utils/__tests__/realtimeSyncOp135.test.js`: pruebas unitarias de la política de reconexión.
  - `src/utils/__tests__/realtimeSync061.test.js`: expectativa de `TABLAS_LAZY` actualizada (`['usuarios']`).
  - `scripts/auditor-saldos-main.mjs`: función `consultarSaludSupabase()` sobre `/v1/projects/{ref}/analytics/endpoints/logs` (ventana 23 h 55 m) y `UMBRALES_SALUD`.
  - `.github/workflows/auditor-saldos-main.yml`: texto de alerta webhook ampliado a salud de Supabase.
  - `docs/operaciones/OP-2026-135_fix-realtime-y-vigilante-salud-supabase.md`, `docs/operaciones/REGISTRO.md`, `docs/ESTADO-ACTUAL.md`.
