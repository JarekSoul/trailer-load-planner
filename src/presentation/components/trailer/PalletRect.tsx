import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import type { PalletDisplayDTO } from '@application/dto';

export interface PlacedPalletRect {
  dto: PalletDisplayDTO;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PalletRectProps {
  placed: PlacedPalletRect;
  draggable?: boolean;
  dragContainerId?: string;
  onHover?: (dto: PalletDisplayDTO | null, event?: React.MouseEvent<SVGGElement>) => void;
  onToggleLock?: (palletId: string) => void;
}

export function PalletRect({
  placed,
  draggable = false,
  dragContainerId,
  onHover,
  onToggleLock,
}: PalletRectProps) {
  const { dto, x, y, width, height } = placed;
  const { pallet, color, isIncomplete, piecesPerFullPallet, stackable } = dto;

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: pallet.id,
    disabled: !draggable,
    data: {
      type: 'pallet',
      palletId: pallet.id,
      sourceContainerId: dragContainerId,
    },
  });

  const style = transform
    ? {
        transform: CSS.Translate.toString(transform),
      }
    : undefined;

  const pad = 2;
  const rx = x + pad;
  const ry = y + pad;
  const rw = Math.max(12, width - pad * 2);
  const rh = Math.max(12, height - pad * 2);
  const showDetail = rh >= 22;

  return (
    <g
      ref={setNodeRef as unknown as React.Ref<SVGGElement>}
      style={style}
      {...(draggable ? attributes : {})}
      {...(draggable ? listeners : {})}
      data-testid={`pallet-rect-${pallet.partCode}`}
      className={draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
      opacity={isDragging ? 0.55 : 1}
      onMouseEnter={(e) => onHover?.(dto, e)}
      onMouseMove={(e) => onHover?.(dto, e)}
      onMouseLeave={() => onHover?.(null)}
    >
      <rect
        x={rx}
        y={ry}
        width={rw}
        height={rh}
        rx={4}
        fill={color}
        fillOpacity={isIncomplete ? 0.78 : 0.92}
        stroke={pallet.locked ? '#facc15' : isIncomplete ? '#0f172a' : '#ffffff'}
        strokeWidth={pallet.locked ? 2.2 : isIncomplete ? 1.8 : 1.2}
        strokeDasharray={isIncomplete ? '5 3' : undefined}
      />

      <text
        x={rx + 6}
        y={ry + (showDetail ? 13 : rh / 2 + 3)}
        fontSize={showDetail ? 10 : 9}
        fontWeight={700}
        fill="#ffffff"
        pointerEvents="none"
      >
        {pallet.partCode}
      </text>

      {showDetail && (
        <text
          x={rx + 6}
          y={ry + 25}
          fontSize={9}
          fontWeight={500}
          fill="#f8fafc"
          pointerEvents="none"
        >
          {isIncomplete
            ? `${pallet.pieces} de ${Math.round(piecesPerFullPallet)} pzs`
            : `${pallet.pieces} pzs`}
          {stackable ? ' · 2N' : ''}
        </text>
      )}

      {(pallet.locked || onToggleLock) && (
        <g
          onClick={(e) => {
            e.stopPropagation();
            onToggleLock?.(pallet.id);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className="cursor-pointer"
        >
          <rect
            x={rx + rw - 19}
            y={ry + 3}
            width={16}
            height={14}
            rx={3}
            fill={pallet.locked ? '#facc15' : 'rgba(15,23,42,0.35)'}
          />
          <text
            x={rx + rw - 11}
            y={ry + 13}
            textAnchor="middle"
            fontSize={9}
            fontWeight={700}
            fill={pallet.locked ? '#0f172a' : '#ffffff'}
          >
            {pallet.locked ? '🔒' : '🔓'}
          </text>
        </g>
      )}
    </g>
  );
}
