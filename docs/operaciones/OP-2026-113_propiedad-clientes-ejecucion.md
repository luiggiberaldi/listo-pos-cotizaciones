# OP-2026-113 — Propiedad del cliente: ejecución en staging (Fases 0 a 7)

**Fecha:** 2026-11-28 · **Plan:** [OP-2026-113 plan](../plans/OP-2026-113_plan-propiedad-clientes-staging.md) · **Estado:** ✅ Fases 0–7 aplicadas y probadas en **staging**, con pruebas en vivo por el servidor (Fases 1–2: `6/6`; Fase 3: `9/9`; Fase 4: `7/7`; Fase 5: `10/10`; Fase 6: `9/9`; Fase 7: `6/6`). **Producción: sin tocar** (solo lecturas).

## En resumen

- **Qué cambió en staging (la copia de pruebas):**
  1. Cada cliente nuevo guarda **quién lo creó** y **quién fue su primer dueño**. Nadie puede cambiar esos datos después, ni siquiera administración. Solo una restauración de respaldo puede escribirlos.
  2. Los 1.347 clientes que ya existían tienen ahora un "dueño original" **deducido** (del primer cambio de vendedor registrado o, si no lo hay, del dueño actual). Queda marcado como *inferido*. Su "creado por" queda vacío porque ese dato no existe y **no se inventa**.
  3. **Un vendedor o supervisor ya no puede crear un cliente a nombre de otro.** Si lo intenta, el cliente queda a su propio nombre. Administración, jefe y desarrollador sí pueden asignarlo a otro vendedor al crearlo.
  4. Cada alta de cliente deja una anotación "Registró un nuevo cliente" en la bitácora de Auditoría.
  5. **Fase 3 — Reasignar ahora lleva las comisiones correctas, en una sola operación.** Al pasar un cliente a otro vendedor, la ventana pide un **motivo obligatorio** y, si hay comisiones sin pagar del vendedor anterior, pregunta: *"Este cliente tiene N comisiones sin pagar ($X). ¿Pasarlas al nuevo dueño?"* con **Sí / No**. Nunca se mueven las comisiones con pago registrado ni la del vendedor de guardia de los sábados. Si algo falla a mitad, no cambia nada (antes podía quedar el cliente movido y las comisiones no). Esto arregla el caso Suplaca (N45) y el riesgo de quedar a medias (N46).
  6. **Fase 4 — Ya no se puede crear el mismo cliente dos veces escribiendo el RIF distinto.** `J-12345678-9`, `j123456789` y `J.12345678.9` cuentan como el mismo RIF. El aviso dice *"Ya existe un cliente con ese RIF/cédula: \"Nombre\" — asignado a Vendedor"*. Si el cliente que ya existe está inactivo, pide reactivarlo en lugar de crear otro. La propia base de datos lo impide, aunque alguien se salte la pantalla.
  7. **Fase 5 — Aviso amarillo de "cliente parecido".** Al guardar un cliente, si se parece a otro por **nombre** (sin tildes, mayúsculas, "C.A." ni orden de palabras), **teléfono** (`0414…` = `+58 414…`) o **documento** (la cédula `V-12345678` y el RIF `V-12345678-9` de la misma persona), la ventana avisa *"Este cliente se parece a: X — de (vendedor) (mismo teléfono)"* con dos botones: **Revisar** o **Crear de todos modos**. Si se crea igual, queda marcado como "posible duplicado" para que administración lo revise. Los teléfonos y documentos de relleno no avisan. **Si el teléfono es de un trabajador**, el aviso dice *"El teléfono es de un trabajador: (nombre). Usa el teléfono del cliente."* y no cuenta como duplicado.
  8. **Fase 6 — El tipo de cliente va de acuerdo con la letra del documento.** Una **persona** (Natural) usa V (cédula), E (extranjero) o P (pasaporte). Una **empresa** (Jurídico) usa J, G (gobierno) o C (comunal). El formulario solo muestra las letras del tipo elegido. Los clientes viejos que están cruzados **se siguen viendo y usando normal**; solo al **editarlos** hay que corregirlos, y el formulario ofrece un botón *"Cambiar tipo a …"* que lo hace de un clic.
  9. **Fase 7 — Ventana "Revisión" en Clientes** (solo administración, jefe y desarrollador). Tiene tres listas para corregir a mano: **comisiones a nombre de otro vendedor** (sin contar al vendedor de guardia del sábado), **posibles clientes duplicados** (parejas con el motivo) y **datos a corregir** (tipo cruzado con el documento y teléfono de un trabajador). La ventana solo muestra: no cambia nada.
- **Qué NO cambió:** ningún dato real de staging (comisiones, saldos, dueños). Las pruebas armaron sus propios datos y los borraron; el cuadre de antes y después dio idéntico.
- **La prueba en vivo encontró y se corrigió un fallo** que impedía crear clientes en staging (ver "Fallo hallado en la prueba en vivo"). Duró unos 30 minutos y solo afectó a las propias pruebas.
- **Nueva "llave de entrada" de Claude a staging:** las pruebas en vivo ya corren solas, sin pedirte que inicies sesión (ver la sección de ese nombre).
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
| Contratos contra la base de staging (`verify-op113-staging.mjs`, se deshacen solos) | ✅ **11/11** (9 iniciales + 2 de permisos reales agregadas tras el fallo) |
| Pruebas del servidor (`clientesPropiedadOp113.test.js`) | ✅ **11/11** |
| Batería completa de pruebas de staging | ✅ **394/394** (49 archivos) |
| Servidor de staging publicado | ✅ versión `4a599a64-28aa-4b6a-b0d8-ae98a499fab5` |
| Prueba en vivo por el servidor de staging (`vivo-op113-staging.mjs`) | ❌ primera corrida: crear cliente daba 403 → corregido → ✅ **6/6** |
| Segundo ensayo de vuelta atrás con la migración corregida + todas las pruebas + cuadre | ✅ |

