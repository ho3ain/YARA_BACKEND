/**
 * Editorial workflow for a content article.
 *
 * The states are not decoration: each transition has a guard in
 * `ContentArticleService`, and the publish guard is a quality gate (required
 * fields, a resolvable audience, safety exclusions present). A string column
 * that anyone can flip from `DRAFT` to `PUBLISHED` would make the review and the
 * safety review fiction.
 */
export enum ContentArticleStatus {
  DRAFT = 'DRAFT',
  READY_FOR_REVIEW = 'READY_FOR_REVIEW',
  APPROVED = 'APPROVED',
  SCHEDULED = 'SCHEDULED',
  PUBLISHED = 'PUBLISHED',
  ARCHIVED = 'ARCHIVED',
}

/**
 * What kind of evidence backs an article. The quality gate requires at least one
 * source before publishing, so the set is a fixed vocabulary rather than free
 * text — an admin typing "good study" would be unusable for triage.
 */
export const CONTENT_SOURCE_KINDS = [
  'GUIDELINE',
  'STUDY',
  'REGULATORY',
  'CLINICAL_PROTOCOL',
  'EXPERT_CONSENSUS',
  'OTHER',
] as const;
export type ContentSourceKind = (typeof CONTENT_SOURCE_KINDS)[number];

export const CONTENT_ARTICLE_STATUSES: readonly ContentArticleStatus[] = [
  ContentArticleStatus.DRAFT,
  ContentArticleStatus.READY_FOR_REVIEW,
  ContentArticleStatus.APPROVED,
  ContentArticleStatus.SCHEDULED,
  ContentArticleStatus.PUBLISHED,
  ContentArticleStatus.ARCHIVED,
];

/**
 * Allowed transitions. `ARCHIVED` is reachable from any non-archived state
 * because pulling content out of the app must never require walking the
 * workflow backwards first. A reviewer sends an article back with
 * `READY_FOR_REVIEW`; there is deliberately no path from `DRAFT` straight to
 * `PUBLISHED`.
 */
export const CONTENT_ARTICLE_TRANSITIONS: Record<
  ContentArticleStatus,
  readonly ContentArticleStatus[]
> = {
  [ContentArticleStatus.DRAFT]: [
    ContentArticleStatus.READY_FOR_REVIEW,
    ContentArticleStatus.ARCHIVED,
  ],
  [ContentArticleStatus.READY_FOR_REVIEW]: [
    ContentArticleStatus.DRAFT,
    ContentArticleStatus.APPROVED,
    ContentArticleStatus.ARCHIVED,
  ],
  [ContentArticleStatus.APPROVED]: [
    ContentArticleStatus.SCHEDULED,
    ContentArticleStatus.PUBLISHED,
    ContentArticleStatus.READY_FOR_REVIEW,
    ContentArticleStatus.ARCHIVED,
  ],
  [ContentArticleStatus.SCHEDULED]: [
    ContentArticleStatus.PUBLISHED,
    ContentArticleStatus.APPROVED,
    ContentArticleStatus.DRAFT,
    ContentArticleStatus.ARCHIVED,
  ],
  [ContentArticleStatus.PUBLISHED]: [
    ContentArticleStatus.ARCHIVED,
    // Unpublishing is the only way to edit a live article (its body is locked in
    // that state), and losing `published_at` is exactly why it is a transition
    // rather than a delete-and-recreate.
    ContentArticleStatus.DRAFT,
  ],
  [ContentArticleStatus.ARCHIVED]: [ContentArticleStatus.DRAFT],
};

export function canTransitionArticleStatus(
  from: ContentArticleStatus,
  to: ContentArticleStatus,
): boolean {
  return CONTENT_ARTICLE_TRANSITIONS[from]?.includes(to) ?? false;
}

/** States whose content is visible to an ordinary app user. */
export const CONTENT_VISIBLE_STATUSES: readonly ContentArticleStatus[] = [
  ContentArticleStatus.PUBLISHED,
];

/** Editing is refused while an article is live; it must be un-published first. */
export const CONTENT_LOCKED_FOR_EDIT_STATUSES: readonly ContentArticleStatus[] = [
  ContentArticleStatus.PUBLISHED,
  ContentArticleStatus.SCHEDULED,
];
