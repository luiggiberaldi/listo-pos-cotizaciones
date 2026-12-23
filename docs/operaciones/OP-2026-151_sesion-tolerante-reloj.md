# OP-2026-151 — Sesión de operador tolerante a reloj desfasado (con guardarraíles y arnés)

**Fecha:** 2026-12-23 · **Estado:** ✅ **Publicado en producción el 2026-12-23** (0 migraciones) · **Rama:** `fix/op-151-sesion-tolerante-reloj` · **Solicitud / commit:** [#158](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/158)

## En resumen

- **Qué se hizo:** el servidor ahora envía su hora oficial (`serverNow`) al crear la sesión del PIN y el navegador calcula la diferencia contra el reloj local (`clockOffsetMs`), validando las 12 horas con el reloj del servidor y 5 guardarraíles estrictos (compatibilidad hacia atrás, tope `±48 h`, tope de vida útil `12 h + 5 min`, autoridad 100 % en la nube y limpieza al cambiar de operador).
- **Qué significa para el negocio:** si una laptop o PC de oficina tiene la hora de Windows desfasada (como el caso diagnosticado en la laptop de Gabi en `23:43` a mediodía), la sesión ya no se cae antes de tiempo ni bloquea la carga o descarga de reportes.
- **Estado y siguiente paso:** probado con el arnés de 7 escenarios (`operatorSessionClockOp151.test.js`) y compilación de producción; publicado en producción el 2026-12-23 (0 migraciones). Ver [plan completo](../plans/OP-2026-151_plan-sesion-tolerante-reloj.md).

---

## 1. Qué cambió para el negocio

- Al ingresar con PIN, el navegador sincroniza automáticamente la duración de la sesión contra el reloj oficial del servidor en la nube.
- Si una PC tiene la hora adelantada o atrasada (hasta ±48 h), la sesión sigue durando exactamente sus 12 horas reales y nunca bloquea los reportes por un error de AM/PM o de reloj de Windows.
- La seguridad sigue intacta: el servidor y la base de datos siguen siendo la única autoridad para validar o revocar sesiones.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** `operatorSessionClockOp151.test.js` (`7/7`), `auditFase0Op109.test.js` (`4/4`), `auditoriaCoberturaOp110.test.js` (`4/4`) y compilación de producción (`vite build` + PWA, 84 archivos precacheados) en verde.
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario (12:00 a. m.), Probador nocturno (1:00 a. m.) y Auditor de saldos (2:00 a. m.):** sin impacto negativo.
  - **Pruebas automáticas (`vitest`):** ampliadas con `src/utils/__tests__/operatorSessionClockOp151.test.js` (`7` escenarios).

---

## 3. Detalle técnico (referencia para la IA)

- `api/lib/operatorSession.js`: `issueOperatorSession` devuelve `{ token, id, expiresAt, serverNow }`.
- `src/services/operatorSession.js`: constantes `MAX_CLOCK_SKEW_MS` (48 h) y `MAX_REMAINING_MS` (12 h + 5 min) con helpers `calcularClockOffsetMs`, `remainingSessionMs` e `isSessionAlive` usados en `setOperatorSession`, `parseStoredSession`, `getOperatorSession` y `scheduleExpiryTimer`.
- `src/utils/__tests__/operatorSessionClockOp151.test.js`: 7 pruebas con reloj simulado (`vi.useFakeTimers()`).
