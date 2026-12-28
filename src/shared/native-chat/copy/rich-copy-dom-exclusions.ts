// What a chat copy leaves out although the page holds it: controls, what a reader cannot select, and
// everything kept mounted while it is out of sight. Opacity is no sign of that, because the words of
// a streaming reply fade in.
import {
  isHiddenLeaf,
  isOwnSubtreeHidden,
  isSelectableElement,
  type StyleCaches
} from '../input/quotes/selection-dom-visibility'

/** Out of sight, out of a selection's reach, or the app's own words: nothing in them is copied. */
const HIDDEN_SELECTOR = [
  '[hidden]',
  '[inert]',
  '[aria-hidden="true"]',
  '.sr-only',
  '.select-none',
  '[data-native-chat-secret]',
  '[data-native-chat-find-skip]',
  // How long a turn has taken, above its reply: a button where steps fold under it, a line elsewhere.
  '[data-native-chat-turn-status]',
  // What it does now, at its foot.
  '[data-native-chat-turn-activity]',
  // Only what folds away: a link with a preview card says `closed` too.
  '[data-slot="collapse"][data-state="closed"]',
  '[data-slot="collapsible-content"][data-state="closed"]'
].join(', ')

/** Controls, pictures and players: their own words are never copied, but some stand for the author's. */
const CONTROL_SELECTOR = [
  'button',
  '[role="button"]',
  'input',
  'textarea',
  'select',
  'option',
  'script',
  'style',
  'template',
  'noscript',
  'img',
  'svg',
  'canvas',
  'iframe',
  'object',
  'embed',
  'video',
  'audio'
].join(', ')

/** Told by its markup alone, for the thousands of colored pieces inside a code block. */
export function isExcludedMarkup(element: Element): boolean {
  return element.matches(HIDDEN_SELECTOR) || isControlMarkup(element)
}

export function isControlMarkup(element: Element): boolean {
  return element.matches(CONTROL_SELECTOR)
}

export function isHiddenFromRichCopy(element: Element, caches: StyleCaches): boolean {
  return element.matches(HIDDEN_SELECTOR) || isOwnSubtreeHidden(element, caches)
}

export function isExcludedFromRichCopy(element: Element, caches: StyleCaches): boolean {
  return isExcludedMarkup(element) || isOwnSubtreeHidden(element, caches)
}

/** Asked of the element around each piece of text: a child can be visible in a hidden parent. */
export function showsSelectableText(element: Element, caches: StyleCaches): boolean {
  return isSelectableElement(element, caches) && !isHiddenLeaf(element, caches)
}

export function cachedStyle(element: Element, caches: StyleCaches): CSSStyleDeclaration | null {
  const cached = caches.style.get(element)
  if (cached !== undefined) {
    return cached
  }
  const view = element.ownerDocument.defaultView
  const style = view ? view.getComputedStyle(element) : null
  caches.style.set(element, style)
  return style
}
