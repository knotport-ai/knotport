import { useMemo } from 'react'
import type { BotItem } from '../../../../../shared/bots/bot-items'

/** The lines each row draws under itself, by row; undefined when none does. Kept while the counts hold,
 *  so a list re-read with the same counts moves nothing. */
export function useBotItemRowExtras(
  items: readonly BotItem[],
  extraLines: ((item: BotItem) => number) | null
): readonly number[] | undefined {
  const key = useMemo(() => {
    const counts = extraLines ? items.map(extraLines) : []
    return counts.some((lines) => lines > 0) ? counts.join(',') : ''
  }, [items, extraLines])
  return useMemo(() => (key ? key.split(',').map(Number) : undefined), [key])
}
