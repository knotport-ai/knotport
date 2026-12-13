/** `knotport open` launches carry this so Knotport shows its window without taking the foreground. */
export const BACKGROUND_OPEN_ARG = '--knotport-background-open'

export function argvRequestsBackgroundOpen(argv: readonly string[]): boolean {
  return argv.includes(BACKGROUND_OPEN_ARG)
}
