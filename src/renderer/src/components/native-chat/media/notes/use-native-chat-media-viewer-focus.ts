import { useRef } from 'react'

/** One open viewer (the same body across every image it steps through): where focus was when it
 *  opened, and the opener's ancestors, to find its replacement if the opener is gone on close. */
type NativeChatMediaViewerFocusSession = {
  opener: Element | null
  around: Element[]
}

/** How far up from the opener its replacement is looked for. */
const AROUND_LEVELS = 4

/** What took the opener's place once it is gone (a chip the viewer's marked copy replaced): the last
 *  control like it, by tag and label up to its first colon, in its nearest ancestor still on the
 *  page. Failing that, that ancestor's first focusable control. */
function replacementFor(opener: Element, around: readonly Element[]): HTMLElement | null {
  const label = (element: Element): string =>
    (element.getAttribute('aria-label') ?? '').split(':')[0]
  const container = around.find((element) => element.isConnected)
  if (!container) {
    return null
  }
  const controls = [
    ...container.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])')
  ]
  const alike = controls.filter(
    (control) => control.tagName === opener.tagName && label(control) === label(opener)
  )
  return alike.at(-1) ?? controls[0] ?? null
}

// The control the pointer last pressed. A mouse click on a tile may leave focus on the page (macOS
// does not focus buttons on click), and that control is still what opened the viewer.
let pressed: Element | null = null
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (event) => {
      pressed =
        event.target instanceof Element
          ? event.target.closest('button, a[href], [tabindex]:not([tabindex="-1"])')
          : null
    },
    true
  )
}

// Named by whatever opens the viewer from elsewhere: the chat's image set closes before handing an
// image over, so neither focus nor the last pressed control (in the closed set) is its tile.
let nominated: Element | null = null

// The draft image that took the opener's place (the marked copy that replaced a reopened chip):
// focus goes to it by its attachment id, whatever number or label it now shows.
let replacement: string | null = null

/** The marked copy that replaced this viewer's chip: closing returns focus to it. */
export function nominateNativeChatMediaViewerReplacement(attachmentId: string | undefined): void {
  replacement = attachmentId ?? null
}

/** The control the next viewer to open returns focus to on close. */
export function nominateNativeChatMediaViewerOpener(opener: Element | null | undefined): void {
  nominated = opener ?? null
}

/** Nominates the tile of a message's image `at`: each image's tile is a child of its group. */
export function nominateNativeChatMediaViewerTile(group: Element | null, at: number): void {
  nominateNativeChatMediaViewerOpener(group?.children[at]?.querySelector('button'))
}

function openBody(session: NativeChatMediaViewerFocusSession, event: Event): void {
  const active = document.activeElement
  session.opener = nominated ?? (active && active !== document.body ? active : pressed)
  nominated = null
  session.around = []
  for (
    let element = session.opener?.parentElement ?? null;
    element && session.around.length < AROUND_LEVELS;
    element = element.parentElement
  ) {
    session.around.push(element)
  }
  event.preventDefault()
}

function closeBody(session: NativeChatMediaViewerFocusSession, event: Event): void {
  const previous = session.opener
  const around = session.around
  session.opener = null
  session.around = []
  const replacedBy = replacement
    ? document.querySelector<HTMLElement>(
        `[data-native-chat-attachment-id="${CSS.escape(replacement)}"]`
      )
    : null
  replacement = null
  const target =
    previous instanceof HTMLElement && previous.isConnected
      ? previous
      : (replacedBy ?? (previous ? replacementFor(previous, around) : null))
  if (target) {
    event.preventDefault()
    target.focus({ preventScroll: true })
  }
}

/** Focus for the viewer: it starts on the media when the viewer opens and stays where it is while
 *  the viewer steps between images (no ring flashes on a new element); closing returns it to what
 *  opened the viewer. */
export function useNativeChatMediaViewerFocus(focusMedia: () => void): {
  onOpenAutoFocus: (event: Event) => void
  onCloseAutoFocus: (event: Event) => void
} {
  const session = useRef<NativeChatMediaViewerFocusSession>({ opener: null, around: [] })
  return {
    onOpenAutoFocus: (event) => {
      openBody(session.current, event)
      focusMedia()
    },
    onCloseAutoFocus: (event) => closeBody(session.current, event)
  }
}
