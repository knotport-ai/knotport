import * as React from 'react'
import { cn } from '@/lib/class-names'

const VALUE_ALIGN = { start: 'items-start', center: 'items-center', end: 'items-end' }

/**
 * A number that changes in place (a percentage, a timer, a count) in a slot already as wide as `reserve`,
 * its widest expected form. Tabular digits make every other value of that form just as wide. The ruler
 * comes after the value, so inline text still lines up with the value's own baseline.
 */
export function NumericText({
  value,
  reserve,
  align = 'end',
  className,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children'> & {
  value: React.ReactNode
  /** Such as `100%`, `59m 59s` or `999`. */
  reserve: string
  align?: keyof typeof VALUE_ALIGN
}): React.JSX.Element {
  return (
    <span
      data-slot="numeric-text"
      data-reserve={reserve}
      className={cn(
        'inline-flex shrink-0 flex-col whitespace-nowrap tabular-nums after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]',
        VALUE_ALIGN[align],
        className
      )}
      {...props}
    >
      <span>{value}</span>
    </span>
  )
}

/** Stands in for the number while its sentence is translated; no wording can contain it. */
const NUMBER_PLACE = '\uE000'

/**
 * A translated sentence with a number that changes in place, such as "Downloading 42%". `sentence` puts
 * whatever it is given where the number goes, so the words keep each language's own order around a slot
 * that is always as wide as `reserve`.
 */
export function NumericPhrase({
  sentence,
  value,
  reserve
}: {
  sentence: (number: string) => string
  value: React.ReactNode
  reserve: string
}): React.JSX.Element {
  const [before, after] = sentence(NUMBER_PLACE).split(NUMBER_PLACE)
  return (
    <>
      {before}
      {/* A number that ends the sentence keeps its first digit by the words and grows into the free space. */}
      <NumericText value={value} reserve={reserve} align={after ? 'end' : 'start'} />
      {after}
    </>
  )
}
