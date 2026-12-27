/** Whether a visitor can see it. Hidden text is a usual way to say something only to a machine. */
export function isShown(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true })) {
    // It has no box of its own, and what is in it has.
    if (getComputedStyle(element).display !== 'contents') return false;
  }
  if (!(element instanceof HTMLElement) || element.offsetWidth > 1 || element.offsetHeight > 1) {
    return true;
  }
  // One pixel, as for text that only a screen reader should find.
  return getComputedStyle(element).overflow === 'visible';
}

export function childrenOf(element: Element): Iterable<Node> {
  if (element instanceof HTMLSlotElement) {
    const assigned = element.assignedNodes({ flatten: true });
    if (assigned.length > 0) return assigned;
  }
  return (element.shadowRoot ?? element).childNodes;
}
