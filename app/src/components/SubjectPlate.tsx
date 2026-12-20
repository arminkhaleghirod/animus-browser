import { useCallback, useState, type CSSProperties } from "react";
import type { EntityType, ImageRef } from "../lib/api-types";
import { Bar, liftProps, useClassified } from "./entry/Classified";
import type { Pin } from "./entry/facts";
import { EntryImage, ImageCredit } from "./EntryImage";

/** How far each leader line reaches into the subject, so the pins land on different points of it. */
const REACH = ["4.75rem", "2.5rem", "6rem", "3.25rem"];

function PinLine({ pin, side, i, fateKey }: { pin: Pin; side: "left" | "right"; i: number; fateKey: string }) {
  const [hidden, lift] = useClassified(fateKey, pin.fate ? "major" : "none");
  const style = { "--reach": REACH[i % REACH.length] } as CSSProperties;
  return (
    <li className={`pin pin--${side}${hidden ? " is-classified" : ""}`} style={style}>
      <span className="form-label pin__label">{hidden ? (pin.hiddenLabel ?? pin.label) : pin.label}</span>
      {hidden ? (
        <span className="pin__value pin__value--sealed" {...liftProps(lift, "fact")}>
          <Bar length={14} />
        </span>
      ) : (
        <span className="pin__value">{pin.value}</span>
      )}
    </li>
  );
}

interface SubjectPlateProps {
  image?: ImageRef;
  type: EntityType;
  name: string;
  pins: Pin[];
  /** Spoiler key for facts that give away a fate. */
  fateKey: string;
}

/**
 * The subject under scan: its image in the middle of the plate and its key facts pinned to it
 * on hairline leader lines. Stands in for the wiki infobox.
 */
export function SubjectPlate({ image, type, name, pins, fateKey }: SubjectPlateProps) {
  const [shown, setShown] = useState(Boolean(image));
  const onShown = useCallback((s: boolean) => setShown(s), []);

  // Two pins or fewer read better on one side; more are split, the first half on the left.
  const oneSide = pins.length <= 2;
  const leftCount = oneSide ? 0 : Math.ceil(pins.length / 2);
  const left = pins.slice(0, leftCount);
  const right = pins.slice(leftCount);

  return (
    <figure className={`plate plate--${type}${oneSide ? " plate--one-side" : ""}${pins.length === 0 ? " plate--bare" : ""}`}>
      {left.length > 0 ? (
        <ul className="plate__pins plate__pins--left" aria-label="Facts on file">
          {left.map((pin, i) => (
            <PinLine key={pin.key} pin={pin} side="left" i={i} fateKey={fateKey} />
          ))}
        </ul>
      ) : null}

      <div className={`plate__subject plate__subject--${type}`}>
        <div className="plate__frame">
          <EntryImage image={image} type={type} name={name} className="plate__image" onShown={onShown} />
        </div>
        <figcaption className="plate__caption">
          {shown && image ? <ImageCredit image={image} /> : <span className="credit">No image on file</span>}
        </figcaption>
      </div>

      {right.length > 0 ? (
        <ul className="plate__pins plate__pins--right" aria-label={left.length > 0 ? "More facts on file" : "Facts on file"}>
          {right.map((pin, i) => (
            <PinLine key={pin.key} pin={pin} side="right" i={i + 1} fateKey={fateKey} />
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
