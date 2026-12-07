# Planeador semanal — más libertad para mover demanda (diseño corto)

Fecha: 2026-12-01 · Aprobado por Jarek ("me encanta") · Extiende `2026-11-30-planeador-semanal-design.md`.

## Por qué
Jarek tenía poca carga hoy y más mañana para el mismo destino y no pudo pasar la de mañana a hoy para llenar el camión. Hoy el planeador:
1. Bloquea adelantar Springhill / Factory Zero (`NO_ADVANCE`).
2. En vista Hoy/Mañana solo muestra ese día: traer demanda de otro día toma dos pasos (soltar en la tira de días, cambiar de vista, meter al camión).
3. Mueve por tarimas completas y rechaza lo que no cabe (`OVER_CAPACITY`).

## Metas (en las 3 vistas: Hoy, Mañana, Semana → detalle del día)
1. **Panel "Demanda de otros días"** junto a los camiones del día visto: pendiente de los demás días abiertos de la semana para las rutas del día (agrupado por día, parte, destino, piezas). Se arrastra directo a un camión del día visto (un paso) o se usa "Mover a…".
2. **Mover por piezas.** Al soltar en un camión o en "Mover a…" aparece un selector de cantidad con:
   - **Medio camión** = piezas para llenar hasta 50 % del camión destino (lo que falta para llegar a 0.5 de ocupación; si ya pasa de 0.5, medio camión de esta parte = 0.5 × capacidad de la parte).
   - **Camión completo** = piezas que faltan para llenar el camión destino al 100 %.
   - **Todas las piezas** = todo el bloque.
   - Cada opción se topa en las piezas disponibles del bloque; si dos opciones dan lo mismo (p. ej. el bloque es menor que medio camión) se muestra solo "Todas las piezas (N)". También un campo numérico libre.
   - Destino pendiente/día (no camión): solo "Todas" + número libre.
   - Si el destino no es un camión con capacidad conocida, solo "Todas" + número.
3. **"Mover a…" lista camiones de cualquier día abierto** (misma ruta) además de pendiente de cada día y "Quitar".
4. **Candados → avisos con confirmación** (`ConfirmDialog`):
   - Adelantar Springhill / Factory Zero: "Este destino normalmente no se adelanta. ¿Adelantar de todos modos?" (Jarek confirmó que sí se puede si él decide). `Llenar` sigue sin adelantar esas rutas automáticamente.
   - Pasarse de la capacidad: "El camión queda en X % (sobrecupo). ¿Mover de todos modos?". Si confirma, se mueve y la tarjeta muestra "Sobrecupo" en rojo (ya existe el badge).
   - Siguen siendo duros: día cerrado/embarcado como destino, y ruta distinta (`ROUTE_MISMATCH`).

## Modelo
- `MoveSource` acepta `pieces` (exactas) además de `pallets`; si viene `pieces` manda sobre `pallets` (tope: lo disponible).
- `movePallets(..., opts?: { allowAdvance?: boolean; allowOverCapacity?: boolean })`: sin opts se comporta como hoy (devuelve `NO_ADVANCE` / `OVER_CAPACITY`); con opts deja pasar. Invariantes de moves sin cambio (takeDemand, dueDay, moveIds).
- Helper puro `quantityOptions(plan, truckId, partCode, gmDestination, available)` → `{ half?: number; full?: number; all: number }` (opciones ya deduplicadas/topadas).
- Helper puro `otherDaysPending(plan, items, day, routes, lockedDays)` para el panel.

## No-metas
- Sin optimización automática; nada se mueve solo.
- Sin moves entre semanas.

## Le toca al constructor
Layout del panel (columna lateral en desktop, debajo en angosto), textos finos, pruebas.

---

## Ronda 2 (2026-12-01, pedida por Jarek con captura de la vista Hoy)

