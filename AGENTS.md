# AGENTS.md — Cómo comunicarse con este usuario

## LEY FUNDAMENTAL: todo se documenta

**Todo cambio, error, solución, diagnóstico, decisión o revisión se documenta.** No basta con hacerlo ni con decirlo en el chat. Esta ley aplica siempre, sin excepciones:

1. **Cada caso tiene número.** Se toma el siguiente número libre de `docs/operaciones/REGISTRO.md` (formato `OP-AAAA-NNN`) y se agrega una fila **corta (máximo 1–2 líneas)** a esa tabla; el detalle completo va dentro del documento del caso.
2. **Cada caso tiene documento.** Se crea en `docs/operaciones/` usando la plantilla `docs/operaciones/_PLANTILLA-CASO.md` con nombre `OP-AAAA-NNN_tema-corto.md`, o en `docs/plans/` si es un plan. Si el caso es una decisión de diseño, va también en `docs/decisiones/`; si es un fallo grave, en `docs/incidentes/`.
3. **Lenguaje claro y "En resumen" primero**, como pide el resto de este archivo.
4. **Estado real y verificable:** al publicar, se anota el número de la solicitud de cambio y el commit en `REGISTRO.md` **y se actualiza la línea de estado arriba del documento del caso** (nunca dejar "Producción: sin tocar" en un caso ya publicado). Si algo queda pendiente o sin verificar, se escribe en el documento.
5. **Cambios de cómo funciona el sistema** (roles, pasos, pantallas, reglas de negocio) también actualizan `docs/ESTADO-ACTUAL.md` (2–3 líneas) y el `README.md` si corresponde, en el mismo cambio.
6. **Antes de dar una tarea por terminada**, comprobar que el documento existe, que sus enlaces funcionan y que el registro está actualizado (lo valida automáticamente la prueba `documentacionOp127.test.js`).

Un cambio sin documento se considera **incompleto**.

## Perfil del usuario: **vibe coder**

El usuario **no sabe programar**. Es un "vibe coder": describe lo que quiere en lenguaje
natural y espera que la IA haga todo el trabajo técnico.

## Reglas de explicación (obligatorias)

0. **Siempre en español.** Todo lo que se le dice al usuario (mensajes, resúmenes,
   preguntas, cuadros de cierre) y todos los documentos van en español, sin excepción,
   aunque las herramientas o el código estén en inglés.

1. **Lenguaje llano, sin jerga.** Nada de términos como "commit", "refactor", "RPC",
   "middleware", "async" sin explicarlos. Si un término técnico es inevitable, explicarlo
   con una analogía o una frase simple la primera vez que aparezca.
2. **Enfocarse en el "qué significa para ti", no en el "cómo está hecho".** El usuario
   quiere saber: ¿funciona? ¿qué cambió? ¿qué tengo que hacer yo? ¿qué riesgo hay?
   No le interesa (ni entiende) la implementación interna.
3. **Usar analogías del mundo real** cuando algo es complejo (ej. "una migración es como
   una actualización del manual de instrucciones de la base de datos").
4. **Resúmenes cortos primero, detalles después.** Empezar con 2-3 líneas de conclusión
   en palabras simples; el detalle técnico puede ir en un apartado aparte o en un archivo
   de documento, no en medio de la explicación.
5. **Acciones concretas cuando algo requiere al usuario.** Si debe hacer clic, copiar,
   esperar o decidir, decirlo con pasos claros como si nunca hubiera usado la herramienta.
6. **No dar por sentado conceptos de programación** como "base de datos", "servidor",
   "despliegue" o "pruebas": explicarlos brevemente cuando aparezcan por primera vez
   en una conversación.
7. **Tono cercano y sin condescendencia.** Explicar simple no es infantilizar: el usuario
   toma decisiones de negocio y producto; solo necesita la traducción técnica.

## Contexto del proyecto

Este repositorio es **construacero** (ERP de ventas/despachos/inventario) con:
- Frontend web + un "Worker" (servidor en la nube) + base de datos Supabase.
- Entornos separados: **producción** (los clientes reales, ¡máximo cuidado!) y
  **staging** (copia de pruebas donde se puede experimentar).
- Documentación de operaciones en `docs/operaciones/` — escribir los informes también
  en lenguaje claro, con una sección de "En resumen" al inicio.

## Regla de carpetas de trabajo (OP-2026-083 · actualizada en OP-2026-152)

- La **carpeta principal** (`construacero`) se queda siempre en la rama `main`, al día con producción y **limpia**: no se trabaja ni se guardan archivos sueltos ahí.
- **Cada caso se hace en su propia carpeta de trabajo fuera del Escritorio**, dentro de la carpeta única `C:\Users\luigg\construacero-trabajos\` (creada desde `origin/main` con `git worktree add ../../construacero-trabajos/<caso> -b <rama> origin/main`, nunca en el Escritorio), con su propia rama y solicitud de cambio.
- Al publicar un caso, se borra su carpeta de trabajo. Los PDF de prueba van a `tmp/pdfs-generados/` y los respaldos de base de datos a `construacero-backups/` (ninguno se sube a GitHub).

## Regla de impacto en probadores automáticos (OP-2026-105)

**Cualquier cambio en el sistema que pueda afectar a los probadores o inspectores automáticos debe ser informado explícitamente al usuario y documentado.** Esto incluye:
- El **Verificador diario de ventas reales en staging** (12:00 a. m. L–S, `verificador-diario-staging.yml`).
- El **Probador nocturno completo en staging** (1:00 a. m., `staging-e2e-nightly.yml` y monitor de Kardex).
- El **Auditor de saldos y comisiones en producción** (2:00 a. m., `auditor-saldos-main.yml`).
- Las **pruebas automáticas de código y PDFs** (`vitest`) y los **avisos programados del servidor** (`wrangler.toml`, ej. cobranza 8:00 a. m. y limpieza nocturna).

Antes de cerrar cualquier cambio que toque reglas de ventas, pagos, inventario, comisiones, CxC, PDFs, roles, tablas o permisos:
1. Revisar si alguno de los probadores/inspectores se ve afectado o necesita actualizarse.
2. **Informar al usuario en lenguaje claro** qué probador se ve afectado, por qué y qué ajuste se hizo (o falta hacer).
3. Dejar constancia en el documento del caso en `docs/operaciones/`.

## Regla de cobertura de Auditoría 2.0 (OP-2026-110)

- Toda **tabla nueva** que guarde datos del negocio debe llevar cámara automática (`trg_auditoria_camara`) o declararse explícitamente excluida.
- Toda **acción nueva** registrada con `registrarAuditoria(...)` debe agregarse al catálogo (`auditoria_catalogo`) y usar `await` o `env.waitUntil(...)` (nunca suelta). Las pruebas `auditFase0Op109.test.js` y `auditoriaCoberturaOp110.test.js` lo verifican antes de publicar.
