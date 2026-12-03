# OP-2026-130 — Auditoría y ampliación de colores de trabajadores (12 → 20)

**Fecha:** 2026-12-03 · **Estado:** Listo para revisión en rama `feat/op-130-colores-trabajadores` (Producción: sin tocar) · **Solicitud / commit:** —

## En resumen

- **Qué se hizo:** Se auditó la paleta de colores de trabajadores, se amplió de **12 a 20 colores** añadiendo 8 tonos nuevos bien diferenciados y legibles, se liberaron los colores que bloqueaban innecesariamente los **vendedores externos** y los **trabajadores inactivos**, y se ajustó el oscurecimiento del avatar de inicio de sesión para que los tonos profundos no se vean negros.
- **Qué significa para el negocio:** Ahora hay muchos más colores distintos para identificar vendedores y supervisores sin confundirse, se recuperan los colores retenidos por externos o usuarios desactivados, y cada cuadrito muestra su nombre al pasar el cursor.
- **Estado y siguiente paso:** Cambios aplicados y probados en la carpeta de trabajo `construacero-op130-colores` (rama `feat/op-130-colores-trabajadores`). Pendiente de autorización del usuario para abrir la solicitud de cambio y publicar.

---

## 1. Qué cambió para el negocio

- **8 colores nuevos bien diferenciados (total 20):** Se mantuvieron los 12 colores originales para no afectar a ningún trabajador actual y se agregaron 8 tonos de familias nuevas, todos con contraste alto sobre fondo blanco y separados del dorado del Jefe (`#B8860B`), del bronce de Vendedor Externo (`#D97706`) y del plateado de Administración/Logística (`#E2E8F0`):
  - Café chocolate (`#78350F`), Azul marino (`#1E3A8A`), Verde bosque (`#065F46`), Azul petróleo (`#0E7490`), Berenjena oscuro (`#581C87`), Gris carbón (`#334155`), Terracota ladrillo (`#9A3412`) y Gris piedra cálido (`#57534E`).
- **Vendedores externos ya no bloquean colores de la paleta:** Como siempre se muestran en color bronce fijo, al crear o editar un vendedor externo aparece un aviso explicando que usa bronce fijo y su color no resta opciones a los demás.
- **Trabajadores inactivos liberan su color:** Al desactivar a un trabajador, su color vuelve a quedar disponible para el equipo activo.
- **Mejor visibilidad en la pantalla de entrada:** El avatar de inicio de sesión ahora oscurece el color de forma proporcional en lugar de restar un valor fijo, manteniendo el matiz real de los tonos oscuros.
- **Nombres visibles al elegir:** Al pasar el cursor sobre cualquier cuadrito de color en Usuarios, aparece su nombre (por ejemplo, *"Café chocolate — Seleccionar"*).

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** Pruebas automáticas `vitest` (`coloresUsuariosOp130.test.js` y `documentacionOp127.test.js`) y compilación de pantalla (`npm run build`) ejecutadas en la carpeta de trabajo.
- **Respaldo previo:** No aplica (cero cambios en base de datos ni migraciones).
- **Probadores automáticos:**
  - **Verificador diario de ventas reales (`verificador-diario-staging.yml`):** Sin impacto.
  - **Probador nocturno completo (`staging-e2e-nightly.yml`):** Sin impacto.
  - **Auditor de saldos y comisiones (`auditor-saldos-main.yml`):** Sin impacto.
  - **Pruebas de código y PDFs (`vitest`):** Se añade `coloresUsuariosOp130.test.js`; las pruebas existentes no se ven afectadas.

---

## 3. Detalle técnico (referencia para la IA)

- `src/constants/coloresUsuarios.js`: Nueva fuente única de verdad con `COLORES_VENDEDOR_PALETA` (20 entradas con `hex` y `nombre`), `COLORES_VENDEDOR`, `COLOR_NOMBRES`, constantes de colores reservados (`COLOR_DORADO`, `COLOR_PLATEADO`, `COLOR_EXTERNO`), utilidades `obtenerColoresUsados`, `primerColorDisponible`, `esColorFijoPorRolOCondicion` y `calcularVariantesAvatarHex`.
- `src/views/UsuariosView.jsx`: Consume la paleta centralizada, excluye `es_externo` e inactivos de `coloresUsados`, muestra aviso de color bronce fijo para vendedores externos en `FormCrear`/`FormEditar` y añade nombres de color en los tooltips.
- `src/components/auth/LoginAvatar.jsx`: Usa `calcularVariantesAvatarHex` con escalado proporcional (`0.88`, `0.62`, `0.42`) para evitar que tonos profundos colapsen a `rgb(0,0,0)`.
- `src/utils/__tests__/coloresUsuariosOp130.test.js`: 7 pruebas unitarias cubriendo cantidad/unicidad, no colisión con reservados, contraste AA (>= 4.5:1) de los 8 colores nuevos, liberación de externos/inactivos y visibilidad de `calcularVariantesAvatarHex`.
