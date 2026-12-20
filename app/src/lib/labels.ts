import type { Certainty, EntityType } from "./api-types";

export const TYPE_LABEL: Record<EntityType, string> = {
  character: "Person",
  location: "Place",
  faction: "Group",
  artifact: "Relic",
  event: "Event",
  concept: "Concept",
  media: "Release",
  theory: "Fan theory",
  thread: "Thread",
};

export const TYPE_PLURAL: Record<EntityType, string> = {
  character: "People",
  location: "Places",
  faction: "Groups",
  artifact: "Relics",
  event: "Events",
  concept: "Concepts",
  media: "Releases",
  theory: "Fan theories",
  thread: "Threads",
};

/** The order sections of the archive are listed in. */
export const TYPE_ORDER: EntityType[] = [
  "character",
  "location",
  "faction",
  "artifact",
  "event",
  "concept",
  "thread",
  "theory",
  "media",
];

/** How each grade of certainty is stamped. Canon carries no stamp. */
export const CERTAINTY_LABEL: Record<Certainty, string> = {
  canon: "On record",
  inferred: "Inference",
  theory: "Fan theory",
  disputed: "Records conflict",
  "non-canon": "Outside continuity",
};

export const CERTAINTY_HELP: Record<Certainty, string> = {
  canon: "Stated or shown in an official release.",
  inferred: "Never stated outright, but it follows from what the releases show.",
  theory: "Fan speculation. Not confirmed by any release.",
  disputed: "Official sources contradict each other, or a later release rewrote this.",
  "non-canon": "From a release that sits outside the main continuity.",
};

const ROLE_LABEL: Record<string, string> = {
  protagonist: "Protagonist",
  antagonist: "Antagonist",
  major: "Major role",
  supporting: "Supporting",
  minor: "Minor",
  cameo: "Cameo",
  mentioned: "Mentioned",
  appears: "Appears",
  "main-setting": "Main setting",
  setting: "Setting",
};

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

/** Relation kinds, phrased from the open file's point of view. [out, in] */
const RELATION_PHRASE: Record<string, [string, string]> = {
  "child-of": ["Child of", "Parent of"],
  "sibling-of": ["Sibling of", "Sibling of"],
  "spouse-of": ["Married to", "Married to"],
  "partner-of": ["Partner of", "Partner of"],
  "descendant-of": ["Descendant of", "Ancestor of"],
  "relative-of": ["Relative of", "Relative of"],
  "mentor-of": ["Mentor of", "Student of"],
  "ally-of": ["Ally of", "Ally of"],
  "friend-of": ["Friend of", "Friend of"],
  "rival-of": ["Rival of", "Rival of"],
  "enemy-of": ["Enemy of", "Enemy of"],
  served: ["Served", "Served by"],
  commanded: ["Commanded", "Commanded by"],
  killed: ["Killed", "Killed by"],
  betrayed: ["Betrayed", "Betrayed by"],
  rescued: ["Rescued", "Rescued by"],
  "member-of": ["Member of", "Member"],
  "leader-of": ["Leader of", "Led by"],
  "founder-of": ["Founder of", "Founded by"],
  "part-of": ["Part of", "Includes"],
  "successor-of": ["Successor of", "Succeeded by"],
  "born-in": ["Born in", "Birthplace of"],
  "died-in": ["Died in", "Place of death of"],
  "lived-in": ["Lived in", "Home of"],
  ruled: ["Ruled", "Ruled by"],
  "based-in": ["Based in", "Base of"],
  "located-in": ["Located in", "Contains"],
  "occurred-at": ["Took place at", "Site of"],
  wielded: ["Wielded", "Wielded by"],
  created: ["Created", "Created by"],
  "owner-of": ["Owner of", "Owned by"],
  "participated-in": ["Took part in", "Involved"],
  "reincarnation-of": ["Reincarnation of", "Reborn as"],
  "alias-of": ["Alias of", "Also known as"],
  about: ["Concerns", "Subject of"],
  "related-to": ["Related release", "Related release"],
};

export function relationPhrase(kind: string, direction: "out" | "in" | "both"): string {
  const pair = RELATION_PHRASE[kind];
  if (!pair) return kind.replace(/-/g, " ");
  return direction === "in" ? pair[1] : pair[0];
}

/** Relation kinds grouped for display, in reading order. */
export const RELATION_GROUPS: { id: string; label: string; kinds: string[] }[] = [
  {
    id: "family",
    label: "Family",
    kinds: ["child-of", "sibling-of", "spouse-of", "partner-of", "descendant-of", "relative-of", "reincarnation-of", "alias-of"],
  },
  { id: "bonds", label: "Allies and enemies", kinds: ["mentor-of", "ally-of", "friend-of", "rival-of", "enemy-of", "served", "commanded"] },
  { id: "deeds", label: "Deeds", kinds: ["killed", "betrayed", "rescued"] },
  { id: "groups", label: "Groups", kinds: ["member-of", "leader-of", "founder-of", "part-of", "successor-of"] },
  { id: "places", label: "Places", kinds: ["born-in", "died-in", "lived-in", "ruled", "based-in", "located-in", "occurred-at"] },
  { id: "things", label: "Relics and works", kinds: ["wielded", "created", "owner-of"] },
  { id: "events", label: "Events", kinds: ["participated-in"] },
  { id: "releases", label: "Releases", kinds: ["related-to"] },
  { id: "theories", label: "Threads and theories", kinds: ["about"] },
];