### A. "Quitar (no se embarca)" regresa al panel derecho
- Lo que se suelta en "Quitar (no se embarca)" (desde camión, pendiente o panel) aparece en el panel "Demanda de otros días" en un grupo **"No se embarca"** (arriba del panel, en gris con texto tachado o etiqueta "Quitado"), agrupado por día original (dueDay), ruta, parte y destino, con sus piezas.
- Desde ahí se arrastra a un camión del día visto (con el selector de cantidad) o se usa "Mover a…" (camión de un día abierto o pendiente de un día abierto). Al hacerlo se agrega un move de regreso desde REMOVED (cap: lo quitado de ese bucket), así deshace exactamente lo quitado; aplica avisos de adelanto/sobrecupo igual que siempre.
- Modelo: `effectiveDemand` / `simulateDemand` deben aceptar moves con `fromDay: 'REMOVED'` (bucket de lo quitado por parte+destino+dueDay). Helper puro `removedDemand(plan)` → lista de buckets quitados con piezas netas > 0.

### B. Llenar / Llenar a la mitad preguntan con qué pieza
- Al picar Llenar o Llenar a la mitad se abre un diálogo "¿Con qué pieza lo lleno?":
  - **Destacadas** primero: piezas que normalmente van a esa ruta = las que tienen demanda EDI esta semana en esa ruta + las de la hoja Etiquetas / lista de códigos para destinos de esa ruta. Cada una muestra piezas pendientes hoy y en la semana.
  - Opción **"Automático (como antes)"**: el comportamiento actual de Llenar.
  - Buscador para **cualquier pieza** del catálogo (lista de códigos GM + partes de la app); si la ruta tiene varios destinos GM (p. ej. Springhill / Factory Zero) se elige el destino.
- Con una pieza elegida se llena el camión hasta la meta (100 % o 50 %) solo con esa pieza: primero su pendiente de ese día, luego adelanta de días siguientes (respeta el aviso de Springhill/Factory Zero con confirmación) y lo que falte es **extra** (azul), aunque pase la demanda de la semana — sin pedir otra confirmación extra porque Jarek ya eligió la pieza. Piezas por tarima/capacidad por la regla de la parte; si la pieza no tiene piezas por tarima conocidas, pedir el número de piezas a cargar.

---

## Ronda 3 (2026-12-01 11:30)

### A. Pasar carga de mañana (o de cualquier día) a hoy
Jarek: "para el plan de mañana tengo x piezas, podría enviarlas hoy, y el planificador no me deja quitarlas del plan de mañana y pasarlas al de hoy".
Hallazgo: el modelo/store sí mueven una línea de un camión de mañana a un camión de hoy (probado), pero la UI no lo hace evidente: el panel "Demanda de otros días" solo muestra *pendiente*; lo que mañana ya está acomodado en camiones no aparece en la vista Hoy.
- El panel derecho muestra por cada otro día abierto, además del pendiente, lo que **ya está en camión** ("En camión 1 San Luis Potosí"), como chips arrastrables (fuente `line`) a un camión de hoy, al pendiente de hoy o a "Quitar", con el selector de cantidad (medio / completo / todas / piezas).
- En vista Mañana (y en el detalle de cualquier día que no sea hoy) cada chip de camión y de pendiente tiene acción rápida **"Pasar a hoy"**: abre el selector de cantidad con destinos = camiones de hoy de esa ruta + "Pendiente de hoy". Si hoy no tiene camión de esa ruta, ofrece "Agregar camión hoy y cargar" (sube el conteo a 1 y carga ahí).
- Después de mover, el día origen no se rellena solo con demanda de otros días (nada se mueve solo), pero su camión sí se puede rellenar con su propio pendiente al picar Llenar.
- Si hoy está cerrado/embarcado, la acción no aparece.

### B. EDI: adelantar por cantidad, no por porcentaje
En `EdiImportModal` (tabla "¿Cuánto adelantar? / Llenar camión") quitar 25% / 50%. Opciones por fila:
- **Pzas**: el campo numérico (ya existe), etiquetado "pzs".
- **Medio camión**: piezas para llegar al siguiente medio camión sobre lo que ya se pide hoy (capacidad/2 por la regla de la parte).
- **Camión completo**: lo que hoy es "1 cam." (llenar al siguiente camión completo).
- **2 camiones**: lo que hoy es "2 cam.".
- **Más camiones**: campo "___ camiones" (entero ≥ 3) → camión completo + (N−1) × capacidad.
- Se conservan "0" (sin adelanto) y "Todo". Todo topado en lo disponible de la semana. Si la parte no tiene capacidad conocida, solo 0 / Todo / pzs.
- Cada botón muestra las piezas que agrega, como hoy "(+N)".

