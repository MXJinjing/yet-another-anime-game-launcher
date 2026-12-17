import type { JSX } from "solid-js";

export type ElementKind =
  | "fire"
  | "water"
  | "ice"
  | "electric"
  | "wind"
  | "rock"
  | "grass"
  | "quantum"
  | "imaginary"
  | "physical"
  | "ether"
  | "lumen"
  | "frost"
  | "unknown";

export type SlotKind =
  | "flower"
  | "plume"
  | "sands"
  | "goblet"
  | "circlet"
  | "head"
  | "hands"
  | "body"
  | "feet"
  | "sphere"
  | "rope"
  | "disc"
  | "wengine"
  | "weapon";

const elementAliases: Record<string, ElementKind> = {
  fire: "fire",
  火: "fire",
  火元素: "fire",
  water: "water",
  水: "water",
  水元素: "water",
  ice: "ice",
  冰: "ice",
  冰元素: "ice",
  electric: "electric",
  lightning: "electric",
  thunder: "electric",
  雷: "electric",
  电: "electric",
  雷元素: "electric",
  wind: "wind",
  风: "wind",
  风元素: "wind",
  rock: "rock",
  geo: "rock",
  岩: "rock",
  岩元素: "rock",
  grass: "grass",
  dendro: "grass",
  草: "grass",
  草元素: "grass",
  quantum: "quantum",
  量子: "quantum",
  imaginary: "imaginary",
  虚数: "imaginary",
  physical: "physical",
  物理: "physical",
  ether: "ether",
  以太: "ether",
  frost: "frost",
  霜: "frost",
  冰霜: "frost",
  lumen: "lumen",
  流明: "lumen",
};

export function elementKind(name?: string): ElementKind {
  if (!name) return "unknown";
  for (const token of name.split(/[,\s/]+/)) {
    const key = token.trim().toLowerCase();
    if (!key) continue;
    if (elementAliases[token] ?? elementAliases[key]) {
      return elementAliases[token] ?? elementAliases[key];
    }
  }
  return "unknown";
}

export function slotIconKind(icon?: string): SlotKind | undefined {
  if (!icon) return undefined;
  const key = icon.startsWith("slot:") ? icon.slice(5) : icon;
  if (
    key === "flower" ||
    key === "plume" ||
    key === "sands" ||
    key === "goblet" ||
    key === "circlet" ||
    key === "head" ||
    key === "hands" ||
    key === "body" ||
    key === "feet" ||
    key === "sphere" ||
    key === "rope" ||
    key === "disc" ||
    key === "wengine" ||
    key === "weapon"
  ) {
    return key;
  }
  return undefined;
}

function elementGlyph(kind: ElementKind): JSX.Element {
  switch (kind) {
    case "fire":
      return (
        <path d="M12.4 2.2c1.8 3.1 5.3 4.8 5.3 9.1a5.7 5.7 0 0 1-11.4 0c0-1.8.7-3.4 1.9-4.6.3 1.4 1 2.3 2 2.7-.2-2.7.6-5.1 2.2-7.2Zm-1 11.2a1.9 1.9 0 0 0 3.8 0c0-1.1-.6-1.8-1.9-2.8-1.2 1-1.9 1.7-1.9 2.8Z" />
      );
    case "water":
      return (
        <path d="M12 2.3c3.2 4.1 5.7 6.9 5.7 10.1a5.7 5.7 0 0 1-11.4 0c0-3.2 2.5-6 5.7-10.1Z" />
      );
    case "ice":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        >
          <path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2 3.8 16.8M9 4.5l3 2 3-2M9 19.5l3-2 3 2M4.5 11.5l2.4-2.1M19.5 12.5l-2.4-2.1M4.5 12.5l2.4 2.1M19.5 11.5l-2.4 2.1" />
        </g>
      );
    case "electric":
      return <path d="M13.8 2 4.8 13.3h6.1L10 22l9.2-11.7h-6.1L13.8 2Z" />;
    case "wind":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
        >
          <path d="M3 8h9.5a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5" />
        </g>
      );
    case "rock":
      return (
        <path
          fill-rule="evenodd"
          d="m12 2 8 5v10l-8 5-8-5V7l8-5Zm0 5-4 3v4l4 3 4-3v-4l-4-3Z"
        />
      );
    case "grass":
      return (
        <path d="M12 21c0-6 3.1-10.2 8.5-11.6C20.5 16 17 20 12 21Zm0 0C12 15 8.9 10.8 3.5 9.4 3.5 16 7 20 12 21Z" />
      );
    case "quantum":
      return (
        <g>
          <circle cx="12" cy="12" r="2.6" />
          <g fill="none" stroke="currentColor" stroke-width="1.7">
            <ellipse cx="12" cy="12" rx="9" ry="3.8" />
            <ellipse
              cx="12"
              cy="12"
              rx="9"
              ry="3.8"
              transform="rotate(60 12 12)"
            />
            <ellipse
              cx="12"
              cy="12"
              rx="9"
              ry="3.8"
              transform="rotate(120 12 12)"
            />
          </g>
        </g>
      );
    case "imaginary":
      return (
        <path d="m12 2.3 2.7 6.5 7 .3-5.5 4.3 2 6.7-6.2-3.9-6.2 3.9 2-6.7-5.5-4.3 7-.3L12 2.3Z" />
      );
    case "physical":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linejoin="round"
        >
          <path d="M12 2.5 4 6.5v6c0 4.8 3.3 8.2 8 10 4.7-1.8 8-5.2 8-10v-6l-8-4Z" />
          <path d="M12 7v11M8 10.5h8" />
        </g>
      );
    case "ether":
      return (
        <g>
          <path
            fill-rule="evenodd"
            d="m12 2.4 8 4.6v10l-8 4.6L4 17V7l8-4.6Zm0 5L8 9.5v5l4 2.2 4-2.2v-5L12 7.4Z"
          />
        </g>
      );
    case "frost":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        >
          <path d="M12 3v18M5 6.5l14 11M19 6.5 5 17.5" />
        </g>
      );
    case "lumen":
      return (
        <g>
          <circle cx="12" cy="12" r="4" />
          <g stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
          </g>
        </g>
      );
    default:
      return (
        <g fill="none" stroke="currentColor" stroke-width="1.9">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7.5v5l3 2" stroke-linecap="round" />
        </g>
      );
  }
}