### Las comprobaciones contra la base de staging
1. Crear desde el servidor guarda "creado por" (tomado de la identidad del operador) y "dueño original" como `registro`.
2. Si el servidor manda "creado por", se respeta.
3. No se puede declarar un dueño original falso al crear.
4. Editar "creado por" o "dueño original" es **rechazado**.
5. Reasignar y editar otros datos sigue funcionando y no toca el dueño original.
6. Una restauración de respaldo sí puede escribir esas columnas.
7. Un alta hecha desde el navegador (no desde el servidor) no puede declarar "creado por".
8. La cámara de Auditoría 2.0 registra el alta.
9. Todos los clientes viejos tienen dueño original y ninguno tiene "creado por" inventado; `CREAR_CLIENTE` está en el catálogo.
10. El servidor, con su papel real (`service_role`), puede crear clientes.
11. Los disparadores no fallan por permisos con el papel del navegador (`authenticated`, el que usa el probador nocturno).

### Las 6 comprobaciones en vivo (servidor de staging, usuarios de prueba del probador nocturno)
| # | Qué se probó | Resultado |
|---|---|---|
| V1 | "Vendedor E2E Designado" intenta crear un cliente a nombre del jefe | ✅ quedó a nombre del vendedor; "creado por" = el vendedor |
| V2 | "Jefe E2E Staging" crea un cliente a nombre del vendedor | ✅ quedó del vendedor; "creado por" = el jefe |
| V3 | Dueño original guardado como `registro` | ✅ 2/2 |
| V4 | Editar el cliente (intentando cambiar "creado por") | ✅ la edición funciona y "creado por" no cambia |
| V5 | Anotación "Registró un nuevo cliente" en la bitácora | ✅ 2/2 |
| V6 | Cámara de Auditoría 2.0 con el nombre de quien operó | ✅ 2/2 |

Los 2 clientes de prueba se borraron al final (0 restantes).

## Fallo hallado en la prueba en vivo (y corregido)

- **Qué pasó:** la migración 333 le quitaba a todos el permiso de usar una pieza interna nueva (`op113_es_restauracion`). Los disparadores la usan con los permisos de quien crea el cliente, así que **crear clientes en staging fallaba** con "permission denied" (HTTP 403).
- **Por qué no lo vieron las pruebas anteriores:** corrían con permisos de administrador de la base, que se salta esa restricción.
- **A quién afectó:** solo a las 3 altas de la propia prueba (11:33 p. m.). Según el registro de peticiones, nadie más intentó crear clientes en ese lapso. El probador nocturno (1:00 a. m.) todavía no había corrido; habría fallado.
- **Arreglo:** se devolvió el permiso en staging y se corrigió el archivo de la migración (la de producción saldrá ya corregida). Se agregaron las pruebas 10 y 11, que entran con los permisos reales.
- **Lección:** toda migración nueva debe probarse también con los papeles reales `service_role` y `authenticated`, no solo como administrador.

## Llave de entrada de Claude a staging

- **Para qué:** que Claude pueda hacer pruebas en vivo en staging cuando quiera, sin pedirte que inicies sesión.
- **Cómo funciona, en simple:** con la llave de servicio de staging que ya está en tu computadora (`construacero-staging/.dev.vars`), el guion pide a la base un pase de un solo uso para la cuenta de prueba del negocio y lo canjea al instante. Es como un conserje que abre la puerta con la llave maestra del edificio de pruebas, sin necesitar tu llave personal.
- **Lo que NO hace:** no usa ni cambia ninguna contraseña (la del probador nocturno sigue igual), no envía correos, no guarda la sesión en disco y no imprime llaves.
- **Guardarraíles:** se niega a funcionar si la llave o la dirección no son de staging (`spupqgkdsgohxxfoxydl`). Solo usa los usuarios de prueba del probador nocturno. No sirve para producción.
- **Archivo:** `construacero-staging/scripts/staging-sesion-claude.mjs`. Para usarla en otra prueba: `import { abrirSesionStaging } from './staging-sesion-claude.mjs'`.
- **Riesgo a tener en cuenta:** quien tenga acceso a tu computadora ya podía entrar a staging con esa llave; esto no agrega acceso nuevo, solo lo automatiza.

## Fase 3 — Reasignación atómica con comisiones (2026-11-28)

### Qué se construyó
- **Migración `334_staging_reasignar_cliente_atomico.sql`** (+ vuelta atrás): funciones de la base que hacen la reasignación entera en una sola transacción. Una "transacción" es como una operación bancaria: o se completa toda, o no se hace nada.
  - `reasignar_cliente_atomico` (un cliente) y `reasignar_clientes_bulk_atomico` (todos los de un vendedor, activos e inactivos, como antes).
  - `preview_reasignacion_cliente`: cuenta, antes de confirmar, cuántas comisiones pasarían y por cuánto.
  - Solo las puede usar el servidor.
