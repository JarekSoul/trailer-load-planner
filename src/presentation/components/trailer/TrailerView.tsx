import { useMemo, useState } from 'react';
import type { PalletDisplayDTO, PreviewAdditionResultDTO, TrailerSummaryDTO } from '@application/dto';
import { DestinationZone } from './DestinationZone';
import { PalletRect, type PlacedPalletRect } from './PalletRect';

interface TrailerViewProps {
  summary: TrailerSummaryDTO;
  preview?: PreviewAdditionResultDTO | null;
  previewColor?: string;
  previewPartCode?: string;
  showPreview?: boolean;
  draggable?: boolean;
  dragContainerId?: string;
  compact?: boolean;
  onToggleLock?: (palletId: string) => void;
}

const SVG_WIDTH = 260;
const HEADER_HEIGHT = 28;
const FOOTER_HEIGHT = 28;
const FLOOR_HEIGHT = 480;
const PADDING_X = 10;

export function TrailerView({
  summary,
  preview,
  previewColor = '#3b82f6',
  previewPartCode = 'PREVIEW',
  showPreview = false,
  draggable = false,
  dragContainerId,
  compact = false,
  onToggleLock,
}: TrailerViewProps) {
  const [hovered, setHovered] = useState<{ dto: PalletDisplayDTO; x: number; y: number } | null>(
    null,
  );

  const { trailerType, pallets, validation } = summary;
  const innerWidth = SVG_WIDTH - PADDING_X * 2;
  const lanes = Math.max(1, trailerType.palletsWide);
  const laneWidth = innerWidth / lanes;
  const pxPerInch = FLOOR_HEIGHT / Math.max(1, trailerType.lengthIn);

  const layout = useMemo(() => {
    const laneY = Array.from({ length: lanes }, () => 0);
    const placed: PlacedPalletRect[] = [];
    const zoneDividers: { y: number; topLabel: string; bottomLabel: string }[] = [];

    let prevDestId: string | null = null;
    let prevDestName = '';

    for (const item of pallets) {
      // Para estiba doble (2 niveles), cada tarima usa la mitad del largo de huella para no desbordar visualmente
      const effectiveLengthIn = item.stackable ? item.lengthIn / 2 : item.lengthIn;
      const rectH = effectiveLengthIn * pxPerInch;

      const spanFullWidth = item.widthIn > trailerType.widthIn / lanes + 1;
      let chosenLane = 0;
      let yInches = laneY[0] ?? 0;

      if (spanFullWidth) {
        yInches = Math.max(...laneY);
        for (let l = 0; l < lanes; l++) {
          laneY[l] = yInches + effectiveLengthIn;
        }
      } else {
        for (let l = 1; l < lanes; l++) {
          if ((laneY[l] ?? 0) < yInches - 0.01) {
            yInches = laneY[l] ?? 0;
            chosenLane = l;
          }
        }
        laneY[chosenLane] = yInches + effectiveLengthIn;
      }

      const yPx = HEADER_HEIGHT + yInches * pxPerInch;
      if (prevDestId !== null && prevDestId !== item.pallet.destinationId) {
        zoneDividers.push({
          y: yPx,
          topLabel: prevDestName,
          bottomLabel: item.destinationName,
        });
      }
      prevDestId = item.pallet.destinationId;
      prevDestName = item.destinationName;

      placed.push({
        dto: item,
        x: PADDING_X + (spanFullWidth ? 0 : chosenLane * laneWidth),
        y: yPx,
        width: spanFullWidth ? innerWidth : laneWidth,
        height: rectH,
      });
    }

    // Vista previa translúcida
    const previewRects: {
      x: number;
      y: number;
      width: number;
      height: number;
      pieces: number;
      isIncomplete: boolean;
    }[] = [];

    if (showPreview && preview && preview.previewPallets.length > 0) {
      const previewLaneY = [...laneY];
      for (const p of preview.previewPallets) {
        const effLen = p.lengthIn;
        const rectH = effLen * pxPerInch;
        let chosenLane = 0;
        let yInches = previewLaneY[0] ?? 0;
        for (let l = 1; l < lanes; l++) {
          if ((previewLaneY[l] ?? 0) < yInches - 0.01) {
            yInches = previewLaneY[l] ?? 0;
            chosenLane = l;
          }
        }
        previewLaneY[chosenLane] = yInches + effLen;
        previewRects.push({
          x: PADDING_X + chosenLane * laneWidth,
          y: HEADER_HEIGHT + yInches * pxPerInch,
          width: laneWidth,
          height: rectH,
          pieces: p.pieces,
          isIncomplete: p.isIncomplete,
        });
      }
    }

    const maxUsedInches = Math.max(
      trailerType.lengthIn,
      ...laneY,
      ...previewRects.map((r) => (r.y - HEADER_HEIGHT + r.height) / pxPerInch),
    );
    const floorRenderHeight = Math.max(FLOOR_HEIGHT, maxUsedInches * pxPerInch);

    return { placed, previewRects, zoneDividers, floorRenderHeight };
  }, [pallets, lanes, laneWidth, innerWidth, pxPerInch, trailerType, showPreview, preview]);

  const totalSvgHeight = HEADER_HEIGHT + layout.floorRenderHeight + FOOTER_HEIGHT;
  const isOver = !validation.valid;

  return (
    <div className="relative flex flex-col items-center">
      <svg
        viewBox={`0 0 ${SVG_WIDTH} ${totalSvgHeight}`}
        className={`w-full select-none rounded-xl border-2 bg-white shadow-sm ${
          compact ? 'max-w-[230px]' : 'max-w-[300px]'
        } ${isOver ? 'border-red-500 bg-red-50/40' : 'border-slate-300'}`}
        role="img"
        aria-label={`Vista de planta de ${summary.trailer.id}`}
      >
        {/* Nariz */}
        <rect
          x={0}
          y={0}
          width={SVG_WIDTH}
          height={HEADER_HEIGHT}
          fill={isOver ? '#dc2626' : '#1e293b'}
        />
        <text
          x={SVG_WIDTH / 2}
          y={18}
          textAnchor="middle"
          fontSize={11}
          fontWeight={700}
          fill="#ffffff"
        >
          ▲ NARIZ (Fondo)
        </text>

        {/* Piso del trailer */}
        <rect
          x={PADDING_X}
          y={HEADER_HEIGHT}
          width={innerWidth}
          height={FLOOR_HEIGHT}
          fill={isOver ? '#fef2f2' : '#f8fafc'}
          stroke="#cbd5e1"
          strokeWidth={1}
        />

        {/* Cuadrícula guía gris claro (13 filas estándar = 26 posiciones) */}
        {Array.from({ length: lanes - 1 }, (_, i) => (
          <line
            key={`lane-${i}`}
            x1={PADDING_X + (i + 1) * laneWidth}
            y1={HEADER_HEIGHT}
            x2={PADDING_X + (i + 1) * laneWidth}
            y2={HEADER_HEIGHT + FLOOR_HEIGHT}
            stroke="#e2e8f0"
            strokeWidth={1}
            strokeDasharray="4 4"
          />
        ))}
        {Array.from({ length: 12 }, (_, i) => {
          const rowY = HEADER_HEIGHT + ((i + 1) * FLOOR_HEIGHT) / 13;
          return (
            <line
              key={`row-${i}`}
              x1={PADDING_X}
              y1={rowY}
              x2={PADDING_X + innerWidth}
              y2={rowY}
              stroke="#e2e8f0"
              strokeWidth={1}
            />
          );
        })}

        {/* Línea límite 100% cuando hay sobrecupo visual */}
        {layout.floorRenderHeight > FLOOR_HEIGHT + 2 && (
          <g>
            <rect
              x={PADDING_X}
              y={HEADER_HEIGHT + FLOOR_HEIGHT}
              width={innerWidth}
              height={layout.floorRenderHeight - FLOOR_HEIGHT}
              fill="#fee2e2"
            />
            <line
              x1={4}
              y1={HEADER_HEIGHT + FLOOR_HEIGHT}
              x2={SVG_WIDTH - 4}
              y2={HEADER_HEIGHT + FLOOR_HEIGHT}
              stroke="#dc2626"
              strokeWidth={2}
              strokeDasharray="4 3"
            />
          </g>
        )}

        {/* Tarimas cargadas */}
        {layout.placed.map((item) => (
          <PalletRect
            key={item.dto.pallet.id}
            placed={item}
            draggable={draggable}
            dragContainerId={dragContainerId}
            onToggleLock={onToggleLock}
            onHover={(dto, event) => {
              if (!dto || !event) {
                setHovered(null);
                return;
              }
              setHovered({ dto, x: event.clientX, y: event.clientY });
            }}
          />
        ))}

        {/* Vista previa translúcida */}
        {layout.previewRects.map((rect, idx) => (
          <g key={`preview-${idx}`} opacity={0.45} pointerEvents="none">
            <rect
              x={rect.x + 2}
              y={rect.y + 2}
              width={Math.max(12, rect.width - 4)}
              height={Math.max(12, rect.height - 4)}
              rx={4}
              fill={previewColor}
              stroke="#0f172a"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            {rect.height >= 20 && (
              <text x={rect.x + 8} y={rect.y + 15} fontSize={9} fontWeight={700} fill="#ffffff">
                {previewPartCode} · {rect.pieces}
              </text>
            )}
          </g>
        ))}

        {/* Divisores de zonas de destino */}
        {layout.zoneDividers.map((div, idx) => (
          <DestinationZone
            key={`zone-${idx}`}
            y={div.y}
            width={SVG_WIDTH}
            topLabel={div.topLabel}
            bottomLabel={div.bottomLabel}
          />
        ))}

        {/* Puerta */}
        <rect
          x={0}
          y={HEADER_HEIGHT + layout.floorRenderHeight}
          width={SVG_WIDTH}
          height={FOOTER_HEIGHT}
          fill="#334155"
        />
        <text
          x={SVG_WIDTH / 2}
          y={HEADER_HEIGHT + layout.floorRenderHeight + 18}
          textAnchor="middle"
          fontSize={11}
          fontWeight={700}
          fill="#ffffff"
        >
          ▼ PUERTA (Descarga primero)
        </text>
      </svg>

      {hovered && (
        <div
          className="pointer-events-none fixed z-50 rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 text-xs text-white shadow-xl"
          style={{ left: hovered.x + 14, top: hovered.y + 14 }}
        >
          <div className="font-bold">
            {hovered.dto.pallet.partCode} — {hovered.dto.partDescription}
          </div>
          <div className="mt-0.5 text-slate-200">
            Piezas: <span className="font-semibold">{hovered.dto.pallet.pieces}</span>
            {hovered.dto.isIncomplete && (
              <span className="text-amber-300">
                {' '}
                (de {Math.round(hovered.dto.piecesPerFullPallet)} · incompleta)
              </span>
            )}
          </div>
          <div className="text-slate-200">
            Destino: <span className="font-semibold">{hovered.dto.destinationName}</span>
          </div>
          <div className="text-slate-300">
            Ocupación: {hovered.dto.occupancyPercent}% del trailer
            {hovered.dto.stackable ? ' · Estiba doble' : ''}
          </div>
        </div>
      )}
    </div>
  );
}
