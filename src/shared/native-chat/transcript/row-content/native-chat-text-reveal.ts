import {
  STREAMING_TEXT_LAG_S,
  stepNativeChatAdaptivePace,
  type NativeChatAdaptivePace,
  type NativeChatAdaptivePacing
} from './native-chat-adaptive-pace'

/** Whitespace-free script ranges used as character-sized reveal units. */
export const SPACELESS_SCRIPT_RANGES = String.raw`\u2e80-\ud7ff\uf900-\uffef`
const SPACELESS_SCRIPT_CHAR = new RegExp(`[${SPACELESS_SCRIPT_RANGES}]`, 'u')

/** Shared with whatever splits the drawn text into words, so both end words alike. */
export function isSpacelessScriptChar(char: string): boolean {
  return SPACELESS_SCRIPT_CHAR.test(char)
}

export const NATIVE_CHAT_TEXT_REVEAL_DELAY_MS = 350

/** An unfinished word is held until its end arrives, but no longer than this… */
const HELD_WORD_MS = STREAMING_TEXT_LAG_S * 1000
/** …nor past this many characters, so a long URL keeps moving. */
const HELD_WORD_MAX_CHARS = 48

/** How a reveal is paced: every arrival within so many milliseconds, or by the waiting text. */
export type NativeChatRevealPacing = number | NativeChatAdaptivePacing

type TextArrival = { from: number; to: number; at: number }

export type NativeChatTextReveal = {
  source: string
  shown: number
  arrivals: TextArrival[]
  /** The reply redraws whole each step, so for the rest of it, it shows only its saves, as main does. */
  drawsWhole?: true
  /** The save revision such a reply's text is from, so a remount takes any save made since. */
  savedAt?: number
  /** For such a reply, the time between its last two saves, which paces how each save is shown. */
  saveGapMs?: number
  /** The arrival time of the save whose first half is drawn, so a remount doesn't draw it again. */
  halfDrawnAt?: number
  /** For a reveal paced by its waiting text, how far and how fast it is going. */
  pace?: NativeChatAdaptivePace
}

/** The surface's frame clock; the reveal steps once a frame. */
export type NativeChatTextRevealFrames = {
  now: () => number
  request: (step: () => void) => number
  cancel: (frame: number) => void
  /** How long the last step took to render, timed by the surface around that render alone. */
  stepCost?: (ms: number) => void
  /** Whether this reply's steps have been slow enough to show it redrawn whole each step. */
  redrawsWhole?: () => boolean
}

function endsWord(char: string): boolean {
  return /\s/.test(char) || isSpacelessScriptChar(char)
}

export function pacedTextEnd(text: string, position: number, holdPartialWord: boolean): number {
  const from = Math.floor(position)
  if (from >= text.length) {
    return text.length
  }
  let end = from
  while (end < text.length && !endsWord(text[end])) {
    end += 1
  }
  if (end < text.length || !holdPartialWord) {
    return end
  }
  let start = from
  while (start > 0 && !endsWord(text[start - 1])) {
    start -= 1
  }
  return start
}

/** A reply redrawn whole stays so when its text is replaced. */
function keptMode(
  previous: NativeChatTextReveal
): Pick<NativeChatTextReveal, 'drawsWhole' | 'savedAt' | 'saveGapMs'> {
  return previous.drawsWhole
    ? { drawsWhole: true, savedAt: previous.savedAt, saveGapMs: previous.saveGapMs }
    : {}
}

export function arriveNativeChatText(
  previous: NativeChatTextReveal,
  source: string,
  at: number
): NativeChatTextReveal {
  if (source === previous.source) {
    return previous
  }
  if (!source.startsWith(previous.source)) {
    return { ...keptMode(previous), source, shown: source.length, arrivals: [] }
  }
  return {
    ...previous,
    source,
    arrivals: [...previous.arrivals, { from: previous.source.length, to: source.length, at }]
  }
}

function advanceNativeChatTextByBacklog(
  previous: NativeChatTextReveal,
  now: number,
  { ended }: NativeChatAdaptivePacing
): NativeChatTextReveal {
  const { source, shown, arrivals } = previous
  const length = source.length
  if (shown >= length) {
    return previous
  }
  const pace = stepNativeChatAdaptivePace(previous.pace, {
    shown,
    length,
    waitingSince: arrivals[0]?.at ?? previous.pace?.at ?? now,
    now,
    ended
  })
  const lastWordMayGrow =
    !ended &&
    !endsWord(source[length - 1]!) &&
    now - (arrivals.at(-1)?.at ?? now) < HELD_WORD_MS &&
    pace.position - shown < HELD_WORD_MAX_CHARS
  const reached =
    pace.position >= length && !lastWordMayGrow
      ? length
      : pacedTextEnd(source, Math.min(pace.position, length - 1), lastWordMayGrow)
  const next = Math.max(shown, reached)
  return { ...previous, shown: next, pace, arrivals: arrivals.filter(({ to }) => to > next) }
}

