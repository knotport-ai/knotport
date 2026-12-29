let holds = 0

/**
 * An update that saves the windows and then exits would cut off anything started meanwhile, so
 * worker starts and scheduled runs wait. The returned release is safe to call more than once.
 */
export function holdWorkIntake(): () => void {
  let held = true
  holds += 1
  return () => {
    if (held) {
      held = false
      holds -= 1
    }
  }
}

export function isWorkIntakeHeld(): boolean {
  return holds > 0
}