---

## Ronda 4 (2026-12-01 15:17) — persistencia total, memoria de cambios, sincronía Plan del día ↔ Planeador

Jarek: (1) hay dos formas de organizar camiones (Plan del día: parte por parte y trailer por trailer; Planeador semanal) y quiere que estén **sincronizados**: lo que cambie en uno se ve en el otro. (2) El EDI "se pierde / se desactualiza" después de un rato: quiere una **memoria de cambios** y que **absolutamente todo se mantenga entre sesiones**. (3) **Solo él cambia cosas, manualmente.**

### Causa raíz del EDI perdido (confirmada leyendo el código)
`usePlanStore` (EDI cargado: `ediTodayOrders`, `ediTomorrowOrders`, `ediOriginalTodayOrders`, `ediUpcomingDays`, `ediLoadedFor`, `ediDemandByDate`, y el tablero `orders`/`plan`/`history`/`future`, `weeklySourceDay`) vive solo en memoria (Zustand sin persistencia). Al recargar/cerrar la pestaña se pierde; el planeador (que sí guarda camiones/moves) se queda sin demanda y muestra "Carga el EDI". Además `vite.config.ts` no fija el puerto: si el dev server cambia de puerto (5173 → 5174) el origen cambia y localStorage aparece vacío. Fijar `server: { port: 5173, strictPort: true }`.

### Fase A — Persistencia total + memoria de cambios
A1. **Persistir todo el estado de trabajo** en localStorage (versionado, `version` por clave, lectura defensiva): todo `usePlanStore` salvo funciones (EDI completo, demanda por fecha, tablero de hoy, fecha activa, trailers/orders, history/future, weeklySourceDay…), y en `useWeeklyPlanStore` lo que no sea derivable (planes por semana ya persisten; añadir undo/redo, vista y día seleccionados). Rehidratar al arrancar **antes** de que cualquier página corra `init` o auto-cargas; ninguna rehidratación puede disparar escrituras que pisen datos. Escritura con debounce corto y `flush` en `beforeunload`/`visibilitychange`.
A2. **Cuota**: si setItem falla (QuotaExceeded) mostrar aviso visible y persistente "No se pudo guardar (almacenamiento lleno)" con botón "Descargar respaldo"; nunca fallar en silencio. Los templates base64 ya ocupan espacio: medir uso y mostrarlo en la pantalla de historial.
A3. **Respaldo manual**: botones "Descargar respaldo" (un .json con TODAS las claves `tlp_*` y `tlp.*`) y "Restaurar respaldo" (con confirmación, antes guarda un respaldo automático del estado actual en memoria de cambios).
A4. **Memoria de cambios** (nueva, persistente, sin tope de 500 → hasta 5,000 entradas, rotando las más viejas): cada acción manual de Jarek escribe una entrada `{id, timestamp, origen: 'planeador'|'plan-diario'|'edi'|'documentos'|'respaldo', acción, resumen en español, día/semana afectada, antes→después compacto}`. Acciones mínimas: subir/reemplazar EDI (con diff: partes nuevas/quitadas/cambios de piezas por día), subir lista de códigos/plantillas, cambiar nº de camiones, Llenar (con pieza elegida), mover/quitar/regresar (piezas, de→a), adelantar, pasar a hoy, agregar/quitar camión, cambiar tipo de remolque, editar tablero de Plan del día (arrastrar tarima, agregar/quitar parte), descargar/guardar plan, restaurar. Reusar `AuditLogRepository` (extender `AuditActionType`) o crear `ChangeLogRepository` y migrar; no perder las entradas viejas del audit log.
A5. **Pantalla "Historial"** (nueva pestaña o panel): lista cronológica filtrable (por origen, día, texto), y por cada entrada de EDI/plan **"Restaurar a este punto"** — para eso guardar *snapshots* ligeros (solo del estado de trabajo, máx. 50, rotando) en puntos clave: antes de cada carga de EDI, antes de cada descarga/guardado de plan, antes de restaurar, y cada N acciones. Restaurar nunca borra la memoria; crea una entrada nueva "Restaurado a <fecha>" y un snapshot del estado previo.
A6. **EDI nuevo nunca pisa lo acomodado**: cargar un EDI reemplaza la demanda pero conserva camiones, moves y tablero; se guarda snapshot del EDI anterior y la entrada de memoria muestra el diff. Si el EDI nuevo quita demanda que ya estaba acomodada, queda como "sobra" (ya implementado) — no se borra nada.
A7. **Nada cambia solo**: auditar que ninguna rehidratación, init, syncDemand ni auto-carga modifique camiones/moves/tablero sin acción manual. Quitar la auto-carga del tablero desde el planeador (T9) en favor de la sincronía explícita de la Fase B.

