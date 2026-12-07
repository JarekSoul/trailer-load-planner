# Trailer Load Planner

[English version](README.md)

Aplicación web local que ayuda a un coordinador de logística a convertir la demanda del cliente (archivos EDI) en un plan semanal de embarques, acomodar tarimas visualmente dentro de los trailers y generar la documentación de cada día. Nació como herramienta para trabajo real en logística automotriz y creció hasta ser un sistema completo de planeación.

> **Estado:** proyecto personal en uso. Las plantillas del cliente y los documentos reales **no** están incluidos (ver [Qué no incluye](#qué-no-incluye)).

## Qué hace

- **Importar EDI**: lee archivos de demanda (CSV/Excel) y guarda el historial por día. Un archivo nuevo actualiza la demanda de hoy en adelante sin tocar días pasados, y muestra qué cambió.
- **Planeador semanal**: camiones por ruta y día, mover demanda entre días por piezas (medio camión, camión completo, cantidad libre), adelantar carga con avisos de confirmación, llenar un camión con una pieza elegida y ver pendiente, sobra y extra de un vistazo. Las rutas de carga suelta (sin capacidad) se manejan aparte.
- **Plan del día**: tablero con arrastrar y soltar de tarimas entre trailers, barras de capacidad, límite de destinos y orden de descarga LIFO. Se **sincroniza en ambos sentidos** con el planeador semanal, con un solo deshacer/rehacer coherente.
- **Reglas de llenado**: reglas de tarimas y piezas por parte que alimentan el cálculo de capacidad.
- **Documentación**: llena packing list, factura comercial, BOL y etiquetas desde plantillas Excel/CSV por destino, con consecutivos por prefijo.
- **Historial y seguridad**: bitácora de cada acción manual, puntos de restauración, respaldo y restauración manual, aviso de almacenamiento lleno y persistencia total entre sesiones.

## Tecnologías

React 18 · TypeScript (estricto) · Vite · Zustand · Tailwind CSS · dnd-kit · ExcelJS / SheetJS / JSZip · Vitest + Testing Library

## Arquitectura

Cuatro capas con la regla de dependencias **verificada por ESLint** (`no-restricted-imports`):

```
src/
  domain/          reglas puras: tarimas, ocupación, validación (sin React ni storage)
  application/     casos de uso y puertos (planificador, mover/fijar/reacomodar, importar/exportar)
  infrastructure/  almacenamiento, adaptadores Excel/CSV/EDI, documentos, motor del plan semanal
  presentation/    páginas, componentes, stores de Zustand, sincronía tablero <-> semanal
```

Decisiones importantes:
- El plan semanal es la fuente de verdad; el tablero del día es su vista detallada, ligada con ganchos de sincronía que evitan bucles.
- Persistencia con lecturas defensivas y versionadas, escritura con debounce y guardado al cerrar, y una bandera de rehidratación para que cargar nunca pise datos.
- Nada se mueve solo: todo cambio viene de una acción explícita y se puede deshacer.

## Cómo correrlo

```bash
npm install
npm run dev        # http://localhost:5173 (puerto fijo: localStorage depende del origen)
npm run test
npm run lint
npm run build
```

En Windows también sirve `iniciar_organizador.bat`.

## Qué no incluye

Para no publicar datos de clientes ni de la empresa se dejaron fuera (ver `.gitignore`):

- `templates/`: plantillas de BOL, factura comercial, packing list y etiquetas por destino.
- `tests/fixtures/`: documentos reales de ejemplo y la lista de códigos usados por las pruebas de documentos.

Trece archivos de prueba dependen de ellos y se omiten por defecto (corren 395 pruebas). Con tus propios archivos en esas carpetas, se corren con `TLP_PRIVATE_FIXTURES=1 npm test`. La app funciona sin ellos; la pantalla de Documentación solo te pide cargar plantillas.

## Documentación

Las notas de diseño y decisiones están en `docs/superpowers/specs/`.
