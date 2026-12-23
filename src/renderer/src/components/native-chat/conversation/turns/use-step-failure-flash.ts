import { useEffect, useState } from 'react'

/** Long enough for the cross to be drawn (560ms) and shake before the turn's next step shows. */
export const STEP_FAILURE_FLASH_MS = 1_100

/** True for a moment after a step fails while the line is up; failures it was mounted with are past. */
export function useStepFailureFlash(failedSteps: number): boolean {
  const [seen, setSeen] = useState(failedSteps)
  const [flashing, setFlashing] = useState(false)
  if (failedSteps !== seen) {
    setSeen(failedSteps)
    setFlashing(failedSteps > seen)
  }
  useEffect(() => {
    if (!flashing) {
      return
    }
    const timer = setTimeout(() => setFlashing(false), STEP_FAILURE_FLASH_MS)
    return () => clearTimeout(timer)
  }, [flashing, seen])
  return flashing
}