function slotGlyph(kind: SlotKind): JSX.Element {
  switch (kind) {
    case "flower":
      return (
        <g>
          <circle cx="12" cy="6" r="3" />
          <circle cx="17.2" cy="9.8" r="3" />
          <circle cx="15.2" cy="16" r="3" />
          <circle cx="8.8" cy="16" r="3" />
          <circle cx="6.8" cy="9.8" r="3" />
          <circle cx="12" cy="12" r="2.2" fill="var(--miyo-panel, #fff)" />
        </g>
      );
    case "plume":
      return (
        <path d="M19.5 3.2C12 3.5 6.4 7.8 5.4 15.6L4 21l5.3-1.4c7.5-1.2 10-6.7 10.2-16.4ZM8 16c2.3-3.3 5-6 9-8.5-3.8 3-6.4 5.8-8.2 9.4L8 16Z" />
      );
    case "sands":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linejoin="round"
        >
          <path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9" />
        </g>
      );
    case "goblet":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M6.5 3h11v4.5a5.5 5.5 0 0 1-11 0V3ZM12 13v7M8 20.5h8" />
        </g>
      );
    case "circlet":
      return (
        <path
          fill-rule="evenodd"
          d="m3 17 1.8-10 4.7 4.2L12 4l2.5 7.2L19.2 7 21 17H3Zm4-3h10l-.8-3.2-2 1.8L12 9.5l-2.2 3.1-2-1.8L7 14Z"
        />
      );
    case "head":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linejoin="round"
        >
          <path d="M5 13a7 7 0 0 1 14 0v6H8a3 3 0 0 1-3-3v-3Z" />
          <path d="M8 13h8M12 13v6" />
        </g>
      );
    case "hands":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M8 12V6a1.3 1.3 0 0 1 2.6 0v4M10.6 10V4.8a1.3 1.3 0 0 1 2.6 0V10M13.2 10V5.6a1.3 1.3 0 0 1 2.6 0V13l1.6-1.2a1.5 1.5 0 0 1 2.2 2L16.8 19H8.2L5 14.5a1.6 1.6 0 0 1 2.4-2L8 13.5" />
        </g>
      );
    case "body":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linejoin="round"
        >
          <path d="m8 3 4 2 4-2 4 4-3 2v10H7V9L4 7l4-4Z" />
          <path d="M12 5v14" />
        </g>
      );
    case "feet":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M8 3h5.2v8.2l4.5 3.3c1 .8 1.5 1.8 1.5 3.1V20H7V3h1Z" />
          <path d="M7 17h11.2M10.8 7h2.4" />
        </g>
      );
    case "sphere":
      return (
        <g>
          <circle cx="12" cy="12" r="5" />
          <g fill="none" stroke="currentColor" stroke-width="1.8">
            <ellipse
              cx="12"
              cy="12"
              rx="9.5"
              ry="3.4"
              transform="rotate(-25 12 12)"
            />
          </g>
        </g>
      );
    case "rope":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
        >
          <path d="M7.5 4c-3.8 3.6-3.8 12.4 0 16M16.5 4c3.8 3.6 3.8 12.4 0 16M7.5 8h9M7.5 12h9M7.5 16h9" />
        </g>
      );
    case "disc":
      return (
        <g>
          <path
            fill-rule="evenodd"
            d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm0 4a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z"
          />
          <circle cx="12" cy="12" r="2" />
        </g>
      );
    case "wengine":
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linejoin="round"
        >
          <rect x="4.5" y="6" width="15" height="12" rx="3" />
          <circle cx="12" cy="12" r="2.7" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" />
        </g>
      );
    default:
      return (
        <g
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linejoin="round"
        >
          <path d="M14.5 3.5 20.5 9.5 9.5 20.5l-6-6L14.5 3.5ZM4 15l5 5M12 6l6 6" />
        </g>
      );
  }
}

export function RosterElementBadge(props: { element?: string }) {
  const kind = () => elementKind(props.element);
  return (
    <span class="roster-element" data-element={kind()} title={props.element}>
      <svg class="roster-glyph" viewBox="0 0 24 24" aria-hidden="true">
        {elementGlyph(kind())}
      </svg>
      <em>{props.element}</em>
    </span>
  );
}

export function RosterSlotIcon(props: { icon?: string; label: string }) {
  const kind = () => slotIconKind(props.icon) ?? "weapon";
  return (
    <span class="roster-slot-icon" data-slot={kind()} title={props.label}>
      <svg class="roster-glyph" viewBox="0 0 24 24" aria-hidden="true">
        {slotGlyph(kind())}
      </svg>
    </span>
  );
}