/** Each arrival has its own deadline; later arrivals can only bring earlier text forward. */
export function advanceNativeChatText(
  previous: NativeChatTextReveal,
  now: number,
  pacing: NativeChatRevealPacing = NATIVE_CHAT_TEXT_REVEAL_DELAY_MS
): NativeChatTextReveal {
  if (typeof pacing !== 'number') {
    return advanceNativeChatTextByBacklog(previous, now, pacing)
  }
  const revealMs = pacing
  let position = previous.arrivals[0]?.from ?? previous.shown
  let due = previous.shown
  for (const arrival of previous.arrivals) {
    const fraction = Math.min(1, Math.max(0, (now - arrival.at) / revealMs))
    position += (arrival.to - arrival.from) * fraction
    if (fraction === 1) {
      due = Math.max(due, arrival.to)
    }
  }
  const shown = Math.max(due, pacedTextEnd(previous.source, position, due < previous.source.length))
  return {
    ...previous,
    shown: Math.max(previous.shown, shown),
    arrivals: previous.arrivals.filter((arrival) => arrival.at + revealMs > now)
  }
}

/** Resume remembered reveal position on remount; begun marks replies first seen while the reader watched. */
export function startNativeChatTextReveal(
  text: string,
  streaming: boolean,
  remembered: NativeChatTextReveal | undefined,
  begun: boolean,
  now: number,
  pacing: NativeChatRevealPacing = NATIVE_CHAT_TEXT_REVEAL_DELAY_MS
): NativeChatTextReveal {
  // A reply shown only at its saves resumes its save's reveal; newer live text waits for a save.
  // One paced by its save gap resumes where it was, and its drawing times the rest.
  if (remembered?.drawsWhole && streaming && text.startsWith(remembered.source)) {
    return remembered.saveGapMs === undefined
      ? advanceNativeChatText(remembered, now, typeof pacing === 'number' ? pacing : undefined)
      : remembered
  }
  // Text received while unmounted has no arrival timestamp: show it without adding latency.
  if (remembered?.source === text && streaming) {
    return advanceNativeChatText(remembered, now, pacing)
  }
  const shown = streaming && !remembered && begun ? 0 : text.length
  return arriveNativeChatText(
    {
      ...(remembered ? keptMode(remembered) : {}),
      source: text.slice(0, shown),
      shown,
      arrivals: []
    },
    text,
    now
  )
}

export function nativeChatTextAppended(previous: NativeChatTextReveal, text: string): boolean {
  return text.startsWith(previous.source) && text.length > previous.source.length
}

/** The reveal once the row's text or streaming state changes. */
export function receiveNativeChatText(
  previous: NativeChatTextReveal,
  text: string,
  streaming: boolean,
  reducedMotion: boolean,
  now: number,
  pacing: NativeChatRevealPacing = NATIVE_CHAT_TEXT_REVEAL_DELAY_MS
): NativeChatTextReveal {
  // Unchanged text whose reveal only its drawing steps (no delay to run out) needs no work.
  if (pacing === Infinity && !reducedMotion && text === previous.source) {
    return previous
  }
  const immediate =
    reducedMotion ||
    (!streaming &&
      !nativeChatTextAppended(previous, text) &&
      previous.shown === previous.source.length)
  return immediate
    ? { ...keptMode(previous), source: text, shown: text.length, arrivals: [] }
    : advanceNativeChatText(arriveNativeChatText(previous, text, now), now, pacing)
}

/** Step each frame until complete and return cancellation. Deadline timers keep hidden windows on time when animation frames stop. */
export function playNativeChatTextReveal(
  current: () => NativeChatTextReveal,
  step: (next: NativeChatTextReveal) => void,
  frames: NativeChatTextRevealFrames,
  revealMs = NATIVE_CHAT_TEXT_REVEAL_DELAY_MS
): () => void {
  let frame = 0
  let deadline: ReturnType<typeof setTimeout> | undefined
  const tick = (): void => {
    frames.cancel(frame)
    clearTimeout(deadline)
    const now = frames.now()
    const next = advanceNativeChatText(current(), now, revealMs)
    step(next)
    if (next.shown >= next.source.length) {
      return
    }
    frame = frames.request(tick)
    const earliest = Math.min(...next.arrivals.map((arrival) => arrival.at + revealMs))
    deadline = setTimeout(tick, Math.max(0, earliest - now))
  }
  tick()
  return () => {
    frames.cancel(frame)
    clearTimeout(deadline)
  }
}

