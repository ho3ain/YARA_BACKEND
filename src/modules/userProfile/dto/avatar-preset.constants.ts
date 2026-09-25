/**
 * Avatar preset allowlist — the single backend source of truth for which
 * avatar values the API accepts (P6 §9).
 *
 * The client mirrors this list in `src/lib/avatar/avatar.types.ts`
 * (AVATAR_ICON_NAMES) and the curated color set in
 * `avatar.constants.ts`. Colors are validated by FORMAT here (#RRGGBB) and
 * by the client's curated set — the server deliberately does not hard-code
 * hex tokens (the palette belongs to the design system), but it will never
 * accept anything that is not a plain 6-digit hex, an integer-scale string,
 * or arbitrary text: no URLs, no HTML/SVG/CSS, no oversized payloads.
 */

/** The curated lucide icon ids the product offers (client picker = this set). */
export const ALLOWED_AVATAR_ICONS = [
  'User',
  'PersonStanding',
  'CircleUser',
  'Smile',
  'Heart',
  'Star',
  'Flower',
  'Leaf',
  'PawPrint',
  'Home',
  'Pill',
  'Accessibility',
] as const;

export type AllowedAvatarIcon = (typeof ALLOWED_AVATAR_ICONS)[number];

/** Strict 6-digit hex — rejects `url(...)`, `<svg>`, protocol strings, etc. */
export const AVATAR_COLOR_HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;
