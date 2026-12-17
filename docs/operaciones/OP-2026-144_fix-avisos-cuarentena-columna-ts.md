# OP-2026-144 — Corrección de columna `auditoria.ts` en avisos de cuarentena para vendedores

**Fecha:** 2026-12-17 · **Estado:** ✅ **Publicado en producción el 2026-12-17** (0 migraciones) · **Rama:** `fix/op-144-avisos-cuarentena-ts` · **Solicitud / commit:** [#150](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/150)

## En resumen

- **Qué se hizo:** se corrigió la consulta de `GET /api/clientes/cuarentena/avisos` en `api/handlers/clientes.js`, que pedía `creado_en` en la tabla `auditoria` cuando la columna real de fecha se llama `ts`.
- **Qué significa para el negocio:** los vendedores vuelven a ver sus avisos cuando Administración o Jefe aprueban/descartan un cliente en cuarentena, y se eliminan los **84 errores diarios** en los registros de Supabase que ponían en rojo la sección de salud del Auditor nocturno.
- **Estado y siguiente paso:** probado con pruebas automáticas y publicado en producción el 2026-12-17 (0 cambios en base de datos).

---

## 1. Qué cambió para el negocio

- En `handleAvisosCuarentenaVendedor` (`api/handlers/clientes.js`), la consulta a `auditoria` ahora filtra, ordena y selecciona por `ts` en lugar de `creado_en`.
- La respuesta JSON hacia las pantallas conserva el campo `creado_en: r.ts` para mantener 100 % de compatibilidad con la interfaz.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** nueva prueba unitaria `api/handlers/__tests__/cuarentenaAvisosOp144.test.js` en verde + `egressAhorroOp143.test.js` (`12/12` en verde).
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Auditor de saldos y salud de Supabase (2:00 a. m.):** mejora directa — desaparecen los ~84 errores/día `column auditoria.creado_en does not exist` en `postgres_logs`.
  - **Verificador diario (12:00 a. m.) y Probador nocturno (1:00 a. m.):** sin impacto negativo.
  - **Pruebas automáticas (`vitest`):** ampliadas con `api/handlers/__tests__/cuarentenaAvisosOp144.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- `api/handlers/clientes.js`: `handleAvisosCuarentenaVendedor` cambia `&creado_en=gte...&order=creado_en.desc...&select=...,creado_en` por `&ts=gte...&order=ts.desc...&select=...,ts` y devuelve `creado_en: r.ts ?? null`.
- `api/handlers/__tests__/cuarentenaAvisosOp144.test.js`: valida URL exacta sin `creado_en` y mapeo `creado_en: r.ts`.
