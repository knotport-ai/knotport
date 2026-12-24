// Models write the same idea in the words of whatever they saw last. Each group is one idea.
const SAME_IDEA: readonly (readonly string[])[] = [
  ['neutral', 'muted', 'default', 'gray', 'grey'],
  ['success', 'ok', 'good', 'positive', 'green'],
  ['warning', 'warn', 'caution', 'amber'],
  ['danger', 'bad', 'error', 'destructive', 'critical', 'negative', 'red'],
  ['accent', 'primary', 'brand'],
  ['info', 'blue'],
  ['secondary', 'default', 'neutral'],
  ['quiet', 'ghost', 'plain', 'text', 'link'],
  ['none', 'xs'],
  ['sm', 'small', 'xs'],
  ['md', 'medium', 'base'],
  ['lg', 'large', 'xl', '2xl'],
  ['regular', 'normal'],
  ['semibold', 'bold', 'strong'],
  ['start', 'left', 'top', 'flex-start'],
  ['center', 'middle'],
  ['middle', 'center'],
  ['end', 'right', 'bottom', 'flex-end'],
  ['between', 'space-between', 'justify']
]

/** The one of `values` that `written` means: itself, or a word for the same idea. */
export function resolveKpUiChoice<T extends string>(
  values: readonly T[],
  written: string
): T | undefined {
  const exact = values.find((value) => value === written)
  if (exact !== undefined) {
    return exact
  }
  const word = written.trim().toLowerCase()
  const ideas = SAME_IDEA.filter((words) => words.includes(word))
  return values.find((value) => value === word || ideas.some((words) => words[0] === value))
}