- **Qué comisión se mueve:** solo las del **dueño anterior**, en `generada`, `pendiente` o `cta_cobrar`, **sin nada pagado**, que **no** sean del vendedor de guardia del sábado, y siempre que el nuevo dueño no tenga ya una comisión en ese despacho (la base no admite dos del mismo vendedor por despacho). Las demás se quedan y se informan.
- **Servidor** (`construacero-staging/api/handlers/clientes.js`): la reasignación individual y la masiva usan esas funciones cuando el interruptor `REASIGNAR_MUEVE_COMISIONES = "true"` (encendido en staging, `wrangler.toml`). Motivo obligatorio (10+ letras). Solo administración, jefe y desarrollador (igual que producción; en staging todavía figuraba supervisor). Nueva ruta `GET /api/clientes/reasignar/preview`. La bitácora guarda la lista de comisiones movidas y el monto.
- **Pantallas:**
  - *Reasignar cliente*: campo de motivo obligatorio (antes **no existía**: por eso solo 2 de 54 reasignaciones de producción tienen motivo) y la pregunta Sí/No con el número de comisiones y el monto. Al terminar muestra qué se movió.
  - *Reasignar todos los clientes de un vendedor* (Usuarios): motivo obligatorio y pregunta Sí/No.
  - *Promover a personal de la empresa*: reasigna a EMPRESA **sin** llevarse las comisiones del vendedor.
- **Vuelta atrás en segundos:** poner `REASIGNAR_MUEVE_COMISIONES` en otro valor y publicar el servidor; vuelve la reasignación anterior. Después se puede aplicar `334_..._rollback.sql`.

### Pruebas
| Prueba | Resultado |
|---|---|
| Contratos contra la base con escenarios armados (`verify-op113-fase3-staging.mjs`, se deshacen solos) | ✅ **13/13** |
| Pruebas del servidor (Fase 3 agregadas a `clientesPropiedadOp113.test.js`) | ✅ **21/21** en el archivo |
| Batería completa de staging | ✅ **404/404** |
| Construcción de la página | ✅ |
| Servidor y página de staging publicados | ✅ versión `c2d58312-2504-46c4-9b2f-654d115ecadd` |
| Prueba en vivo por el servidor (`vivo-op113-fase3-staging.mjs`) | ✅ **9/9** (la primera corrida dio 8/9 por un error en la propia comprobación de la suma; corregido y repetido) |
| Cuadre después de todo y restos de prueba | ✅ sin cambios · 0 restos |

**Los 13 escenarios contra la base:** despacho normal (se mueve, con su liberación) · sábado con guardia (solo la del dueño) · comisión con pago (no se mueve) · el nuevo dueño ya tiene comisión en el despacho (no se mueve, no falla) · la suma total no cambia · elegir "No" (el cliente cambia, las comisiones no) · **fallo provocado a mitad (nada cambia)** · motivo corto (rechazado) · empresa ajena (rechazado) · vista previa correcta · masiva con un cliente inactivo · historial y cámara de auditoría · permisos reales (servidor sí, navegador no).

**Las 9 comprobaciones en vivo** (empresa de prueba, usuarios del probador nocturno, 2 despachos sin comisiones prestados y devueltos): vista previa 2 comisiones por $16 · un vendedor no puede reasignar (403) · motivo corto rechazado (400) · el jefe reasigna y pasan 2 comisiones por $16 · las del dueño anterior quedan del nuevo · **la del vendedor de guardia no se mueve** · el dueño original no cambia · historial y bitácora con el monto · la suma de las comisiones reales no cambia. Limpieza: 0 restos, despachos devueltos, suma $14.454,67 igual.

### Hallazgos de la Fase 3
- La reasignación anterior **también** movía la comisión del vendedor de guardia si estaba en `pendiente` o `cta_cobrar` (no miraba de quién era). La nueva no lo hace.
- La reasignación individual anterior no filtraba el cliente por empresa. La nueva sí.
- En producción no hay comisiones con pago registrado (0): hoy la regla de "no mover pagadas" es una protección para el futuro.

### Pendiente de la Fase 3
- **Revisión visual de las dos ventanas en el navegador.** Se construyeron y publicaron, pero no se vieron en pantalla: el navegador de la app pide iniciar sesión del negocio.

## Fase 4 — RIF/cédula normalizado y bloqueo de duplicados (2026-11-29)

### Qué se construyó
- **Migración `335_staging_clientes_rif_normalizado.sql`** (+ vuelta atrás):
  - Función `op113_normalizar_rif`: mayúsculas, solo letras y números.
  - Columna `clientes.rif_normalizado`, que la base llena sola al crear o cambiar el RIF.
    *A propósito no es una "columna calculada" de la base:* esas rechazan valores al restaurar un respaldo y habrían roto la restauración de 26 tablas.
  - **Índice único (empresa, RIF normalizado):** la base rechaza un segundo cliente con el mismo RIF, activo o inactivo. Los clientes sin RIF no cuentan. Otra empresa sí puede tener el mismo RIF.
  - Comprobación previa: se habría detenido si existieran RIF repetidos (staging y producción: 0).
- **Servidor:** el aviso previo del formulario (`check-rif`), crear y editar comparan el RIF normalizado e incluyen clientes inactivos. La respuesta dice solo el nombre del cliente y de su dueño. Si dos personas guardan a la vez y la base frena la segunda, también responde con ese mensaje claro.
- **Pantalla:** el aviso rojo del formulario agrega "(está inactivo: reactívalo en lugar de crear uno nuevo)" cuando corresponde.