### Fase B — Sincronía Plan del día ↔ Planeador (bidireccional)
Modelo: **el plan semanal es la fuente de verdad de qué va en cada camión de cada día**; el tablero de Plan del día es la vista detallada (trailer por trailer, tarima por tarima) del mismo día.
B1. **Planeador → Plan del día (en vivo)**: cuando cambia el plan semanal en un día D, el tablero de D (si D es el día que muestra Plan del día) se actualiza solo con los camiones/piezas del plan, **conservando** el acomodo manual de tarimas dentro de cada trailer para lo que no cambió (emparejar trailer ↔ camión por id estable; guardar `weeklyTruckId` en cada trailer del tablero). Si había cambios manuales del tablero aún no reflejados, no se pierden (ver B2: ya estarían en el plan).
B2. **Plan del día → Planeador (en vivo)**: cuando Jarek edita el tablero del día D (agrega/quita parte, arrastra tarimas entre trailers, cambia número de trailers, cambia piezas), se escribe de vuelta al plan semanal: los camiones de D en el plan pasan a reflejar el tablero (una línea por parte+destino por camión, `pinned`). Si el tablero tiene más piezas de una parte que la demanda del día D y hay pendiente de esa parte en días siguientes (y la ruta permite adelantar), se crean los **moves de adelanto** necesarios (acción explícita de Jarek, deshacible, con aviso "Se adelantaron X pzs de MIÉ"); si no hay de dónde, queda como "sobra"/extra (ámbar/azul). Rutas que no adelantan (Springhill/Factory Zero): queda como extra y avisa.
B3. **Un solo deshacer coherente**: una acción en cualquiera de las dos pantallas es un solo paso de memoria de cambios y de undo, sin bucles de sincronía (usar un origen/flag para no re-disparar).
B4. **Descargar/guardar** desde cualquiera de las dos usa exactamente los mismos datos (ya comparten `generateAndSaveGmPlan`); tras descargar, el día queda "Embarcado" en ambas pantallas.
B5. Días cerrados/embarcados siguen de solo lectura en ambos lados.

### Pruebas obligatorias
- Fase A: recargar (re-crear stores desde localStorage) conserva EDI, tablero, camiones, moves, undo; EDI nuevo no borra camiones y deja entrada con diff; quota error muestra aviso; respaldo descarga/restaura todas las claves; restaurar snapshot revierte y deja memoria; ninguna rehidratación escribe sobre datos.
- Fase B: cambio en planeador aparece en el tablero; cambio en tablero (mover tarimas entre trailers, agregar parte) aparece en el planeador con moves de adelanto cuando aplica; sin bucles (contar escrituras); un undo revierte ambos; día embarcado bloqueado en ambos.

### Le toca al constructor
Formato de snapshots/diffs, UI del historial, nombres de claves (prefijo `tlp.` y versión), debounce.

## Ronda 4b — camión suelto (Springhill/Factory Zero)

Jarek: "Factory Zero y Springhill normalmente NO se llenan, así que deja el número suelto con esas 2, tipo = 'No. de pallets enviados'".

