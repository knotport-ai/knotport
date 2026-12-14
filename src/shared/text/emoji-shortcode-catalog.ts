export type StandardEmojiShortcodeEntry = {
  emoji: string
  shortcode: string
}

/** Shape of `emojibase-data/en/shortcodes/emojibase.json`: hexcode -> shortcode or aliases. */
export type EmojiShortcodeDataset = Readonly<Record<string, string | readonly string[]>>

// Skin-tone aliases (`wave_tone3`) are ~40% of the dataset and would drown the suggestion list.
const SKIN_TONE_SHORTCODE = /_tone\d(?:-\d)?$/

export function createStandardEmojiShortcodeEntries(
  dataset: EmojiShortcodeDataset
): readonly StandardEmojiShortcodeEntry[] {
  return Object.entries(dataset).flatMap(([hexcode, value]) => {
    const shortcodes = (typeof value === 'string' ? [value] : value).filter(
      (shortcode) => !SKIN_TONE_SHORTCODE.test(shortcode)
    )
    if (shortcodes.length === 0) {
      return []
    }
    const emoji = hexcodeToEmoji(hexcode)
    return shortcodes.map((shortcode) => ({ emoji, shortcode }))
  })
}

function hexcodeToEmoji(hexcode: string): string {
  return hexcode
    .split('-')
    .map((codepoint) => String.fromCodePoint(Number.parseInt(codepoint, 16)))
    .join('')
}
