import { useState, type ReactNode } from 'react'
import { Button } from '../components/ui/button'

/** Counts its presses, for a scene that moves on one state at a time. */
export function useFixtureStep(name: string): [number, ReactNode] {
  const [step, setStep] = useState(0)
  return [
    step,
    <Button
      key={name}
      size="xs"
      variant="ghost"
      data-step={name}
      onClick={() => setStep((current) => current + 1)}
    >
      {name}
    </Button>
  ]
}
