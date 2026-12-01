# OP-2026-126 — Diagrama de flujos del sistema (actualizado) y auditoría de cada flujo

**Fecha:** 2026-11-30 (publicado 2026-12-01; antes borrador OP-2026-122, renumerado porque ese número lo tomó otro caso) · **Tipo:** documentación + auditoría de solo lectura (no se cambió nada del sistema ni de la base de datos) · **Caso:** OP-2026-126

## En resumen

- **Sí existía un diagrama**: el "Mapa del negocio" de [OP-2026-015](OP-2026-015_mapa-de-negocio.md) (7 de noviembre). Era correcto pero muy general y **le faltaban** la venta rápida, el cobro a destino (COD), los préstamos, las devoluciones parciales, el pago de fletes, el Kardex, la cuenta de proveedores y las tareas automáticas. Además decía que el inventario se descuenta "al entregar", y hoy se descuenta **al aprobar**.
- Este documento trae el **diagrama completo y al día** (8 dibujos, uno por flujo). El mapa de OP-015 se actualizó y ahora apunta aquí.
- Se auditó cada flujo leyendo el código y consultando la base de producción **solo para mirar**. Resultado: **6 fallas nuevas del programa (N53–N58)**, ninguna con daño real visto en producción, **1 falla vieja que sigue abierta (N41)** y **3 asuntos de datos** que conviene limpiar (despachos viejos sin aprobar).
- **Actualización 2026-12-01:** las fallas **N55, N56, N57 y N58** (más 3 fallas encontradas al revisar "Reutilizar despacho") **ya fueron corregidas y publicadas en producción en [OP-2026-124](OP-2026-124_correccion-n55-n56-n57-n58-staging.md)** (solicitud #131, migración `330`). Quedan pendientes de decisión **N53**, **N54**, **N41** y los **95 despachos pendientes de más de 30 días** ($88.471).

## Glosario rápido

- **Servidor:** el programa en la nube que recibe cada botón que se pulsa y decide si se permite. La pantalla puede esconder un botón, pero si el servidor no lo bloquea, alguien con conocimientos podría hacerlo igual "por la puerta de atrás".
- **Base de datos:** el archivo central donde se guardan clientes, ventas, inventario y pagos.
- **Transacción (o "todo o nada"):** varios cambios que se guardan juntos; si uno falla, no se guarda ninguno. Como una transferencia bancaria: o sale y entra el dinero, o no pasa nada.
- **Kardex:** el cuaderno de entradas y salidas del inventario.
- **CxC (cuenta por cobrar):** lo que el cliente debe.
- **COD / "Cobro a destino":** el cliente paga cuando le llega la mercancía.

---

## 1. Vista general: de la compra a la entrega

```mermaid
flowchart TD
    P[Proveedor] -->|Orden de compra| OC[Orden de compra<br/>supervisor / jefe]
    P --> CXP[Cuentas por pagar al proveedor]
    P -->|llega mercancía| INV[(Inventario + Kardex)]

    V[Vendedor] --> COT[Cotización]
    V --> VR[Venta rápida<br/>cotización aceptada + despacho en un paso]
    COT -->|cliente acepta| DES[Despacho PENDIENTE]
    VR --> DES

    DES -->|Administración aprueba| APR[Despacho APROBADO<br/>sale del inventario]
    APR -->|Logística entrega| ENT[Despacho ENTREGADO]

    APR -.->|crédito o COD| CXC[Cuentas por cobrar]
    ENT --> COM[Comisión del vendedor]
    ENT --> FLE[Pago de flete al transportista]
    ENT -.-> DEV[Devolución parcial / préstamo / reabrir]
    CXC --> COB[Cobranza: abonos, saldo a favor, aviso 8 a. m.]
    ENT --> FIN[Cierre diario a Nómina y Finanzas]
```

## 2. Roles: quién puede hacer qué (según el servidor)

| Acción | vendedor / sin comisión | supervisor | administración | jefe | logística | desarrollador |
|---|---|---|---|---|---|---|
| Crear cotización / despacho de lo **propio** | ✅ | ✅ | ✅ (de cualquiera) | ✅ (de cualquiera) | — | ✅ |
| Aprobar despacho (sale inventario) | — | — | ✅ | ✅ | — | ✅ |
| Marcar entregado | — | — | ✅ | ✅ | ✅ | ✅ |
| Devolver a pendiente (con motivo) | — | — | ✅ | ✅ | ✅ | ✅ |
| Anular despacho pendiente | solo el propio | solo el propio | ✅ | ✅ | — | ✅ |
| Devolución parcial | — | — | ✅ | ✅ | ✅ | ✅ |
| Editar productos / pago / descuentos de un despacho | — | — | ✅ | ✅ | — | ✅ |
| Abonos, revertir abonos o cargos, conciliar COD | — | — | ✅ | ✅ | — | ✅ |
| Préstamos: registrar devolución o facturar | — | — | ✅ | ✅ | — | ✅ |
| Pagar o revertir flete del transportista | — | — | ✅ | **—** (ver nota) | — | ✅ |
| Cuentas por pagar a proveedores | — | ✅ | ✅ | ✅ | — | ✅ |
| Inventario: entradas, conteo, transformación, precios masivos | — | — | ✅ | ✅ | — | ✅ |

> **Nota:** el jefe **no** puede pagar fletes (solo administración y desarrollador), cuando en todas las demás acciones de dinero sí puede. No es una falla segura; queda como pregunta para el dueño (mejora 6).

## 3. Estados de una cotización

```mermaid
stateDiagram-v2
    [*] --> borrador: vendedor guarda
    borrador --> enviada: enviar (el dueño o administración)
    enviada --> aceptada: se crea el despacho
    enviada --> rechazada: cliente no acepta
    enviada --> borrador: reabrir (si no tiene despacho)
    aceptada --> borrador: reabrir (si no tiene despacho)
    enviada --> nueva_version: crear versión (la anterior queda anulada)
    rechazada --> nueva_version
    nueva_version --> borrador
    borrador --> anulada: 30 días sin movimiento (limpieza nocturna)
    enviada --> vencida: 30 días sin movimiento (limpieza nocturna)
    anulada --> [*]: se borra al año, con copia en auditoría
    vencida --> [*]: se borra al año, con copia en auditoría
    rechazada --> [*]: se borra al año, con copia en auditoría
    note right of aceptada: Las aceptadas nunca se limpian
```

## 4. Estados de un despacho (el corazón del sistema)

```mermaid
stateDiagram-v2
    [*] --> pendiente: crear despacho / venta rápida
    pendiente --> despachada: APROBAR (administración, jefe)<br/>−inventario + Kardex + cargo CxC
    pendiente --> entregada: entrega directa<br/>(solo por servidor, ver N53)
    despachada --> entregada: ENTREGAR (logística)<br/>comisión + CxC
    pendiente --> anulada: anular con motivo<br/>(se decide qué pasó con el dinero anotado)
    despachada --> pendiente: devolver con motivo<br/>+inventario de vuelta
    despachada --> anulada: anular<br/>+inventario de vuelta
    entregada --> pendiente: reabrir con motivo<br/>(se decide qué hacer con los pagos)
    entregada --> despachada: revertir entrega (administración, jefe)
    anulada --> pendiente: reutilizar (crea uno nuevo)
```

**Frenos que el sistema ya tiene antes de devolver o anular:** no deja si el flete ya se pagó al transportista, si la comisión del vendedor ya se pagó, si el cliente ya gastó el saldo a favor que dejó una devolución, si hay préstamos ya devueltos o facturados, o (en "aprobado") si hay cobros reales anotados.

## 5. El dinero: forma de pago, CxC y cobranza

```mermaid
flowchart TD
    FP{Forma de pago del despacho} -->|Contado: efectivo, Zelle,<br/>pago móvil, transferencia, punto| OK[Pagado al momento]
    FP -->|Cta por cobrar<br/>exige días de vencimiento| CA[Cargo de crédito en CxC]
    FP -->|Cobro a destino COD| CC[Cargo COD en CxC]
    FP -->|Saldo a favor| SF[Se descuenta del saldo a favor<br/>no puede pasar del disponible]
    FP -->|Pagó de más con vuelto a favor| CR[Crédito a favor del cliente]
    CA --> AB[Abono de administración]
    CC --> CON[Conciliar COD al recibir el pago]
    AB --> SAL[Saldo del cliente recalculado]
    CON --> SAL
    SF --> SAL
    CR --> SAL
    SAL --> AV[Aviso de cobranza 8:00 a. m. a jefe y administración]
    SAL --> AUD[Auditor de saldos 2:00 a. m. en producción]
```

- Los cargos de crédito se crean **al aprobar** y, si faltara alguno, **al entregar** (el sistema evita duplicarlos).
- Los cobros se pueden revertir (queda rastro) y el saldo se recalcula siempre desde los movimientos.
- Desde **[OP-2026-123](OP-2026-123_abono-sobrante-cxc-staging.md)**, los abonos también admiten **pagos combinados** (varios métodos en un mismo abono) y **sobrante** (pasarlo a saldo a favor, entregarlo como vuelto o ajustar a deuda exacta), con anulación en pareja.

## 6. Inventario y Kardex

```mermaid
flowchart LR
    E1[Entrada por lote / compra] --> STK[(Stock)]
    E2[Conteo físico] --> STK
    E3[Transformación<br/>ej. cortar cabilla] --> STK
    E4[Revertir un movimiento del Kardex] --> STK
    APR[Aprobar despacho] -->|−| STK
    ED[Entrega directa desde pendiente] -->|−| STK
    RV[Devolver o anular despacho aprobado] -->|+| STK
    DP[Devolución parcial] -->|+| STK
    PR[Préstamo devuelto] -->|+| STK
    STK --> K[Kardex: cada cambio deja una línea]
    STK -.->|si queda bajo o negativo| AL[Alerta de stock en el despacho<br/>la aprobación NO se bloquea]
```

## 7. Préstamos y devoluciones después de entregar

```mermaid
flowchart TD
    ENT[Despacho entregado] --> DPAR[Devolución parcial<br/>administración, jefe, logística]
    DPAR --> INV1[+ inventario]
    DPAR --> SFV[Saldo a favor o rebaja de la deuda]
    ENT --> PRE[Productos marcados como préstamo]
    PRE -->|el cliente lo devuelve| DEVP[Registrar devolución<br/>+ inventario]
    PRE -->|el cliente se lo queda| FACT[Facturar préstamo<br/>se vuelve venta]
    ENT --> REAB[Reabrir el despacho]
    REAB -->|tiene pagos| DEC{¿Qué hacer con el dinero?}
    DEC --> MAN[Mantenerlo en el despacho]
    DEC --> SAF[Pasarlo a saldo a favor]
```

## 8. Transportistas y fletes

```mermaid
flowchart LR
    DES[Despacho con transportista,<br/>vehículo y flete] --> ENT[Entregado]
    ENT --> REP[Reporte del transportista]
    REP --> PAG[Pagar flete<br/>administración, desarrollador]
    PAG --> MARCA[Despacho marcado flete pagado]
    MARCA -.->|para devolver o anular el despacho| REVP[Primero revertir el pago del flete]
```

## 9. Tareas automáticas (sin que nadie pulse nada)

| Hora (Venezuela) | Qué hace | Dónde |
|---|---|---|
| 8:00 a. m. | Aviso de cobranza a jefe y administración | servidor (`wrangler.toml`) |
| 11:00 p. m. | Limpieza de cotizaciones (vencer / anular a los 30 días, borrar al año con copia) y borrado de fotos de seguimiento viejas | servidor (`wrangler.toml`) |
| 12:00 a. m. (L–S) | Verificador diario de ventas reales en staging | `verificador-diario-staging.yml` |
| 1:00 a. m. | Probador nocturno completo en staging + monitor de Kardex | `staging-e2e-nightly.yml` |
| 2:00 a. m. | Auditor de saldos y comisiones en producción | `auditor-saldos-main.yml` |
| A pedido | Cierre diario hacia Nómina y Finanzas (lo pide ese sistema con su clave) | `finanzas-sync.js` |

---

## 10. Auditoría de cada flujo

### 10.1 Fallas nuevas del programa

| Código | Gravedad | Flujo | Qué pasa (en palabras simples) | ¿Pasó en producción? |
|---|---|---|---|---|
| **N53** | Importante | Despacho | El servidor deja que **logística marque "Entregado" un despacho que nadie aprobó** (de Pendiente directo a Entregado). La pantalla no muestra ese botón, pero el servidor no lo impide. El inventario sí se descuenta bien. | No: 0 entregas directas en el Kardex. |
| **N54** | Importante | Cotización | **"Reabrir" una cotización** (volverla borrador) no revisa quién la pide: cualquier usuario con sesión, de cualquier rol, puede reabrir la cotización de otro vendedor. "Enviar" y "Crear versión" sí revisan que seas el dueño o administración. | No hay forma de saberlo: esta acción no deja anotación en la auditoría. |
| **N55** | Importante | Despacho | Al **crear un despacho**, el servidor copiaba los productos de la cotización sin revisar si la copia se guardó; si fallaba, al aprobarse **no descontaba inventario**. | Un caso: #4028 (18-oct, $400, registro de prueba). **Resuelta en producción en OP-2026-124 (#131, migración 330).** |
| **N56** | Menor | Cotización / venta rápida | La cotización pasaba a **"aceptada" antes** de validar y terminar de crear el despacho. | 10 cotizaciones viejas (mayo–11 de agosto). **Resuelta en producción en OP-2026-124 (#131).** |
| **N57** | Importante | Devolver / anular un despacho **aprobado** | El inventario volvía en transacción segura, pero **borrar la deuda (CxC), la comisión y guardar el motivo/COD se hacía aparte** ("no crítico"). | No: 0 deudas vivas en despachos anulados. **Resuelta en producción en OP-2026-124 (#131, migración 330).** |
| **N58** | Menor | Permisos pantalla vs. servidor | **"Reutilizar despacho"** no se mostraba a administración ni a supervisor (aunque el servidor sí les dejaba), la etiqueta interna `esSupervisor` en pantalla en realidad significaba `jefe`, un mensaje de error decía "supervisor" cuando no puede, la auditoría de `ACTUALIZAR_DESPACHO` grababa el rol fijo `'supervisor'` y había un botón muerto en cotizaciones. *(Nota: en la auditoría profunda se descartaron 2 falsas alarmas del borrador inicial sobre "Anular" y tarjeta de cotización.)* | Solo confusión visual y en auditoría. **Resuelta en producción en OP-2026-124 (#131).** |

### 10.2 Falla vieja que sigue abierta

- **N41 (Grave, de [OP-069](OP-2026-069_cotizaciones-que-desaparecen.md)):** "Reinicio operativo", "Borrado total" y "Restaurar respaldo" borran las ventas, despachos y cobros de toda la empresa. En pantalla solo los ve el desarrollador, pero **el servidor también se los permite a administración y jefe**. Se revisó hoy el código: sigue igual. Sin rastro de uso en producción.

### 10.3 Asuntos de datos (no son fallas del programa)

| Código | Qué se encontró | Riesgo | Sugerencia |
|---|---|---|---|
| **D1** | **95 despachos pendientes con más de 30 días** ($88.471). Entre ellos, **26 de mayo (#207 al #266, $16.697) sin productos guardados** (son de antes de que existiera la copia de productos). | Si alguien aprueba uno de los 26 hoy, **no descuenta inventario** y se crea la deuda igual. Los 95 ensucian la lista de "por aprobar". | Revisar con administración y anular los que ya no van (con motivo). |
| **D2** | **#1930 ($414) y #1933 ($23,04)**, aprobados el 25 de julio, antes de que el inventario se descontara al aprobar: no tienen salida en el Kardex. | Si se entregan, **no descuentan** inventario; si se devuelven a pendiente, **suman** inventario que nunca salió. | Decidir con administración: anularlos o corregirlos a mano con un movimiento de Kardex. |
| **D3** | **#4028**: registro de prueba ("Item fixture smoke COD 14", $400, entregado) en producción. | Infla ventas en $400 en los reportes de octubre. | Confirmar y anular o borrar con copia. |

### 10.4 Lo que se revisó y está bien

- Aprobar, entregar, devolver y reabrir un **entregado** se hacen en "todo o nada", con protección contra doble clic.
- La entrega directa (N53) descuenta bien el inventario; el problema es solo quién puede hacerla.
- Revertir un despacho con préstamos ya devueltos o facturados está bloqueado **en la base de datos** (no solo en el servidor).
- No hay despachos duplicados: la base no deja dos despachos para la misma cotización.
- El saldo del cliente siempre se recalcula desde los movimientos; borrar un abono de saldo a favor lo devuelve.
- Todas las acciones de dinero e inventario revisan el rol en el servidor (salvo N53, N54 y N41).

### 10.5 Mejoras sugeridas

1. **Cerrar N53 y N54** en el servidor (cambio pequeño): entrega directa solo para administración/jefe, y "reabrir" con la misma revisión de dueño que "enviar", más una anotación en la auditoría.
2. **N55 y N56:** que crear despacho revise que los productos se guardaron y, si algo falla, deshaga todo (como ya hace la venta rápida con los productos).
3. **N57:** pasar "devolver/anular un aprobado" a una sola transacción, igual que ya se hizo para los entregados.
4. **N58:** que la pantalla y el servidor usen **una sola lista de permisos** compartida, para que no se vuelvan a desalinear.
5. **Aviso de despachos viejos:** igual que existe la limpieza de cotizaciones, un aviso semanal a administración de los despachos pendientes de más de 30 días (D1).
6. **Pregunta al dueño:** ¿el jefe debe poder pagar fletes? Hoy no puede.
7. **N41:** limitar en el servidor las herramientas de borrado al desarrollador (y, mejor aún, apagarlas en producción).

## 11. Impacto en los probadores automáticos (regla OP-2026-105)

Este caso **no cambia nada** del sistema, así que no afecta a ningún probador. Cuando se arreglen las fallas:

- **Probador nocturno (staging, 1:00 a. m.):** conviene agregar pruebas de N53 (logística no puede entregar un pendiente), N54 (otro vendedor no puede reabrir) y N55 (crear despacho sin productos debe fallar).
- **Auditor de saldos (producción, 2:00 a. m.):** ya cubre el riesgo de N57 (deuda viva en despacho anulado); no necesita cambios.
- **Pruebas de código (`vitest`):** los arreglos de permisos (N53, N54, N58) necesitan pruebas nuevas.
- **Verificador diario y avisos programados:** sin impacto.

## 12. Qué tienes que hacer tú

1. **Decidir si arreglamos** las fallas N53–N58 (y N41). Se harían primero en staging (la copia de pruebas) y después en producción.
2. **Pedir a administración** que revise la lista de los 95 despachos pendientes viejos (D1) y los #1930 / #1933 (D2), para anular lo que ya no va.
3. **Responder** si el jefe debe poder pagar fletes.

## Cómo se hizo

- Lectura del código del servidor (`worker.js`, `api/handlers/despachos.js`, `cotizaciones.js`, `cxc.js`, `cod.js`, `clientes.js`, `inventario.js`, `transportistas.js`, `proveedores.js`, `admin.js`, `api/lib/limpiezaCotizaciones.js`) y de las pantallas `DespachoCard.jsx`, `CotizacionCard.jsx` y `ConfiguracionView.jsx`.
- Consultas **solo de lectura** a la base de producción: definiciones vigentes de `confirmar_entrega_finanzas_idempotente`, `confirmar_entrega_inventario_atomica` y `revertir_despacho_inventario_atomica`, y conteos de despachos sin productos, entregas directas, cotizaciones aceptadas sin despacho, deudas en despachos anulados y despachos pendientes por antigüedad.
- No se cambió ningún dato ni código.

## Estado

- Documento publicado. Diagrama de [OP-2026-015](OP-2026-015_mapa-de-negocio.md) actualizado. Fallas N53–N58 anotadas en el [registro de fallas](REGISTRO-FALLAS-CODIGO.md).
- **N55, N56, N57 y N58:** resueltas en producción en [OP-2026-124](OP-2026-124_correccion-n55-n56-n57-n58-staging.md) (#131).
- **N53, N54, N41 y limpieza D1–D3:** pendientes de aprobación.
