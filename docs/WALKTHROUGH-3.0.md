# Weekly Load Planner — 3.0 (walkthrough)

Versión 3.0 = 2.0 + todo el ASN. Pruebas: 483 en verde, tipos, lint y build limpios.

## Qué cambió respecto a la 2.0

| Tema | 2.0 | 3.0 |
|---|---|---|
| ASN | Solo cuadritos EAS / ASN / Prisma manuales | Botón **ASN** por envío: descarga el CSV DESADV con el nombre del envío (GMS261206, GMP261217…) y marca el cuadrito solo |
| Candado | — | El botón queda bloqueado hasta bajar Etiquetas, PL, CI y BOL del envío **y** elegir la hora real de salida |
| Hora | — | "Hora de salida" manual por envío (se guarda), formato `AAAAMMDD-HHMM` |
| Pesos | — | Los del CI generado (17000 en el CI = 17000-KG en el ASN) |
| Caja y sello | Solo BOL | El ASN toma lo último capturado; el equipo siempre va `TE-<No. de caja>` |
| EDI 830 | No se leía | Se carga desde "Datos del ASN": PO, tipo de paquete, dock, modelo y acumulado |
| EDI diario (DELJIT) | — | Actualiza el acumulado; también se toma solo al importar el EDI del día |
| Acumulado | — | 830/DELJIT (gana la fecha más nueva) + ASN generados después + el envío; las partes repetidas acumulan renglón por renglón |
| Resumen del día | — | Columna **Acumulado** del EDI, editable a mano |
| Datos por destino | — | Tabla editable: planta, SCAC, Carrier's Ref, UOM, método, nivel de empaque, dock y tipo de paquete, precargada con los ASN reales; Dock y Tipo paquete se muestran del 830 (azul, tiene prioridad) |
| Burton | Excepción de PO en código | Sin excepción; planta 17177 (alterna 17798); ASN en el **formato viejo** GMCSVFLAT de 28 columnas |
| Alarma | — | Lista de POs y STD que no coinciden entre Etiquetas y 830 |

## Cómo se usa

1. Importa el EDI del día como siempre (el acumulado se actualiza solo).
2. En Documentación abre **Datos del ASN** y carga los 830 de las plantas (una vez, o cuando GM los actualice).
3. Revisa lo amarillo (falta capturar). Burton y Fort Wayne piden Carrier's Ref/SCAC por envío.
4. Descarga Etiquetas, PL, CI y BOL del envío, elige la hora real de salida y baja el ASN.
5. Si falta un dato, el ASN sale con la columna vacía y un aviso que dice cuál.

## De dónde sale cada columna

- Plan + lista de códigos: envío, tarimas, piezas, pesos.
- 830: PO, tipo de paquete, dock, modelo, acumulado.
- Tabla de destinos: planta, SCAC, Carrier's Ref, UOM, método, nivel (y dock/tipo de respaldo).
- Datos del trailer: caja (`TE-…`) y sello.
- Fijos: función 9, emisor 88835 (Burton 17501), DUNS 951586153, etapa 12, modelo 6.

## Pendientes conocidos

- Auburn Hills sin configurar (no se tocó a propósito).
- Rutas FedEx de carga suelta (Fort Wayne, Orion, Burton) aprobadas, sin implementar.
- Diferencias de STD Etiquetas vs 830: Factory Zero 12/24; Springhill 85149605 y 85149608 12/18.
- Burton 84570309 y 86798910: STD y pesos supuestos.
- Burton 87835090: el 830 trae PO placeholder (`GM  00000`).