- **Modelo**: la regla `SPRINGHILL_FACTORY_ZERO` lleva `looseLoad: true`; `isLooseLoad(destino GM | ruta | camión)` lo consulta. Un camión suelto no tiene capacidad: `truckOccupancy` = 0 (nunca lleno ni sobrecupo) y se cuenta con `truckPallets` / `palletsByDestination`. Mover, agregar camión y mover, rellenar/contar camiones, embarcado (`applyShipped`) y tablero (`placeOnBoard`) no validan ni reparten por capacidad: todo lo pedido cabe en el camión del día (el primero se lleva todo; no se parte por capacidad). `quantityOptions` solo da "todas" (+ número libre en piezas o tarimas). Llenar no aplica (sin meta): el store no cambia nada y dice por qué. `weekTotals.trucksMissing` para la ruta = días con pendiente y sin camión; `loadedPallets` = pallets enviados. El adelanto sigue bloqueado con confirmación.
- **Plan del día**: el trailer de ese camión lleva `looseLoad` (dominio: `LoadValidator` no marca sobrecupo) y muestra "N pallets enviados" con desglose por destino en lugar de la barra / %.
- **UI del planeador**: tarjeta de camión, celda de la semana, totales y "Pasar a hoy" muestran "N pallets enviados" (suma Springhill + Factory Zero, con desglose); sin Llenar / Llenar a la mitad (en su lugar "No se llena (carga suelta)" con la razón). Los colores de pendiente / sobra / retraso siguen (son de demanda). Las demás rutas no cambian.

## Ronda 4c — sin bloqueos; descargar = documentos de ese día

Jarek (MIÉ 2 mostraba "Embarcado: los camiones no cambian…" y no podía mover demanda): "necesito poder mover la disponibilidad al adelantar e incluso del día de hoy… no me dejes sin poder mover la demanda… si descargo hoy, esa es para la documentación de hoy, si descargo de mañana, esa es la documentación de mañana".

- **Ningún día se bloquea, nunca** (reemplaza B4 "queda Embarcado" y B5 "solo lectura"): días pasados, hoy, días descargados y semanas anteriores se editan igual en las 3 vistas y en el tablero de Plan del día — mover/adelantar/arrastrar de y hacia cualquier día, agregar/quitar/editar camiones, Llenar, deshacer/rehacer. Se quitaron `lockedDays`/`shipped`/`readOnly` del store y la UI, `DAY_LOCKED` de `movePallets`/`moveWarnings`/`otherDaysLoaded` (ya no reciben días bloqueados), `boardLockReason` del tablero y de la sincronía, y los textos/chips "Embarcado"/"Cerrado"/"Solo lectura".
- **Descargar ya no congela**: se eliminó `applyShipped` (reemplazaba los camiones del día por lo descargado y fijaba líneas). Descargar solo registra la descarga (`WeeklyDownloads.downloadedDays` → `downloaded` del store, `refreshDownloads()` no toca plan ni historial). El plan semanal sigue siendo la fuente de verdad; Plan del día "Hoy" sigue tomando los camiones del planeador aunque hoy ya se haya descargado.
- **Etiqueta informativa**: "Descargado <fecha/hora>" en la fila del día (Semana), en la zona de soltar, en el detalle del día y en Plan del día. Si el plan del día cambió después (`changedSinceDownload`: piezas por parte + destino GM contra las filas guardadas), "Cambió después de descargar: vuelve a descargar para actualizar los documentos". El botón "⬇ Descargar" siempre está (también semanas anteriores).
- **Descargar = documentos de ESE día**: `generateAndSaveGmPlan` guarda bajo la fecha D descargada (planeador: el día de la fila/detalle; Plan del día: hoy o el día próximo elegido), nunca "hoy" por omisión. Volver a descargar D sobrescribe las filas de D (conserva sus consecutivos de inicio) y la memoria de cambios deja "Plan GM (D) vuelto a descargar (documentos actualizados)" con lo anterior en `before`. Documentación lee `history[fecha elegida].rows` = la última descarga de esa fecha; descargar hoy no toca mañana y viceversa.
- Pruebas que asumían bloqueo se reescribieron para afirmar lo contrario (ver commit).

## Ronda 5 — todos los destinos, "+ Agregar pieza", vista Días y "✓ Ya enviada"

