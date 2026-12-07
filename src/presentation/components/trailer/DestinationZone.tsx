interface DestinationZoneProps {
  y: number;
  width: number;
  topLabel: string;
  bottomLabel: string;
}

export function DestinationZone({ y, width, topLabel, bottomLabel }: DestinationZoneProps) {
  return (
    <g pointerEvents="none">
      <line
        x1={4}
        y1={y}
        x2={width - 4}
        y2={y}
        stroke="#0f172a"
        strokeWidth={1.75}
        strokeDasharray="6 4"
      />
      <rect x={8} y={y - 16} width={Math.min(180, width - 16)} height={14} rx={3} fill="#0f172a" />
      <text x={14} y={y - 6} fontSize={9} fontWeight={600} fill="#ffffff">
        ▲ {topLabel}
      </text>
      <rect x={8} y={y + 3} width={Math.min(180, width - 16)} height={14} rx={3} fill="#334155" />
      <text x={14} y={y + 13} fontSize={9} fontWeight={600} fill="#ffffff">
        ▼ {bottomLabel}
      </text>
    </g>
  );
}
