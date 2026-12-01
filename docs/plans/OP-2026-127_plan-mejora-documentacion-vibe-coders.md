# Plan de mejora de la documentación para vibe coders

**Caso:** OP-2026-127 · **Fecha:** 2026-12-01 · **Estado:** Ejecutado completo (Fases 1 a 5) en rama `docs/op-127-plan-documentacion-vibe-coders`; pendiente de publicar en `main` · **Entorno:** Solo documentación y 1 prueba de documentación (no toca código de negocio, ni staging, ni producción)

## En resumen

- **Para qué es este plan:** hacer que la documentación de Construacero sea más fácil de leer para ti (sin jerga y sin ruido) y mucho más liviana para la IA (que gaste menos "memoria de lectura" y siempre sepa cómo funciona el sistema hoy).
- **Qué NO cambia:** se conserva lo que ya funciona muy bien (los casos numerados `OP-AAAA-NNN`, la ley de documentar todo y el registro de fallas). No se borra ningún documento histórico ni se toca producción.
- **Cómo se aplica:** en **5 fases cortas e independientes**. Puedes aprobarlas todas juntas o empezar solo por las primeras.

---

## 1. Foto actual (qué encontramos el 1 de diciembre de 2026)

| Aspecto | Estado hoy | Qué significa para ti |
|---|---|---|
| Disciplina diaria | 126 casos numerados y **0 enlaces rotos** en `REGISTRO.md` | Muy buena base: casi ningún cambio se queda sin rastro |
| Peso del índice maestro | `REGISTRO.md` pesa **~70 KB** (hay filas con párrafos largos) | Cada vez que una IA abre el índice gasta mucha memoria leyendo texto viejo |
| Carpeta `docs/operaciones/` | **64 archivos antiguos** (de octubre) mezclados con los nuevos | Hace ruido visual cuando buscas un caso reciente |
| "Foto actual" del negocio | `OP-2026-126` actualizó los diagramas hoy, pero `OP-2026-015` es del 7-nov y `ARQUITECTURA.md` / `ROADMAP.md` / `matriz-entornos.md` son del 16-oct | Una IA nueva puede confundirse si lee un documento viejo creyendo que sigue vigente |
| Cabeceras al publicar | Algunos casos ya publicados siguen diciendo *"Producción: sin tocar"* arriba del todo (ej. `OP-2026-124`) | Confunde si abres el documento directo sin pasar por el Registro |

---

## 2. Plan en 5 fases

### Fase 1 — Aligerar el índice maestro (`REGISTRO.md`)
**Objetivo:** que el registro sea un índice rápido, no una enciclopedia.
- Acortar las filas largas de casos ya cerrados a **máximo 1–2 líneas** (Fecha · Qué cambió en palabras simples · Estado en pocas palabras · Solicitud · Enlace).
- Todo el detalle técnico y las cifras exactas se quedan intactas dentro del documento de cada caso (no se borra información).
- **Resultado esperado:** reducir `REGISTRO.md` de ~70 KB a ~20–25 KB (ahorro de más del 60 % cada vez que la IA lo consulta).

### Fase 2 — Ordenar los 64 archivos antiguos de octubre
**Objetivo:** limpiar la carpeta principal sin perder historia.
- Mover los 64 archivos previos al sistema numerado (`apply-*`, `verify-*`, `release17-*`, auditorías de octubre) a una subcarpeta `docs/operaciones/archivo-2026-10/`.
- Dejar un enlace visible en `REGISTRO.md` apuntando a esa carpeta.
- **No se mueven** las subcarpetas activas (`reportes-diarios/`, `velocidad-semanal/`, `OP-2026-*_scripts/`).
- Verificar que queden **0 enlaces rotos** tras moverlos.

### Fase 3 — Crear la "Memoria Viva" del sistema (`ESTADO-ACTUAL.md`)
**Objetivo:** que tú y cualquier IA nueva sepan en 2 minutos cómo funciona Construacero hoy, sin tener que leer 20 casos pasados.
- Crear un único documento corto (`docs/ESTADO-ACTUAL.md`, máximo 2 páginas) en español llano con 6 bloques:
  1. Ventas, cotizaciones y despachos
  2. Cuentas por Cobrar, abonos, sobrantes y pagos combinados
  3. Inventario, préstamos y devoluciones
  4. Comisiones y sábados designados
  5. Propiedad de clientes y Auditoría 2.0
  6. Vigilantes y probadores automáticos (horarios y qué revisa cada uno)
- Enlazarlo desde la parte superior de `README.md` junto a `REGISTRO.md` y los diagramas de `OP-2026-126`.
- Poner un aviso claro de **"Documento histórico (octubre 2026)"** arriba de `ROADMAP.md` y `matriz-entornos.md` (o actualizarlos) para que ninguna IA tome datos viejos como vigentes.
- Actualizar la cabecera de los casos recientes ya publicados que todavía dicen "sin tocar" (como `OP-2026-124`).

