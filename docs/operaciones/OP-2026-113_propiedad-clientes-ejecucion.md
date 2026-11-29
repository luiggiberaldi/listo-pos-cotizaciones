# OP-2026-113 — Propiedad del cliente: ejecución en staging (Fases 0, 1 y 2)

**Fecha:** 2026-11-28 · **Plan:** [OP-2026-113 plan](../plans/OP-2026-113_plan-propiedad-clientes-staging.md) · **Estado:** ✅ Fases 0–2 aplicadas y probadas en **staging**. ⚠️ Falta la prueba en vivo por el servidor de staging (ver "Pendiente"). **Producción: sin tocar** (solo lecturas).

## En resumen

- **Qué cambió en staging (la copia de pruebas):**
  1. Cada cliente nuevo guarda **quién lo creó** y **quién fue su primer dueño**. Nadie puede cambiar esos datos después, ni siquiera administración. Solo una restauración de respaldo puede escribirlos.
  2. Los 1.347 clientes que ya existían tienen ahora un "dueño original" **deducido** (del primer cambio de vendedor registrado o, si no lo hay, del dueño actual). Queda marcado como *inferido*. Su "creado por" queda vacío porque ese dato no existe y **no se inventa**.
  3. **Un vendedor o supervisor ya no puede crear un cliente a nombre de otro.** Si lo intenta, el cliente queda a su propio nombre. Administración, jefe y desarrollador sí pueden asignarlo a otro vendedor al crearlo.
  4. Cada alta de cliente deja una anotación "Registró un nuevo cliente" en la bitácora de Auditoría.
- **Qué NO cambió:** ninguna comisión, ningún saldo, ningún cliente cambió de dueño. El cuadre de antes y después dio idéntico.
- **Producción:** no se tocó. La copia del servidor de producción tampoco se cambió todavía, a propósito: si se publicara antes que la migración de producción, crear clientes fallaría. Se hará junta en la Fase 9.

---

## Cifras de partida (cuadre inicial, solo lectura)

| Cifra | Staging | Producción |
|---|---:|---:|
| Clientes (total / inactivos) | 1.347 / 13 | 1.325 / 8 |
| RIF repetidos tras normalizar | 0 | 0 |
| Clientes "natural" con RIF J / "jurídico" con V o E | 137 / 2 | 128 / 2 |
| Comisiones (total / suma) | 724 / $14.454,67 | 1.845 / $24.603,71 |
| Comisiones en `generada` / con pago | 20 / 0 | 1.089 / 0 |
| Comisiones con vendedor distinto al dueño del cliente | 4 | 29 |
| Reasignaciones registradas | 36 | 54 |

Guion: `construacero-staging/scripts/cuadre-op113.mjs` (solo lectura; `--comparar` falla si cambia una cifra protegida).

## Qué se hizo, paso a paso

| Paso | Resultado |
|---|---|
| Carpeta de trabajo `construacero-op113`, rama `feat/op-113-propiedad-clientes` | ✅ |
| Respaldo de la tabla `clientes` de staging antes de la migración | ✅ `construacero-backups/op113-staging-clientes-antes-333.json` (1,1 MB, no se sube a GitHub) |
| Migración `333_staging_clientes_creado_por.sql` aplicada en staging | ✅ 1.347 clientes con dueño original `inferido`, 0 con "creado por" inventado |
| Cuadre después de la migración | ✅ ninguna cifra protegida cambió |
| Ensayo de vuelta atrás: deshacer (`333_..._rollback.sql`) → cuadre → volver a aplicar → pruebas | ✅ todo igual que al inicio |
| Contratos contra la base de staging (`verify-op113-staging.mjs`, se deshacen solos) | ✅ **9/9** |
| Pruebas del servidor (`clientesPropiedadOp113.test.js`) | ✅ **11/11** |
| Batería completa de pruebas de staging | ✅ **394/394** (49 archivos) |
| Servidor de staging publicado | ✅ versión `4a599a64-28aa-4b6a-b0d8-ae98a499fab5` |
| Prueba en vivo por el servidor de staging (`vivo-op113-staging.mjs`) | ⚠️ **Pendiente**: la contraseña de prueba de `construacero-staging/.env.e2e.local` ya no es válida |