### Pruebas
| Prueba | Resultado |
|---|---|
| Contratos contra la base (`verify-op113-fase4-staging.mjs`, se deshacen solos) | ✅ **9/9** (la primera corrida dio 8/9 porque la prueba usó un RIF "inventado", V-00000001, que ya existía; el bloqueo lo rechazó correctamente; se cambió por uno aleatorio) |
| Pruebas del servidor (`clientesPropiedadOp113.test.js`) | ✅ **28/28** en el archivo |
| Batería completa de staging | ✅ **411/411** |
| Servidor y página de staging publicados | ✅ versión `94613843-83fd-453e-9586-ff15b30ab8f1` |
| Prueba en vivo (`vivo-op113-fase4-staging.mjs`) | ✅ **7/7** |
| Repetición de las pruebas de las Fases 1 y 3 y en vivo de Fases 1–2 | ✅ |
| Ensayo de vuelta atrás de la 335 (deshacer → cuadre → reaplicar → pruebas) | ✅ |
| Cuadre | ✅ sin cambios (ver nota) |

> **Nota sobre el cuadre (2026-11-29, 12:00 a. m. en adelante):** otro proceso de prueba (otra sesión de trabajo, origen `sistema`) crea y borra cada pocos segundos un cliente llamado **"TEST CXC UI"** en staging. Cuando el cuadre coincide con ese momento, cuenta 1.348 clientes en vez de 1.347. Se comprobó cliente por cliente contra el respaldo previo: el conjunto real es idéntico. El bloqueo de RIF no le afecta (sus altas siguen funcionando).

**Los 9 escenarios contra la base:** normaliza al guardar · mismo RIF con guiones, sin guiones o con puntos → rechazado · bloquea también contra un cliente inactivo · otra empresa puede tener el mismo RIF · varios clientes sin RIF no chocan · editar el propio cliente cambiando solo el formato no da falsa alarma · cambiar el RIF al de otro cliente → rechazado · una restauración con valor equivocado se recalcula · permisos reales (servidor y navegador).

**Las comprobaciones en vivo** (servidor de staging, usuarios del probador nocturno): el vendedor crea un cliente con RIF `J-…-3` · el jefe intenta crear otro con `j…3`, `J.….3` y `␣j ␣…␣3␣` → los tres rechazados con *"Ya existe… — asignado a Vendedor E2E Designado"* · el aviso del formulario lo detecta escrito en minúsculas · editar el propio cliente cambiando el formato funciona · con el original inactivo, el mensaje pide reactivarlo. Limpieza: 0 restos.

### Lo que la Fase 4 todavía no cubre (va en la Fase 5)
- Una **cédula** (`V-12345678`) y un **RIF de persona** (`V-12345678-9`) de la misma persona siguen siendo textos distintos. Tampoco se compara por nombre o teléfono. La Fase 5 agrega esos avisos (amarillos, que no bloquean).

## Fase 5 — Avisos de cliente parecido por nombre, teléfono y documento (2026-11-29)

### Medición previa en producción (solo lectura)
Con estas reglas, hoy habría **91 parejas** de clientes parecidos entre 1.325: 33 por nombre, 64 por teléfono y 7 por documento. **35 parejas tienen dos dueños distintos.** Los teléfonos de relleno de la lista cubren los casos grandes (15, 11 y 6 clientes con el mismo número). El aviso solo aparece cuando alguien crea o edita un cliente parecido, así que el volumen diario es bajo.

### Qué se construyó
- **Migración `336_staging_clientes_parecidos.sql`** (+ vuelta atrás), sin instalar extensiones nuevas en la base:
  - Claves de comparación:
    - nombre: sin tildes ni mayúsculas, sin "C.A.", "S.A.", "de", "la"…, palabras en orden;
    - teléfono: últimos 10 dígitos;
    - documento: letra + número, y relación cédula ↔ RIF con dígito final.
  - **Lista editable de valores de relleno** (`clientes_valores_relleno`, con cámara de auditoría): 4 teléfonos y 5 documentos del plan. Además se ignoran solos los teléfonos de un solo dígito repetido o que terminan en 0000000.
  - Columna `clientes.posible_duplicado_de`: si el cliente marcado se borra, la marca se vacía sola.
  - Función `buscar_clientes_parecidos` (solo el servidor): hasta 5 parecidos, primero por documento, luego teléfono, luego nombre.
- **Velocidad:** la primera versión tardaba **264 ms** por búsqueda porque la base repetía una parte del cálculo por cada cliente. Se corrigió y quedó en **31 ms**.
- **Servidor:**
  - Ruta `POST /api/clientes/parecidos` para el aviso del formulario.
  - Al crear, si hay parecidos, marca `posible_duplicado_de` y lo anota en la bitácora.
  - Interruptor `CLIENTES_ANTIDUPLICADO_MODO` (`apagado` por defecto, `avisar` en staging, `bloquear` para después). En `bloquear`, un vendedor no puede crear un cliente con el **mismo teléfono o documento** que otro; administración, jefe y desarrollador sí (queda marcado). El parecido solo por nombre nunca bloquea.
  - Si la búsqueda falla, el cliente se guarda igual: el aviso nunca impide trabajar.
- **Pantalla:** aviso amarillo en el formulario de cliente (crear y editar) con la lista de parecidos, el dueño y el motivo, y los botones **Revisar** / **Crear (Guardar) de todos modos**. Se quita solo al cambiar cualquier campo.

### Pruebas
| Prueba | Resultado |
|---|---|
| Contratos contra la base (`verify-op113-fase5-staging.mjs`, se deshacen solos) | ✅ **11/11** (10 + teléfono de trabajador) |
| Pruebas del servidor (`clientesPropiedadOp113.test.js`) | ✅ **41/41** en el archivo |
| Batería completa de staging | ✅ **424/424** |
| Servidor y página de staging publicados | ✅ versión `79f82b8a-bfbc-4e3e-8369-c4ac4073a2f4` |
| Prueba en vivo (`vivo-op113-fase5-staging.mjs`) | ✅ **10/10** |
| Repetición de las pruebas en vivo de las Fases 1–4 | ✅ |
| Ensayo de vuelta atrás de la 336 | ✅ (se aplicó, deshizo y reaplicó 3 veces durante la optimización) |