### Fase 4 — Plantilla simple y 3 reglas cortas en `AGENTS.md`
**Objetivo:** que la documentación nueva nazca siempre limpia, breve y en lenguaje para vibe coders.
- Crear una plantilla base (`docs/operaciones/_PLANTILLA-CASO.md`) con 5 partes claras:
  1. **Cabecera de estado real** (`En estudio` · `En pruebas (staging)` · `Publicado en producción` · `Pausado`).
  2. **En resumen** (3 puntos sin jerga).
  3. **Qué cambió para el negocio** (explicado para el dueño).
  4. **Pruebas y respaldo** (resumen corto).
  5. **Detalle técnico (solo para la IA)** al final, separado visualmente.
- Añadir 3 reglas breves a `AGENTS.md`:
  1. **Fila corta:** en `REGISTRO.md` cada fila ocupa máximo 2 líneas.
  2. **Cierre de cabecera:** cuando un caso pasa a producción, se actualiza también la línea de estado arriba del todo en su documento.
  3. **Memoria viva:** si un cambio modifica una regla importante del negocio, se actualizan 2–3 líneas en `docs/ESTADO-ACTUAL.md` en el mismo cambio.

### Fase 5 — Guardián automático de documentación (opcional)
**Objetivo:** que el propio sistema avise si a algún asistente se le olvida documentar o rompe un enlace.
- Añadir una prueba automática rápida (tarda menos de 1 segundo) que verifique antes de publicar:
  - 0 enlaces rotos dentro de `REGISTRO.md`.
  - 0 números `OP-2026-NNN` repetidos.
  - Todo archivo nuevo `OP-2026-*.md` tiene su fila en `REGISTRO.md` y su bloque `## En resumen`.

---

## 3. Impacto en probadores y vigilantes automáticos (Regla OP-2026-105)

| Probador / vigilante | ¿Se ve afectado? | Detalle |
|---|---|---|
| Verificador diario de ventas en staging (12:00 a. m. L–S) | **No** | Escribe en `docs/operaciones/reportes-diarios/`, carpeta que este plan **no toca ni mueve**. |
| Probador nocturno completo en staging (1:00 a. m.) | **No** | No depende de archivos de `docs/`. |
| Auditor de saldos y comisiones en producción (2:00 a. m.) | **No** | No depende de archivos de `docs/`. |
| Pruebas automáticas (`vitest`) | **Solo en Fase 5 (opcional)** | Si se aprueba la Fase 5, se agrega 1 prueba liviana de lectura sobre `docs/`. No modifica ninguna prueba existente. |
| Avisos programados del servidor (`wrangler.toml`) | **No** | No toca servidor ni base de datos. |

---

## 4. Herramientas y hábitos recomendados para Antigravity (memoria y ahorro de tokens)

> **¿Qué son los tokens?** Son como las "palabras o trocitos de texto" que la IA lee y escribe. Mientras más texto largo le metes en una misma conversación, más rápido se llena su mesa de trabajo, más lento responde y más cuota consume.

1. **Lo que ya tienes dentro de Antigravity (sin instalar nada):**
   - `/compact`: úsalo cuando una conversación se haga larga para resumirla y liberar memoria sin perder el hilo.
   - `/learn`: úsalo cada vez que corrijas a la IA o definas una regla nueva para que quede guardada en próximas sesiones.
   - **Un chat = una tarea:** cuando cambies de tema, abre un chat nuevo y cita solo el número de caso (ej. *"revisa OP-2026-123"*).
   - **Skills y conectores que ya tienes instalados:** `jev-gate` (recorta registros técnicos largos sin gastar tokens), `context7` (consulta documentación técnica puntual) y `notebooklm-mcp-server`.
2. **Obsidian (gratis, para leer tu documentación cómodamente):**
   - Abre directamente la carpeta `docs/` de tu proyecto (sin convertir ni mover archivos).
   - Te da buscador instantáneo, lectura limpia de tus documentos y un mapa visual de enlaces, mientras la IA sigue leyendo exactamente los mismos archivos en GitHub.
3. **NotebookLM (Google, gratis):**
   - Útil para subir el `ESTADO-ACTUAL.md`, los manuales y los diagramas (`OP-2026-126`) y hacerle preguntas sobre el negocio o explicar el sistema a personal nuevo sin gastar cuota de Antigravity.
4. **Por qué NO recomendamos instalar apps complejas de "memoria externa":**
   - Herramientas como bases de memoria externas requieren mantenimiento técnico y quedan fuera de GitHub. Para un equipo vibe coder, **archivos Markdown cortos y bien ordenados dentro del propio repositorio** (`AGENTS.md` + `ESTADO-ACTUAL.md` + `REGISTRO.md` liviano) son más seguros, siempre están respaldados y funcionan con cualquier IA que uses hoy o mañana.

---

## 5. Qué necesitas decidir tú

1. ¿Aprobamos el **plan completo (Fases 1 a 5)**, o prefieres empezar solo con algunas fases (por ejemplo, **Fases 1, 2 y 4**)?
2. Cuando apruebes, lo ejecutamos en una rama aparte, verificamos 0 enlaces rotos y lo publicamos solo con tu confirmación.
