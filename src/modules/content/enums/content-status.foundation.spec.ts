import {
  canTransitionArticleStatus,
  CONTENT_ARTICLE_STATUSES,
  CONTENT_ARTICLE_TRANSITIONS,
  CONTENT_LOCKED_FOR_EDIT_STATUSES,
  ContentArticleStatus,
} from './content-status.enum';

/**
 * The editorial workflow, as data rather than as a comment.
 *
 * `PUBLISHED` is reachable only from `APPROVED` or `SCHEDULED`, and `APPROVED`
 * only from `READY_FOR_REVIEW`: an article cannot be pushed in front of a reader
 * without somebody having reviewed it, and self-approval from a draft is the way a
 * CMS rots. `ARCHIVED` is terminal except for an explicit return to draft.
 */
describe('content article status machine', () => {
  it('lists the workflow in the order an editor walks it', () => {
    expect(CONTENT_ARTICLE_STATUSES).toEqual([
      'DRAFT',
      'READY_FOR_REVIEW',
      'APPROVED',
      'SCHEDULED',
      'PUBLISHED',
      'ARCHIVED',
    ]);
  });

  it('forbids skipping review', () => {
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.DRAFT,
        ContentArticleStatus.PUBLISHED,
      ),
    ).toBe(false);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.DRAFT,
        ContentArticleStatus.SCHEDULED,
      ),
    ).toBe(false);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.DRAFT,
        ContentArticleStatus.READY_FOR_REVIEW,
      ),
    ).toBe(true);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.READY_FOR_REVIEW,
        ContentArticleStatus.APPROVED,
      ),
    ).toBe(true);
  });

  it('lets a reviewer send an article back, but not an archived one forward', () => {
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.APPROVED,
        ContentArticleStatus.READY_FOR_REVIEW,
      ),
    ).toBe(true);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.PUBLISHED,
        ContentArticleStatus.DRAFT,
      ),
    ).toBe(true);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.ARCHIVED,
        ContentArticleStatus.DRAFT,
      ),
    ).toBe(true);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.ARCHIVED,
        ContentArticleStatus.PUBLISHED,
      ),
    ).toBe(false);
  });

  it('publishes from an approved or scheduled state only', () => {
    expect(
      CONTENT_ARTICLE_TRANSITIONS[ContentArticleStatus.PUBLISHED],
    ).toContain(ContentArticleStatus.ARCHIVED);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.APPROVED,
        ContentArticleStatus.PUBLISHED,
      ),
    ).toBe(true);
    expect(
      canTransitionArticleStatus(
        ContentArticleStatus.SCHEDULED,
        ContentArticleStatus.PUBLISHED,
      ),
    ).toBe(true);
  });

  it('locks live content from in-place edits', () => {
    expect(CONTENT_LOCKED_FOR_EDIT_STATUSES).toEqual(
      expect.arrayContaining([
        ContentArticleStatus.PUBLISHED,
        ContentArticleStatus.SCHEDULED,
      ]),
    );
    expect(CONTENT_LOCKED_FOR_EDIT_STATUSES).not.toContain(
      ContentArticleStatus.DRAFT,
    );
  });

  it('never lists a transition to a status outside the workflow', () => {
    for (const targets of Object.values(CONTENT_ARTICLE_TRANSITIONS)) {
      for (const target of targets) {
        expect(CONTENT_ARTICLE_STATUSES).toContain(target);
      }
    }
  });
});