**Los 10 escenarios contra la base:** nombre con tildes, "C.A." y otro orden · teléfono `0414…` frente a `+58 414-…` · cédula frente a RIF (en ambos sentidos) · los valores de relleno no avisan · editar el propio cliente no avisa contra sí mismo · otra empresa y "personal" no avisan · orden de los avisos · la marca se vacía si se borra el original · permisos reales (el navegador no puede buscar ni ver la lista de relleno) · cámara de auditoría en la lista de relleno.

**Las comprobaciones en vivo:** el vendedor crea "OP113 Vivo Ferretería …, C.A." · el aviso lo encuentra escrito en mayúsculas, sin tilde ni "C.A." y en otro orden · también por teléfono escrito `+58 414-…` · también por el RIF de la misma persona · teléfono y documento de relleno no avisan · editar el propio cliente no se avisa a sí mismo · el jefe crea igual otro con el mismo teléfono y queda marcado como posible duplicado · la bitácora lo registra. Limpieza: 0 restos.

## Teléfono de un trabajador en clientes (2026-11-29)

**Qué pasaba:** el teléfono que el plan dejaba "por confirmar" (`+584125331209`) es de **Niki Ramirez**, registrado(a) como *personal de la empresa*. Ese número está cargado en **6 clientes**, por error, en vez del teléfono de cada cliente.

**Qué se hizo (decisión del dueño: es el número de un trabajador):**
1. **Regla general**, en lugar de meter números sueltos en la lista de relleno: si el teléfono de un cliente coincide con el de un trabajador (un cliente "personal de la empresa" o un usuario del sistema), **no se avisa como duplicado**. Se avisa aparte: *"El teléfono es de un trabajador: (nombre). Usa el teléfono del cliente."* Si se guarda igual, la bitácora lo anota.
2. En modo `bloquear`, un vendedor **no puede** guardar un cliente con el teléfono de un trabajador. Administración, jefe y desarrollador sí.
3. Se quitó ese número de la lista de relleno: ya lo cubre la regla.
4. **Los 6 clientes no se modificaron** (regla G11: no se cambian datos viejos sin decisión aparte). Administración debe poner el teléfono real de cada uno:

| Cliente (producción) | Dueño | Creado |
|---|---|---|
| Soy Fan Wu F.p | vendedor prueba | 2026-06-08 |
| Yohana Barreto | Wendy Lozano TP | 2026-07-07 |
| Melo Company Contractor C,a | Wendy Lozano TP | 2026-08-01 |
| Cliente Potencial | Wendy Lozano TP | 2026-08-10 |
| Adan Colina | Wendy Lozano TP | 2026-08-12 |
| José Montero | Wendy Lozano TP | 2026-09-23 |

**Pruebas:** contrato F5-11 en la base (el teléfono de un trabajador da 1 aviso de "teléfono de un trabajador" y ningún "duplicado") · 3 pruebas nuevas del servidor (avisar, bloquear, traducción del motivo) · en vivo P9 (trabajador de prueba) y P10 (caso real en la copia de producción de staging: 1 aviso en vez de 6 "duplicados").

## Fase 6 — Empresa / Persona según la letra del documento (2026-11-29)

### Medición previa (solo lectura)

| Tipo | Letra | Producción | Staging |
|---|---|---|---|
| Natural (persona) | J (de empresa) | **128** (126 activos) | 137 |
| Jurídico (empresa) | V o E (de persona) | **2** | 2 |
| Natural | V, E, P (correcto) | 1.117 | 1.126 |
| Jurídico | J (correcto) | 71 | 71 |

Son **130 clientes cruzados en producción**. No se cambió ninguno (regla G11): según la decisión D5, administración los corrige con el listado de la Fase 7, o al editarlos uno por uno.

### Qué se construyó

- **Servidor** (`api/handlers/clientes.js`): `errorTipoDocumento(tipo, documento)` y el interruptor `TIPO_DOCUMENTO_ESTRICTO` (`"true"` en staging; si falta o dice otra cosa, la regla está apagada). Con la regla encendida, **crear** o **editar** un cliente Natural con J/G/C, o uno Jurídico con V/E/P, devuelve un error claro: *"El documento empieza con J, que es de empresa, pero el tipo es Natural (persona). Cambia el tipo a Jurídico (empresa) o corrige la letra del documento (Natural (persona) usa V, E, P)."* Vale para todos los roles. No se revisan: el "personal de la empresa", los clientes sin documento ni los tipos antiguos de datos de demostración ("particular").
- **No hay regla en la base de datos** (a propósito): así los 130 clientes viejos no se rompen, y las restauraciones de respaldo y el probador nocturno, que escriben directo en la base, siguen funcionando.
- **Formulario** (`ClienteForm.jsx`): los tipos se llaman *"Natural (persona)"* y *"Jurídico (empresa)"*. Los botones de letra cambian según el tipo (V/E/P o J/G/C), y se agregó la letra **C**. Al cambiar el tipo, si la letra ya no corresponde, pasa sola a la primera permitida. Si un cliente viejo está cruzado, su letra aparece en ámbar con el aviso *"El documento empieza con J, que es de empresa, pero el tipo es Natural (persona)…"* y un botón **"Cambiar tipo a Jurídico (empresa)"**. El formulario no bloquea por su cuenta: quien decide es el servidor, para que el interruptor sirva también de vuelta atrás.

### Pruebas

