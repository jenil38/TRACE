/**
 * TRACE — brand constants.
 *
 * One source of truth for every user-facing name string. A rename that has to
 * be done with find-and-replace across forty files is a rename that will be
 * done incompletely, and a product showing two different names in the rail and
 * the tab title reads as unfinished rather than as rebranded.
 *
 * Scope note: this is the *public* identity only. Database tables, API routes,
 * the `ECI_` environment prefix and the Python package names are deliberately
 * untouched — renaming internals for a marketing change would mean a migration,
 * a config break and a deployment risk in exchange for nothing a user sees.
 */

export const BRAND = {
  /** The product name. Set in caps at display sizes, never in body copy. */
  name: "TRACE",

  /** Used where the name alone is ambiguous — page titles, meta, the login card. */
  full: "TRACE — Evidence Intelligence Platform",

  /** The positioning line. Sits under the mark, not in the hero. */
  tagline: "Evidence Intelligence for Human Decisions",

  /** The hero promise. This is the sentence the product is judged on. */
  promise: "Turn fragmented evidence into defensible decisions.",

  /** One line of what it actually does, for meta descriptions and the login card. */
  summary:
    "Evidence-grounded investigation, retrieval and human review — every answer cites the page it came from.",

  /** Short descriptor set beneath the wordmark in the rail. */
  descriptor: "Evidence Intelligence",
} as const;

/**
 * Why the name means something.
 *
 * Kept here rather than in a marketing file because it is the rule the UI is
 * held to: if a claim on screen cannot be traced to a source, it does not ship.
 * Referenced from the landing narrative's closing beat.
 */
export const BRAND_RATIONALE =
  "Every claim leads back to the page it came from.";
