// The desktop catalog's words in each language it ships, and whether words on screen are shown whole.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from '@playwright/test'

export const LANGUAGES = [
  'en',
  'de',
  'es',
  'fr',
  'ja',
  'ko',
  'pt',
  'ru',
  'tr',
  'zh',
  'zh-Hant'
] as const

/** A word of the desktop catalog in one of its languages. */
export function catalogWord(language: string, key: string): string {
  const catalog: unknown = JSON.parse(
    readFileSync(join(__dirname, '../../src/renderer/src/i18n/locales', `${language}.json`), 'utf8')
  )
  const word = key
    .split('.')
    .reduce<unknown>((part, name) => Reflect.get(Object(part), name), catalog)
  if (typeof word !== 'string') {
    throw new Error(`${key} has no ${language} words`)
  }
  return word
}

type Unseen = Partial<Record<'lines' | 'clipped' | 'place' | 'scrolled', true>>

/**
 * Where these words fall short of being read whole. Expect `{}`.
 * - `lines`: a line they take runs outside their own block.
 * - `clipped`: a line runs outside a box that clips it (overflow other than visible, or paint
 *   containment) between their block and `place`, up to the first box holding both.
 * - `place`: a line runs outside `place`.
 * - `scrolled`: their block holds more than it shows, or `place` scrolls (overflow auto or scroll) and
 *   holds more than it shows. A place that hides what overflows it can't be scrolled; words it cuts
 *   are `clipped`.
 * A `clip-path` or `mask` is not measured.
 */
export async function unseenWords(words: Locator, place: Locator): Promise<Unseen> {
  const held = await place.elementHandle()
  return words.evaluate((element, outer) => {
    if (!outer) {
      throw new Error('The place for these words is not on the page')
    }
    // An inline run of words is measured by the block it runs in.
    let block: Element = element
    while (getComputedStyle(block).display === 'inline' && block.parentElement) {
      block = block.parentElement
    }
    const range = document.createRange()
    range.selectNodeContents(element)
    const lines = [...range.getClientRects()].filter((line) => line.width > 0)
    /** Every line lies inside these edges, on the axes given. */
    const inside = (
      edges: { left: number; right: number; top: number; bottom: number },
      across = true,
      down = true
    ): boolean =>
      lines.every(
        (line) =>
          (!across || (line.left >= edges.left - 0.5 && line.right <= edges.right + 0.5)) &&
          (!down || (line.top >= edges.top - 0.5 && line.bottom <= edges.bottom + 0.5))
      )
    const scrolls = (box: Element): boolean =>
      box.scrollWidth > box.clientWidth + 0.5 || box.scrollHeight > box.clientHeight + 0.5
    /** Whether a box cuts the lines off where they leave its padding box. */
    const cuts = (box: Element): boolean => {
      const style = getComputedStyle(box)
      const painted = /paint|strict|content/.test(style.contain)
      const across = painted || style.overflowX !== 'visible'
      const down = painted || style.overflowY !== 'visible'
      if (!across && !down) {
        return false
      }
      const frame = box.getBoundingClientRect()
      const left = frame.left + box.clientLeft
      const top = frame.top + box.clientTop
      const padding = { left, top, right: left + box.clientWidth, bottom: top + box.clientHeight }
      return !inside(padding, across, down)
    }
    const unseen: Record<string, true> = {}
    if (lines.length === 0 || !inside(block.getBoundingClientRect())) {
      unseen.lines = true
    }
    for (let box = block.parentElement; box; box = box.parentElement) {
      if (cuts(box)) {
        unseen.clipped = true
      }
      if (box.contains(outer)) {
        break
      }
    }
    if (!inside(outer.getBoundingClientRect())) {
      unseen.place = true
    }
    const scrollable = /auto|scroll/.test(
      `${getComputedStyle(outer).overflowX} ${getComputedStyle(outer).overflowY}`
    )
    if (scrolls(block) || (scrollable && scrolls(outer))) {
      unseen.scrolled = true
    }
    return unseen
  }, held)
}

/** How far a box stands in from the content edges of a place that holds it, left and right. */
export async function contentInsets(
  box: Locator,
  place: Locator
): Promise<{ left: number; right: number }> {
  const held = await place.elementHandle()
  return box.evaluate((element, outer) => {
    if (!outer) {
      throw new Error('The place for this box is not on the page')
    }
    const frame = outer.getBoundingClientRect()
    const inner = element.getBoundingClientRect()
    const style = getComputedStyle(outer)
    return {
      left: inner.left - frame.left - Number.parseFloat(style.paddingLeft),
      right: frame.right - inner.right - Number.parseFloat(style.paddingRight)
    }
  }, held)
}