| Prueba | Resultado |
|---|---|
| Pruebas del servidor (`clientesPropiedadOp113.test.js`) | ✅ **49/49** en el archivo (+8: reglas, interruptor, crear cruzado, crear sin tipo, G permitido, apagado = como antes, editar viejo cruzado, personal) |
| Batería completa de staging | ✅ **432/432** |
| Servidor y página de staging publicados | ✅ versión `1f9d44ad-aaca-4330-98a4-ac528497c7b7` |
| Prueba en vivo (`vivo-op113-fase6-staging.mjs`) | ✅ **9/9**: persona con J → rechazada; empresa con V → rechazada; empresa con G y con C → creadas; persona con pasaporte P → creada; el jefe tampoco puede cruzar; un cliente viejo cruzado se sigue viendo; al editarlo sin corregir → se pide corregir; corrigiendo el tipo → guardado |
| Pruebas en vivo de fases anteriores | ✅ 6/6, 9/9, 7/7, 10/10. La de la Fase 4 creaba RIF J sin decir el tipo y la regla nueva la frenó (comportamiento correcto): se ajustó la prueba para que diga "Jurídico" |
| Revisión visual del formulario en el navegador | ⏳ Pendiente (necesita iniciar sesión en la página de staging; se hará en el ensayo general de la Fase 8) |

## Fase 7 — Listados de revisión para administración y jefe (2026-11-29)

### Qué se construyó

- **Migración `337_staging_clientes_informes_revision.sql`** (+ vuelta atrás). Agrega tres *vistas* (consultas guardadas con nombre, como una hoja de cálculo que se arma sola). **No cambia ningún dato:**
  1. `v_comisiones_distintas_dueno`: comisiones cuyo vendedor no es el dueño actual del cliente. Excluye la fila del vendedor de guardia del sábado.
  2. `v_clientes_posibles_duplicados`: parejas de clientes de la misma empresa que se parecen por documento, teléfono o nombre (mismas reglas del aviso de la Fase 5, sin relleno ni teléfonos de trabajadores), o marcadas como "posible duplicado" al crearse.
  3. `v_clientes_datos_a_corregir`: tipo cruzado con la letra del documento (Fase 6) y teléfono de un trabajador.
  - Solo el servidor puede leerlas, siempre filtradas por la empresa de quien consulta.
- **Servidor:** ruta `GET /api/clientes/revision`. Solo administración, jefe y desarrollador; los demás reciben "no autorizado". Devuelve las tres listas y un resumen.
- **Pantalla:** botón ámbar **"Revisión"** en Clientes (junto a Imprimir y Descargar PDF), que abre una ventana con tres pestañas y su cantidad.
- **Velocidad:** la lista de duplicados tardaba 912 ms en la base. Se reescribió la comparación de documentos y bajó a **182 ms**. La ventana completa responde en menos de 1 segundo.
- **Alerta diaria opcional del plan:** **no se hizo**. La ventana ya muestra las cifras al abrirla; si se quiere un aviso automático, se decide aparte.

### Qué mostrará en producción (medido con consultas de solo lectura, sin crear nada allá)

| Lista | Producción hoy |
|---|---|
| Comisiones a nombre de otro vendedor | **3** comisiones, **$2,13** (las de la decisión D4; las 26 del vendedor de guardia del sábado no salen) |
| Posibles duplicados | **89 parejas**: 5 por documento, 64 por teléfono, 33 por nombre (12 con dos o más motivos) |
| Datos a corregir | **130** con tipo cruzado + **6** con el teléfono de un trabajador |

### Pruebas

| Prueba | Resultado |
|---|---|
| Contratos contra la base (`verify-op113-fase7-staging.mjs`, se deshacen solos) | ✅ **6/6**: la comisión mal asignada sí aparece, la del vendedor de guardia y la del dueño no; pareja por documento (cédula vs RIF), teléfono y nombre en una sola fila; marcados; relleno, trabajador, personal y otra empresa no cuentan; tipo cruzado y teléfono de trabajador; el navegador no puede leer las vistas |
| Vuelta atrás ensayada | ✅ se quitaron las 3 vistas y se volvieron a poner (3 → 0 → 3) |
| Pruebas del servidor (`clientesPropiedadOp113.test.js`) | ✅ **52/52** en el archivo (+3: vendedor y supervisor rechazados, resumen y filtro por empresa, error claro si falla la base) |
| Batería completa de staging | ✅ **435/435** |
| Servidor y página de staging publicados | ✅ versión `dd07cd2f-1414-4c02-9116-75dbbae915cf` |
| Prueba en vivo (`vivo-op113-fase7-staging.mjs`) | ✅ **6/6**: un vendedor no puede verla; el jefe sí (869 ms); las cifras coinciden con la base; un cliente cruzado nuevo aparece al momento; solo se ve la propia empresa (25 parejas propias; las 90 de la otra empresa de staging no aparecen) |
| Revisión visual de la ventana | ⏳ Pendiente (Fase 8) |

### Hallazgo de la Fase 7 (solo staging)

En staging hay **4 comisiones anotadas en una empresa distinta a la de su despacho** (restos de pruebas viejas). Por eso no aparecen en la lista de ninguna de las dos empresas, que es lo correcto. En producción esto **no pasa** (0 de 1.845 comisiones).

## Archivos del cambio

