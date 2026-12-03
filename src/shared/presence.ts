/**
 * Arriving and leaving, for the small things that come and go: a button that only exists while
 * cards are selected, a warning, a pill in the title bar. An element opts in with one of the
 * `pop` classes (see "Presence" in index.css):
 *
 *   pop-x  a thing in a row: it opens a space for itself, and closes it again
 *   pop-y  a block in a column: the same, downwards
 *   pop    a thing that floats: it fades up into place
 *
 * Arriving is CSS alone. Leaving cannot be: React takes the element out of the page the moment it
 * is no longer rendered. So this puts each removed element straight back where it was, inert and
 * marked `data-leaving`, lets its leave animation play, and then removes it for good. The element
 * is the real one, so it still shows what it showed last ("3 selected", not "0 selected").
 */
const POPS = '.pop, .pop-x, .pop-y';
/** The first screenful appears as it is; things animate in only once the app is up. */
const QUIET_START_MS = 800;

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function linger(node: HTMLElement | SVGElement, parent: Element, previous: Node | null, next: Node | null): void {
  node.dataset.leaving = '';
  node.setAttribute('inert', '');
  // The old next sibling may have been removed for good in the same update; then the previous one will do.
  if (next?.parentNode === parent) parent.insertBefore(node, next);
  else if (previous?.parentNode === parent) parent.insertBefore(node, previous.nextSibling);
  else parent.append(node);
  // Asking for the animations also starts them. With none (reduced motion, a hidden element) it goes at once.
  void Promise.allSettled(node.getAnimations().map((animation) => animation.finished)).then(() => node.remove());
}

function onMutations(records: MutationRecord[]): void {
  if (reducedMotion.matches) return;
  // Last removed first: when neighbours go in one update, each one's old next sibling is back in
  // place by the time it is needed, so they keep their order.
  for (const record of [...records].reverse()) {
    const parent = record.target;
    if (!(parent instanceof Element) || !parent.isConnected) continue;
    for (const node of [...record.removedNodes].reverse()) {
      if (!(node instanceof HTMLElement || node instanceof SVGElement)) continue;
      // Still in the page: it was moved, not removed. Marked: it is one of ours, leaving for good.
      if (node.isConnected || node.dataset.leaving !== undefined || !node.matches(POPS)) continue;
      linger(node, parent, record.previousSibling, record.nextSibling);
    }
  }
}

/** Starts watching for the lifetime of the page. */
export function watchPresence(): void {
  new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true });
  window.setTimeout(() => {
    document.documentElement.dataset.presence = '';
  }, QUIET_START_MS);
}
