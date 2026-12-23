# Plan OP-2026-151 — Sesión tolerante a reloj desfasado (con arnés y guardarraíles)

## En resumen

- **Qué resuelve:** evita que una PC o teléfono con el reloj adelantado o atrasado (como la laptop de Gabi en `23:43` a las `12:25 p. m.`) corte la sesión de 12 horas antes de tiempo y bloquee la carga o descarga de reportes.
- **Cómo se hace (cero deuda técnica):** el servidor envía su hora oficial (`serverNow`) junto con la sesión; el navegador calcula una sola vez la diferencia (`clockOffsetMs`) y mide las 12 horas contra el reloj del servidor, **no** contra el reloj de Windows.
- **Cambios en base de datos:** **Ninguno** (0 migraciones, 0 impacto en ventas, comisiones, CxC o PDFs).

---

## Guardarraíles aplicados

1. **Compatibilidad hacia atrás:** sesiones guardadas sin `serverNow` / `clockOffsetMs` usan `0` automáticamente.
2. **Tope de desfase (`±48 h`):** cubre errores de AM/PM, zona horaria o ±1 día, y rechaza relojes corruptos o manipulados.
3. **Tope de vida útil (`12 h + 5 min`):** el cliente nunca acepta una sesión con vigencia mayor al TTL real del servidor.
4. **Autoridad 100 % en el servidor:** PostgreSQL (`operator_sessions.expires_at > now()`) y el Worker siguen validando con el reloj de la nube.
5. **Limpieza total al cambiar de usuario:** `clockOffsetMs` se borra junto con la sesión al salir o cambiar de PIN.

---

## Archivos del cambio

- `api/lib/operatorSession.js` (`issueOperatorSession` incluye `serverNow`).
- `src/services/operatorSession.js` (cálculo y validación única con `MAX_CLOCK_SKEW_MS` y `MAX_REMAINING_MS`).
- `src/utils/__tests__/operatorSessionClockOp151.test.js` (arnés de 7 escenarios).
