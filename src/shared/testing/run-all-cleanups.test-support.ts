/** Runs every cleanup in order even when some fail, then throws their errors together. */
export async function runAllCleanups(
  steps: (() => Promise<void> | void)[],
  label: string
): Promise<void> {
  const errors: unknown[] = []
  for (const step of steps) {
    try {
      await step()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, label)
  }
}