/** A reply shown at its saves, once it has received text: the save it is at, and while paced by
 *  its save gap, only its last arrival, which alone times the next draw. Unchanged text keeps its
 *  object unless the save moved on (a save can keep the text and change only its attribution). */
export function nativeChatSaveReceived(
  next: NativeChatTextReveal,
  previous: NativeChatTextReveal,
  savedAt: number | undefined,
  saveGapMs: number | undefined,
  paced: boolean
): NativeChatTextReveal {
  if (next === previous) {
    return next.savedAt === savedAt ? next : { ...next, savedAt }
  }
  return { ...next, arrivals: paced ? next.arrivals.slice(-1) : next.arrivals, savedAt, saveGapMs }
}

/** A save's redraw waits this long, a few times at most, while a key or click is waiting, so
 *  typing is handled before a whole-reply redraw rather than after it. */
const INPUT_WAIT_MS = 50
const INPUT_WAITS = 4

/** A reply shown at its saves shows each this long after the one before, at most, so a slow
 *  stream doesn't hold its text back for longer. */
const MAX_SAVE_GAP_MS = 8000

/** Shows a save of a reply drawn whole in two redraws: half its unshown text at once and the rest
 *  half the gap between saves after the save came, so its text keeps moving between saves instead
 *  of jumping once and waiting. A save that comes sooner replaces the second redraw. Without a gap
 *  (the first save, or the turn's last) the rest follows after the usual reveal delay. */
export function playNativeChatSaveReveal(
  reveal: NativeChatTextReveal,
  onScreen: number,
  step: (next: NativeChatTextReveal) => void,
  /** Paced by the gap between saves while streaming; otherwise the usual reveal delay. */
  paced: boolean,
  inputPending: () => boolean = () => false,
  now = performance.now()
): () => void {
  const gapMs = paced ? reveal.saveGapMs : undefined
  const end = reveal.source.length
  let current = reveal
  const draw = (to: number, halfDrawnAt = current.halfDrawnAt): void => {
    const shown = Math.max(to, current.shown)
    const arrivals = shown < end ? current.arrivals : []
    current = { ...current, shown, arrivals, halfDrawnAt }
    step(current)
  }
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (run: () => void, ms: number): void => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      run()
    }, ms)
    timers.add(timer)
  }
  const stop = (): void => timers.forEach(clearTimeout)
  // A whole-reply redraw lets a waiting key or click go first.
  const drawAfterInput = (to: number, halfDrawnAt?: number, waits = 0): void => {
    if (waits < INPUT_WAITS && inputPending()) {
      later(() => drawAfterInput(to, halfDrawnAt, waits + 1), INPUT_WAIT_MS)
    } else {
      draw(to, halfDrawnAt)
    }
  }
  // Never back: the reveal may already show more than the screen does, or all of it.
  const from = Math.max(onScreen, reveal.shown)
  if (from >= end) {
    return () => {}
  }
  const savedAt = reveal.arrivals.at(-1)?.at ?? now
  const halfGap =
    gapMs === undefined ? NATIVE_CHAT_TEXT_REVEAL_DELAY_MS : Math.min(MAX_SAVE_GAP_MS, gapMs) / 2
  const wait = savedAt + Math.max(NATIVE_CHAT_TEXT_REVEAL_DELAY_MS, halfGap) - now
  if (wait <= 0) {
    drawAfterInput(end)
    return stop
  }
  if (reveal.halfDrawnAt !== savedAt) {
    // Recorded even when the midpoint adds nothing (one unfinished word), so it isn't sought again.
    const middle = Math.max(from, pacedTextEnd(reveal.source, from + (end - from) / 2, true))
    drawAfterInput(middle, savedAt)
  }
  later(() => drawAfterInput(end), wait)
  return stop
}

/** Steps only when a clock that spaces its own steps fires (see `nativeChatRevealStepFrames`). */
export function playNativeChatTextRevealOnClock(
  current: () => NativeChatTextReveal,
  step: (next: NativeChatTextReveal) => void,
  frames: NativeChatTextRevealFrames,
  pacing: NativeChatRevealPacing = NATIVE_CHAT_TEXT_REVEAL_DELAY_MS
): () => void {
  let stopped = false
  const tick = (): void => {
    const next = advanceNativeChatText(current(), frames.now(), pacing)
    step(next)
    // A step can bring in new text, whose render replaces this reveal with one of its own.
    if (!stopped && next.shown < next.source.length) {
      frame = frames.request(tick)
    }
  }
  let frame = frames.request(tick)
  return () => {
    stopped = true
    frames.cancel(frame)
  }
}