- `construacero-staging/supabase/migrations/333_staging_clientes_creado_por.sql` + `_rollback.sql`
- `construacero-staging/api/handlers/clientes.js` (`handleCrearCliente`: Fases 1 y 2)
- `construacero-staging/api/handlers/__tests__/clientesPropiedadOp113.test.js`
- `construacero-staging/supabase/migrations/334_staging_reasignar_cliente_atomico.sql` + `_rollback.sql`
- `construacero-staging/supabase/migrations/335_staging_clientes_rif_normalizado.sql` + `_rollback.sql`
- `construacero-staging/supabase/migrations/336_staging_clientes_parecidos.sql` + `_rollback.sql`
- `construacero-staging/scripts/verify-op113-fase5-staging.mjs`, `vivo-op113-fase5-staging.mjs`
- `construacero-staging/src/components/clientes/ClienteForm.jsx` (aviso de cliente inactivo)
- `construacero-staging/scripts/verify-op113-fase4-staging.mjs`, `vivo-op113-fase4-staging.mjs`
- `construacero-staging/worker.js` (ruta de vista previa), `construacero-staging/wrangler.toml` (interruptor)
- `construacero-staging/src/components/clientes/ReasignacionModal.jsx`, `PromocionPersonalModal.jsx`, `src/hooks/useClientes.js`, `src/views/UsuariosView.jsx`
- `construacero-staging/scripts/op113-sql-staging.mjs`, `cuadre-op113.mjs`, `verify-op113-staging.mjs`, `verify-op113-fase3-staging.mjs`, `vivo-op113-staging.mjs`, `vivo-op113-fase3-staging.mjs`, `staging-sesion-claude.mjs`
- Fase 6: `construacero-staging/scripts/vivo-op113-fase6-staging.mjs` (y ajuste de `vivo-op113-fase4-staging.mjs`)
- Fase 7: `construacero-staging/supabase/migrations/337_staging_clientes_informes_revision.sql` + `_rollback.sql`, `src/components/clientes/RevisionClientesModal.jsx`, `src/views/ClientesView.jsx`, `src/hooks/useClientes.js`, `scripts/verify-op113-fase7-staging.mjs`, `scripts/vivo-op113-fase7-staging.mjs`
- `docs/plans/OP-2026-113_plan-propiedad-clientes-staging.md`

## Impacto en probadores automáticos (regla OP-2026-105)

| Probador | ¿Afectado? | Detalle |
|---|---|---|
| Probador nocturno en staging (1:00 a. m.) | **Sí, pero sigue pasando** | Fases 1–2: crea sus clientes directo en la base; quedan con dueño original y sin "creado por". Fase 3: su paso 60 `reasignar_cliente` ya manda un motivo de 49 letras y opera como desarrollador (rol permitido); como no indica la elección, **se pasan** las comisiones sin pagar de su cliente de prueba al vendedor alterno. Su comprobación (paso 61) solo revisa dueño y motivo, y los pasos del reparto de sábado usan sus propios clientes: no se rompe. Vigilar la corrida de esta noche. |
| Verificador diario de ventas en staging (12:00 a. m.) | No | No crea clientes. |
| Probador nocturno — Fase 6 | No | Su cliente fijo `J-88888888-0` queda como Natural, pero lo crea directo en la base, y la regla de la Fase 6 está solo en el servidor. Tampoco edita clientes por el servidor. |
| Auditor de saldos y comisiones en producción (2:00 a. m.) | No (todavía) | Producción no cambió. Al pasar la Fase 3 a producción, las comisiones movidas cambiarán de vendedor; revisar entonces si el auditor compara vendedores. |
| Pruebas automáticas (`vitest`) | Sí, ampliadas | +32 pruebas en staging (Fases 1–7). Las de producción no cambian. |
| Probadores — Fase 7 | No | Solo agrega lecturas; ningún probador usa la ruta nueva. |
| Avisos programados del servidor | No | — |

## Fase 9 — Preparación del paso a producción (2026-11-29, NO ejecutada)

