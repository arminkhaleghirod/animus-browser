import { useEffect, useState, type ReactElement } from "react";
import { mediaUrl, openExternal } from "../lib/api";
import type { EntityType, ImageRef } from "../lib/api-types";

/** Where an image is loaded from. Wiki images are live remote URLs; the rest are stored with the app. */
export function imageSrc(image: ImageRef): string {
  return image.kind === "wiki" ? image.url : mediaUrl(image.url);
}

/** The credit line under an image, with its source opening in the system browser. */
export function ImageCredit({ image }: { image: ImageRef }) {
  const who =
    image.credit ?? (image.kind === "wiki" ? "Source wiki" : image.kind === "capture" ? "Own capture" : "Wikimedia Commons");
  const parts = [who, image.license].filter(Boolean).join(", ");
  const live = image.kind === "wiki" ? "Shown live from " : "";
  if (!image.sourceUrl) {
    return (
      <span className="credit">
        {live}
        {parts}
      </span>
    );
  }
  return (
    <span className="credit">
      {live}
      <a
        href={image.sourceUrl}
        onClick={(e) => {
          e.preventDefault();
          void openExternal(image.sourceUrl!);
        }}
      >
        {parts}
      </a>
    </span>
  );
}

/** A quiet drawn stand-in for a subject with no image: different for each kind of file. */
export function Placeholder({ type, className }: { type: EntityType; className?: string }) {
  return (
    <svg
      className={className ? `placeholder ${className}` : "placeholder"}
      viewBox="0 0 120 150"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="No image on file"
    >
      <defs>
        <pattern id={`ph-grid-${type}`} width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M10 0H0V10" fill="none" className="placeholder__grid" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="120" height="150" fill={`url(#ph-grid-${type})`} />
      <g className="placeholder__figure">{FIGURES[type] ?? FIGURES.concept}</g>
    </svg>
  );
}

const FIGURES: Partial<Record<EntityType, ReactElement>> = {
  // Head and shoulders, as a scan outline
  character: (
    <>
      <ellipse cx="60" cy="58" rx="17" ry="21" />
      <path d="M26 132c2-24 16-38 34-38s32 14 34 38" />
      <path d="M50 92l10 12 10-12" />
    </>
  ),
  // A skyline under a horizon line
  location: (
    <>
      <path d="M14 112h92" />
      <path d="M20 112V86h12v-8h8v34M44 112V70l8-12 8 12v42M64 112V82h10v-6h6v6h8v30M92 112V92h8v20" />
      <circle cx="88" cy="48" r="7" />
    </>
  ),
  // Three linked rings: a membership
  faction: (
    <>
      <circle cx="48" cy="64" r="18" />
      <circle cx="72" cy="64" r="18" />
      <circle cx="60" cy="84" r="18" />
    </>
  ),
  // A faceted relic
  artifact: (
    <>
      <path d="M60 36l26 34-26 46-26-46z" />
      <path d="M34 70h52M60 36v80M47 53l13 17 13-17" />
    </>
  ),
  // A burst on a timeline
  event: (
    <>
      <path d="M14 76h92" />
      <circle cx="60" cy="76" r="5" />
      <path d="M60 50v14M60 88v14M42 58l9 9M78 58l-9 9M42 94l9-9M78 94l-9-9" />
    </>
  ),
  // Concentric rings
  concept: (
    <>
      <circle cx="60" cy="75" r="12" />
      <circle cx="60" cy="75" r="24" />
      <circle cx="60" cy="75" r="36" />
    </>
  ),
  // A frame with a play mark: a release
  media: (
    <>
      <rect x="26" y="40" width="68" height="70" />
      <path d="M26 52h68M26 98h68" />
      <path d="M54 66l14 9-14 9z" />
    </>
  ),
  // Nodes joined by one line
  thread: (
    <>
      <path d="M22 108c14-10 16-40 30-44s20 22 34 16 10-34 14-40" />
      <circle cx="22" cy="108" r="4" />
      <circle cx="52" cy="64" r="4" />
      <circle cx="86" cy="80" r="4" />
      <circle cx="100" cy="40" r="4" />
    </>
  ),
  // A branching line that ends open
  theory: (
    <>
      <path d="M60 118V82M60 82l-22-26M60 82l22-26M38 56V38M82 56V44" />
      <circle cx="60" cy="118" r="4" />
      <circle cx="38" cy="36" r="4" />
      <path d="M78 40h8" />
    </>
  ),
};

interface EntryImageProps {
  image?: ImageRef;
  type: EntityType;
  /** Name of the subject, for the image's text alternative. */
  name: string;
  className?: string;
  /** Called with false when the image cannot be shown and the placeholder is drawn instead. */
  onShown?: (shown: boolean) => void;
}

/** An entry's image: live from the wiki, or stored with the app. Falls back to the drawn placeholder. */
export function EntryImage({ image, type, name, className, onShown }: EntryImageProps) {
  const [failed, setFailed] = useState(false);
  const src = image ? imageSrc(image) : undefined;

  useEffect(() => setFailed(false), [src]);
  useEffect(() => onShown?.(Boolean(src) && !failed), [src, failed, onShown]);

  if (!src || failed) return <Placeholder type={type} className={className} />;

  return (
    <img
      className={className ? `entry-image ${className}` : "entry-image"}
      src={src}
      alt={name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