Jarek: (1) "Fort Wayne, Orion, Auburn, etc. no me deja meterlos al plan diario en el planificador semanal"; (2) "arriba donde dice Hoy, Mañana y Semana agrega otra pieza en la que pueda moverme entre los días"; (3) "marcar las de los días anteriores 'ya enviadas' con una palomita".

**Causa**: las rutas del planeador salían solo de la demanda del EDI y de los camiones guardados, y las rutas FedEx (Fort Wayne, Orion, Burton) se apartaban como texto ("va por FedEx · N pzs") sin camiones. Auburn (`GM AUBURN HILLS` → `AUBURN`) existía como destino GM pero sin regla de embarque.

1. **Todas las rutas conocidas** (`knownRouteKeys`): reglas de embarque + destinos GM conocidos (Auburn incluido) + destinos de Documentación (lectura sin escribir) + lista de códigos + hoja Etiquetas + destinos del tablero que son GM (los de ejemplo Saltillo/Laredo/Monterrey no) + EDI + camiones. Un destino nuevo que Jarek agregue en Documentación o en la lista de códigos aparece solo como ruta (nombre = su llave). Todas con camiones por día (+/−) en Semana y en el detalle; FedEx ya no se aparta (solo la etiqueta "(FedEx)").
2. **Sin capacidades inventadas**: `isLooseLoad` también es verdadero para reglas `loadMode: 'asOrdered'` (Fort Wayne, Orion, Burton) y para rutas sin regla (Auburn, nuevas): mismo comportamiento de carga suelta que Springhill / Factory Zero ("N pallets enviados", sin %, sin Llenar, sin sobrecupo). Antes una ruta sin regla suponía 26 tarimas por camión; ya no. `canAdvance` de cada regla se respeta (solo Springhill / Factory Zero pide confirmación al adelantar).
3. **"+ Agregar pieza"** por ruta y día (detalle): buscador de cualquier pieza (lista de códigos, partes de la app, Etiquetas, EDI, o una pieza nueva escrita), destacadas de la ruta, cantidad en piezas o tarimas (si hay piezas por tarima conocidas) y camión (uno del día o "Camión nuevo"). Modelo `addPieceToTruck`: primero cubre el pendiente de esa parte ese día (línea fijada), lo demás es extra (azul, fijada); no adelanta de otros días. Store `addPiece`: un paso de deshacer (camión nuevo + pieza), memoria `PIECE_ADDED`, sincronía con el tablero y descarga (las líneas extra van en el Plan del Día GM). En camiones con capacidad avisa sobrecupo antes ("¿Agregar de todos modos?").
4. **Vista "Días"** (4ª opción del selector): el mismo detalle del día con navegación ‹ › y pestañas LUN–SÁB; cada día dice "⚠ N tar" si tiene pendiente u "OK". `planDay` se guarda (`tlp.weeklyUi`); al cambiar de semana se usa el mismo día de la semana; sin elegir = hoy. Hoy / Mañana / Semana no cambian.
5. **"✓ Ya enviada"** (solo informativo; fecha < `today` del planeador; hoy no): en el panel "Demanda de otros días" (bloques "En camión…" de días anteriores y sus chips), en las tarjetas de camión del detalle de un día anterior (más "✓ Ya enviado" junto al título del día) y en las celdas de Semana con carga. Nada se bloquea.

## Ronda 6 — EDI nuevo actualiza de hoy en adelante

Jarek (mié 2 dic): "ayer sí había demanda para hoy de Ramos pero hoy ya no hay; ya subí el EDI de hoy y sigue apareciendo que hay demanda de Ramos para hoy… que se guarde la información de los días anteriores pero que del día que se suba un nuevo EDI en adelante se actualice".

**Causa raíz** (dos piezas): (1) el modal EDI solo dejaba "Aplicar" si el archivo traía pedidos para hoy (`canApply = pedidos de hoy > 0 || adelanto > 0`); un EDI donde hoy ya no piden nada (justo el caso de Ramos 200 → 0) no se podía aplicar y se quedaba la demanda vieja. (2) `applyEdi` reemplazaba toda `ediDemandByDate` por la del archivo: borraba el historial de días anteriores (y con él la demanda de origen de moves de días pasados) en vez de reemplazar solo de hoy en adelante.

