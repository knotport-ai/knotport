// The last check before a copy is written: nothing in it may be a word the browser would not have
// copied from the same selection. It holds for any page, so a hidden part that the reader of the
// page does not know about still cannot leak.
import {
  mapRichCopyRuns,
  richCopyWords,
  type RichCopyBlock,
  type RichCopyImageRun
} from './rich-copy-document'

function comparable(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase()
}

/** Long enough that finding them again further on is no accident. */
const REJOIN_LENGTH = 4

/** Where `words` end in `native` when read from `from` on, stepping over what only it holds; or -1. */
function endOfWords(words: string, native: string, from: number): number {
  let at = from
  for (let index = 0; index < words.length;) {
    if (words[index] === native[at]) {
      index += 1
      at += 1
      continue
    }
    at = native.indexOf(words.slice(index, index + REJOIN_LENGTH), at)
    if (at === -1) {
      return -1
    }
  }
  return at
}

/** The names of pictures met since the last words, of which only what stands before `until` was selected. */
function unselectedNames(
  pictures: readonly { run: RichCopyImageRun; name: string }[],
  native: string,
  from: number,
  until: number
): RichCopyImageRun[] {
  const between = native.slice(from, until)
  let at = 0
  return pictures.flatMap(({ run, name }) => {
    const found = between.indexOf(name, at)
    if (found === -1) {
      return [run]
    }
    at = found + name.length
    return []
  })
}

/**
 * The blocks as they may be copied, or null when a word of theirs is not in `nativeText`, in the
 * same order. The name of a picture that cannot travel stays only where the reader saw it as words.
 */
export function onlyNativeWords(
  blocks: readonly RichCopyBlock[],
  nativeText: string
): readonly RichCopyBlock[] | null {
  const native = comparable(nativeText)
  const unselected = new Set<RichCopyImageRun>()
  let pictures: { run: RichCopyImageRun; name: string }[] = []
  let at = 0
  const settlePictures = (until: number): void => {
    unselectedNames(pictures, native, at, until).forEach((run) => unselected.add(run))
    pictures = []
  }
  for (const words of richCopyWords(blocks)) {
    const text = comparable(words.text)
    if (words.type === 'picture') {
      pictures.push({ run: words.run, name: text })
    } else if (words.type === 'selected' && text) {
      const end = endOfWords(text, native, at)
      if (end === -1) {
        return null
      }
      if (pictures.length > 0) {
        settlePictures(Math.max(at, native.indexOf(text.slice(0, REJOIN_LENGTH), at)))
      }
      at = end
    }
  }
  settlePictures(native.length)
  return unselected.size === 0
    ? blocks
    : mapRichCopyRuns(blocks, (run) =>
        run.type === 'image' && unselected.has(run) ? { ...run, alt: '' } : run
      )
}