### Las 9 comprobaciones contra la base de staging
1. Crear desde el servidor guarda "creado por" (tomado de la identidad del operador) y "dueño original" como `registro`.
2. Si el servidor manda "creado por", se respeta.
3. No se puede declarar un dueño original falso al crear.
4. Editar "creado por" o "dueño original" es **rechazado**.
5. Reasignar y editar otros datos sigue funcionando y no toca el dueño original.
6. Una restauración de respaldo sí puede escribir esas columnas.
7. Un alta hecha desde el navegador (no desde el servidor) no puede declarar "creado por".
8. La cámara de Auditoría 2.0 registra el alta.
9. Todos los clientes viejos tienen dueño original y ninguno tiene "creado por" inventado; `CREAR_CLIENTE` está en el catálogo.

## Archivos del cambio

- `construacero-staging/supabase/migrations/333_staging_clientes_creado_por.sql` + `_rollback.sql`
- `construacero-staging/api/handlers/clientes.js` (`handleCrearCliente`: Fases 1 y 2)
- `construacero-staging/api/handlers/__tests__/clientesPropiedadOp113.test.js`
- `construacero-staging/scripts/op113-sql-staging.mjs`, `cuadre-op113.mjs`, `verify-op113-staging.mjs`, `vivo-op113-staging.mjs`
- `docs/plans/OP-2026-113_plan-propiedad-clientes-staging.md`

## Impacto en probadores automáticos (regla OP-2026-105)

| Probador | ¿Afectado? | Detalle |
|---|---|---|
| Probador nocturno en staging (1:00 a. m.) | **No, por ahora** | Crea sus clientes directo en la base, no por el servidor: quedan con dueño original y sin "creado por". No edita esas columnas. **Sí le afectará la Fase 3**: su paso `reasignar_cliente` tendrá que mandar motivo de 10+ letras y decidir si mueve comisiones. |
| Verificador diario de ventas en staging (12:00 a. m.) | No | No crea clientes. |
| Auditor de saldos y comisiones en producción (2:00 a. m.) | No | Producción no cambió. |
| Pruebas automáticas (`vitest`) | Sí, ampliadas | +11 pruebas en staging. Las de producción no cambian. |
| Avisos programados del servidor | No | — |

## Notas para la Fase 9 (producción)

- La migración de producción será `323_clientes_creado_por.sql` (misma lógica; se revisará que existan los disparadores `trg_clientes_updated` y la cámara con los mismos nombres).
- El cambio de `handleCrearCliente` se copia a `api/handlers/clientes.js` **en el mismo paso** que la migración 323.
- La prueba de cobertura `auditoriaCoberturaOp110.test.js` solo lee la migración 321: al pasar `CREAR_CLIENTE` a producción habrá que hacer que lea también la 323.
- Detalle menor: cuando opera el "desarrollador virtual", "creado por" guarda su identificador especial (todo ceros), igual que ya ocurre hoy con el dueño.

## Pendiente

1. **Prueba en vivo por el servidor de staging.** Hace falta actualizar la contraseña de `construacero-staging/.env.e2e.local` (`STAGING_E2E_PASSWORD`) con la vigente y correr `node scripts/vivo-op113-staging.mjs` desde `construacero-staging`. El guion crea 2 clientes de prueba (como vendedor y como jefe), revisa la base y los borra.
2. Fases 3 a 9 del plan.
3. Fallas del programa anotadas en el registro de fallas: N45 a N49 ([REGISTRO-FALLAS-CODIGO.md](REGISTRO-FALLAS-CODIGO.md)).
