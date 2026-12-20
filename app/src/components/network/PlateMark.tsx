import type { EntityType } from "../../lib/api-types";

/**
 * The plate a file is drawn as on the link chart. Its outline tells the kind of file;
 * its ink weight tells how central the file is. Centred on 0,0.
 */
export function PlateMark({
  type,
  size,
  weight,
  className,
}: {
  type: EntityType;
  size: number;
  weight: number;
  className?: string;
}) {
  const h = size / 2;
  const common = { className: className ?? "pmark", strokeWidth: weight, vectorEffect: "non-scaling-stroke" as const };

  switch (type) {
    case "character":
      return <circle r={h} {...common} />;
    case "location":
      return <rect x={-h * 0.9} y={-h * 0.9} width={h * 1.8} height={h * 1.8} {...common} />;
    case "faction": {
      const pts = Array.from({ length: 6 }, (_, i) => {
        const a = (Math.PI / 3) * i;
        return `${(Math.cos(a) * h).toFixed(2)},${(Math.sin(a) * h).toFixed(2)}`;
      }).join(" ");
      return <polygon points={pts} {...common} />;
    }
    case "artifact":
      return <polygon points={`0,${-h} ${h},0 0,${h} ${-h},0`} {...common} />;
    case "event":
      return <polygon points={`0,${-h} ${h * 0.95},${h * 0.75} ${-h * 0.95},${h * 0.75}`} {...common} />;
    case "concept":
      return (
        <g>
          <circle r={h} {...common} />
          <circle r={Math.max(1.5, h * 0.32)} className="pmark__dot" />
        </g>
      );
    case "media":
      return (
        <path
          d={`M${-h * 1.2},${-h * 0.55} H${-h * 0.35} L${-h * 0.15},${-h * 0.8} H${h * 0.35} L${h * 0.55},${-h * 0.55} H${h * 1.2} V${h * 0.7} H${-h * 1.2} Z`}
          {...common}
        />
      );
    case "thread":
      return <polygon points={`${-h},${-h * 0.75} ${h},${h * 0.75} ${h},${-h * 0.75} ${-h},${h * 0.75}`} {...common} />;
    case "theory":
      return <circle r={h} {...common} className={`${className ?? "pmark"} pmark--theory`} />;
  }
}
