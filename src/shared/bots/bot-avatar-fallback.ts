/** The avatar tile's letter when the bot has no picture to show. */
export function botInitial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?'
}