**En resumen:** todo quedó listo para el día de producción, pero **no se tocó producción** (solo lecturas). Falta tu "sí" escrito. Guion completo: [Fase 9: guion del día de producción](OP-2026-113_fase9-runbook-produccion.md). Solicitud de cambio en borrador: [#111](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/111).

| Qué | Resultado |
|---|---|
| Números de migración | 323–327 libres en `main` y en todas las ramas (producción no lleva lista interna de migraciones; se aplican a mano) |
| Comprobación en producción (solo lectura) | Existen todas las tablas, columnas, disparadores y funciones que usan las migraciones; ningún nombre nuevo ocupado; 0 RIF repetidos tras normalizar; 130 tipos cruzados; PostgreSQL 17.6 |
| Migraciones de producción | `323_clientes_creado_por`, `324_reasignar_cliente_atomico`, `325_clientes_rif_normalizado`, `326_clientes_parecidos`, `327_clientes_informes_revision` + sus `_rollback`. Misma lógica que las 333–337 de staging (solo cambian encabezados) |
| Código copiado a producción | `api/handlers/clientes.js`, `worker.js`, `ClienteForm.jsx`, `ReasignacionModal.jsx`, `PromocionPersonalModal.jsx`, `RevisionClientesModal.jsx` (nuevo), `ClientesView.jsx`, `UsuariosView.jsx`, `useClientes.js`, `vitest.config.js`, pruebas `clientesPropiedadOp113.test.js` y `revisionClientesModal.test.jsx`. Fusión de tres vías: se conservó lo más nuevo de producción |
| Diferencias de producción que se respetaron | `isSameOriginRequest` en reasignar; **producción ya no deja reasignar al supervisor** (solo administración, jefe y desarrollador; staging aún lo permitía en el camino viejo); `resolverIdempotencyKey`; el dinero se muestra `$2.13` en producción (la prueba nueva usa el formateador del sistema) |
| Interruptores en `wrangler.toml` de producción | `REASIGNAR_MUEVE_COMISIONES="false"`, `CLIENTES_ANTIDUPLICADO_MODO="apagado"`, `TIPO_DOCUMENTO_ESTRICTO="false"` (todos apagados) |
| Prueba de cobertura de Auditoría | `auditoriaCoberturaOp110.test.js` ahora lee la 321 y la 323 (`CREAR_CLIENTE`) |
| Pruebas | Producción **145/145 archivos, 1.414/1.414**; staging **50/50, 437/437**; la página compila; el revisor de estilo no marca errores nuevos (los 6 que muestra ya existían) |
| Herramientas | `scripts/backup-release17-produccion.mjs` acepta `--tablas=` (por defecto, igual que antes); `construacero-staging/scripts/cuadre-op113.mjs --sql` ya no exige el archivo de claves de staging |
| Restaurar respaldo en producción | Verificado: el servidor manda `X-Audit-Skip: 1`, que los disparadores nuevos reconocen; restaurar no choca con "creado por no se puede cambiar" |

**Cambio posterior (2026-11-30, pedido del dueño):** en producción, la ventana **Revisión** es solo para el desarrollador (botón y ruta del servidor). Staging sigue como estaba.

**Ojo para el día de producción:**
1. El código nuevo usa las columnas nuevas aunque los interruptores estén apagados: **primero la base, después el código**; para deshacer, al revés.
2. En producción, **fusionar a `main` publica solo** el servidor y la página. Por eso las migraciones van antes de fusionar, y cada encendido de interruptor es una solicitud de cambio pequeña.
3. Aun con todo apagado cambian dos cosas: queda anotado "creado por" y un RIF escrito distinto (con puntos o guiones) cuenta como repetido.

**Impacto en probadores (OP-2026-105):** el auditor de saldos de las 2:00 a. m. no debería verse afectado (pasar una comisión de vendedor no cambia montos ni crea duplicados); vigilar la primera noche tras encender la reasignación. Staging no cambia. Pruebas `vitest` de producción: 2 nuevas y 1 ajustada. Detalle en la sección 8 del guion.

## Notas para la Fase 9 (producción)

- La migración de producción será `323_clientes_creado_por.sql` (misma lógica; se revisará que existan los disparadores `trg_clientes_updated` y la cámara con los mismos nombres).
- El cambio de `handleCrearCliente` se copia a `api/handlers/clientes.js` **en el mismo paso** que la migración 323.
- Fase 5: migración `326_clientes_parecidos.sql` (incluye la regla de teléfono de trabajador) (usa `UNIQUE NULLS NOT DISTINCT`: requiere PostgreSQL 15+; staging y producción son 17.6: compatible). Interruptor `CLIENTES_ANTIDUPLICADO_MODO`: día 1 en `avisar`; tras 3–5 días sin quejas, `bloquear`. El teléfono `+584125331209` resultó ser de un trabajador (decisión del dueño, 2026-11-29): ya no está en la lista de relleno, lo cubre la regla general de teléfono de trabajador.
- Fase 7: migración `327_clientes_informes_revision.sql`. Necesita que antes estén la 325 y la 326 (usa sus funciones y la lista de relleno). Copiar la ruta, la ventana y la consulta.
- Fase 6: no lleva migración. Copiar `errorTipoDocumento` y los cambios del formulario; agregar `TIPO_DOCUMENTO_ESTRICTO` al `wrangler.toml` de producción **apagado** y encenderlo en el encendido por etapas. Antes de encenderlo conviene avisar al equipo: los 130 clientes cruzados pedirán corrección al editarlos.
- Fase 4: migración `325_clientes_rif_normalizado.sql`. Su comprobación previa se detendrá si producción tiene RIF repetidos tras normalizar (hoy: 0, incluidos inactivos).
- Fase 3: migración `324_reasignar_cliente_atomico.sql`; copiar handlers, ruta de vista previa y pantallas; agregar `REASIGNAR_MUEVE_COMISIONES` al `wrangler.toml` de producción **apagado** y encenderlo el día 1 del encendido por etapas. Producción ya tiene `isSameOriginRequest` en la reasignación: mantenerlo.
- La prueba de cobertura `auditoriaCoberturaOp110.test.js` solo lee la migración 321: al pasar `CREAR_CLIENTE` a producción habrá que hacer que lea también la 323.
- Detalle menor: cuando opera el "desarrollador virtual", "creado por" guarda su identificador especial (todo ceros), igual que ya ocurre hoy con el dueño.

## Pendiente

1. Fase 8 completa ([informe](OP-2026-113_fase8-ensayo-general.md)); la revisión en pantalla corrigió N51 y N52. Fase 9 **preparada** ([guion](OP-2026-113_fase9-runbook-produccion.md)); ejecutarla necesita tu "sí" escrito.
5. **Administración:** poner el teléfono real a los 6 clientes que tienen cargado el teléfono de un trabajador (listado en la sección "Teléfono de un trabajador en clientes"). No se cambiaron solos (regla G11).
2. La contraseña de `construacero-staging/.env.e2e.local` está vencida (no afecta al probador nocturno, que usa la guardada en GitHub; ya no hace falta para las pruebas de Claude).
3. Revisión visual en el navegador de las ventanas de reasignar (Fase 3), del aviso de cliente parecido (Fase 5), del selector Empresa/Persona (Fase 6) y de la ventana "Revisión" (Fase 7).
4. Fallas del programa anotadas en el registro de fallas: N45 a N50 ([REGISTRO-FALLAS-CODIGO.md](REGISTRO-FALLAS-CODIGO.md)).
