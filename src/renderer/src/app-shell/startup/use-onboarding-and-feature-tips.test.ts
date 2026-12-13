// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultOnboardingState } from '../../../../shared/onboarding/onboarding-defaults'
import type * as BotCatalog from '../../lib/bot-catalog'
import { useAppStore } from '../../store/index'
import { useOnboardingAndFeatureTips } from './use-onboarding-and-feature-tips'

vi.mock('../../lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  useBotsEnabled: () => true,
  useHasBot: () => false
}))

describe('manual setup', () => {
  const snapshot = useAppStore.getState()
  afterEach(() => {
    cleanup()
    useAppStore.setState(snapshot, true)
  })
  it('leaves a fresh profile untouched until explicit setup and never opens tips on close', () => {
    const openModal = vi.fn()
    const markFeatureTipsSeen = vi.fn()
    useAppStore.setState({ persistedUIReady: true, openModal, markFeatureTipsSeen })
    const { result } = renderHook(useOnboardingAndFeatureTips)
    expect(result.current.startSetup).toBeNull()
    const fresh = getDefaultOnboardingState()
    act(() => result.current.applyStartupOnboardingState(fresh))
    expect(result.current.shouldRender).toBe(false)
    expect(result.current.onboarding).toBe(fresh)
    expect(useAppStore.getState().contextualToursAutoEligible).toBeNull()
    act(() => result.current.startSetup?.())
    expect(result.current.shouldRender).toBe(true)
    act(() => result.current.setOnboarding({ ...fresh, closedAt: 1, outcome: 'dismissed' }))
    expect(result.current.shouldRender).toBe(false)
    expect(result.current.startSetup).toBeNull()
    expect(openModal).not.toHaveBeenCalled()
    expect(markFeatureTipsSeen).not.toHaveBeenCalled()
  })
  it('leaves a returning profile alone even when automatic tours used to be enabled', () => {
    useAppStore.setState({ persistedUIReady: true, contextualToursAutoEligible: true })
    const { result } = renderHook(useOnboardingAndFeatureTips)
    act(() =>
      result.current.applyStartupOnboardingState({
        ...getDefaultOnboardingState(),
        closedAt: 1,
        outcome: 'completed'
      })
    )
    expect(result.current.startSetup).toBeNull()
    expect(result.current.shouldRender).toBe(false)
    expect(useAppStore.getState().contextualToursAutoEligible).toBe(true)
  })
})
