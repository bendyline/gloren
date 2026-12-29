/** What a tab has to say while the person looks at something else. */
export type TabNotice =
  /** The page waits for an answer, such as whether it may use the camera. */
  | { readonly kind: 'asks' }
  /** A check found something new since the person was last there. */
  | { readonly kind: 'changed'; readonly at: number }
  /** What the site itself counts, such as messages. */
  | { readonly kind: 'unread'; readonly count: number };

const COUNT = /^\s*\((\d{1,3}(?:[.,]\d{3})+|\d{1,6})\+?\)\s/;

/**
 * How many new things a page says it has. Sites write that before their title, as in `(3) Feed`.
 * Elsewhere in a title, a number is mostly a year. Zero when it says nothing.
 */
export const unreadIn = (title: string): number =>
  Number(COUNT.exec(title)?.[1]?.replace(/[.,]/g, '') ?? 0);

export const withoutUnread = (title: string): string => title.replace(COUNT, '');