- **Regla** (`mergeEdiDemandFromDay`): al cargar el EDI el día D (fecha real del día en que se sube, `todayYYYYMMDD()`, no el lunes siguiente), D en adelante = exactamente el EDI nuevo (lo que ya no viene = 0, las cantidades cambian); días < D = historial que ya estaba (el EDI nuevo no los toca; si no había EDI previo se toman del archivo). Se guardan 62 días de historial antes de D.
- **Modal**: se aplica con cualquier archivo leído, aunque hoy no traiga pedidos. Al aplicar avisa "Se actualizó la demanda de HOY en adelante: GM 84512345 hoy: 200 pzs → 0; … Lo ya acomodado no se tocó…" (`ediForwardNotice`).
- **Memoria de cambios**: la entrada `EDI_UPLOADED` dice "demanda de hoy en adelante", su diff solo trae cambios de D en adelante y `details` lista lo que bajó/ya no viene y lo que subió por día (`ediForwardDetails`). Se conservan la foto "antes" y el diff compacto.
- **Lo acomodado no se toca** (A6 sigue): camiones, moves y tablero quedan igual. Lo acomodado sin demanda se ve como "Sobra N pzs" (ámbar) en el planeador y, en Plan del día, un aviso "Sobra hoy (acomodado sin demanda en el EDI de hoy)" (`surplusPartsFor`). Los moves que dependían de demanda que desapareció siguen guardados, pero `simulateDemand` los topa a lo que hay: sin demanda fantasma.

## Ronda 7 — hoy siempre es hoy

Jarek (vie 4 dic): "cuando quiero abrir el plan de la semana corriente me manda a la siguiente (hoy viernes 4 quería hacer modificaciones pero me mandó al viernes 11)… debería ser la del 4 porque hoy es 4".

**Causa raíz**: la regla original (specs 2026-11-30 y 2026-12-01) decía "viernes/sábado/domingo → semana siguiente". `planningWeek(hoy)` abría la semana del lunes siguiente desde el viernes; `todayViewDay` caía en ese lunes y la vista Días (mismo día de la semana del `planDay` guardado) en el viernes 11. Además el `tlp.weeklyUi` guardado (semana del 7 dic) no se validaba contra la semana abierta, y la fecha por omisión del tablero usaba UTC (después de las 6 pm daba mañana).

- **Regla**: "hoy" es el día real, viernes y sábado incluidos; la semana LUN–SÁB abierta es la que contiene a hoy. Solo el **domingo** (no es día de envío) cuenta como el lunes siguiente (`planningToday`, `planningWeek`).
- **Mañana** = siguiente día de envío (`nextShippingDay`): lun–vie → mañana, sábado → lunes, domingo → martes. En sábado la pestaña Mañana abre la semana siguiente (solo vista); Hoy siempre regresa a la semana de hoy. Si al recargar la vista guardada es Mañana y el lunes es de otra semana, se queda en la semana de hoy con "Ir a mañana".
- **Semana siguiente a mano**: › ya no está deshabilitado (el viernes/sábado se planea la semana que sigue). Una semana vacía no se guarda hasta que se edite. Volver a entrar a la pantalla en la misma sesión respeta la semana elegida; recargar o cambiar de día arranca en la semana de hoy.
- **Lo guardado no manda a otra semana**: al abrir, deshacer/rehacer y día seleccionado solo se conservan si el `weekKey` guardado es el de la semana de hoy y el día cae en ella; `planDay` (vista Días) se descarta si no es de esta semana.
- **Plan del día**: "Hoy", "Tomar del planeador", "Generar Hoy", EDI (`loadedFor`, `mergeEdiDemandFromDay`) ya usaban `todayYYYYMMDD()` real; con la semana de hoy abierta, la sincronía tablero ↔ planeador funciona el viernes/sábado. La fecha por omisión del tablero ahora es local.
- Nada cambia solo en los datos: solo vista y fechas.
