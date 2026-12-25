// @vitest-environment happy-dom
// Raised toasts follow the topmost modal: a viewer lifted above a popover would otherwise cover them.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { toasterModalLayerZ, useToasterModalLayer } from './toaster-modal-layer'

afterEach(() => {
  cleanup()
  document.body.removeAttribute('data-modal-overlay-open')
  document.body.removeAttribute('data-modal-overlay-layer')
})

it('keeps the main.css tiers for a dialog on its resting tier', () => {
  expect(toasterModalLayerZ(50)).toEqual({ dimmed: 49, raised: 60 })
})

it('dims just under and raises just over a modal lifted above popovers', () => {
  expect(toasterModalLayerZ(62)).toEqual({ dimmed: 61, raised: 63 })
  expect(toasterModalLayerZ(111)).toEqual({ dimmed: 110, raised: 112 })
})

it('passes the lifted tiers to the toaster only while a lifted modal is open', async () => {
  const wrapper = { current: document.createElement('div') }
  const { result } = renderHook(() => useToasterModalLayer(wrapper))
  expect(result.current.layerStyle).toBeUndefined()
  await act(async () => {
    document.body.setAttribute('data-modal-overlay-open', '')
    document.body.setAttribute('data-modal-overlay-layer', '50')
  })
  expect(result.current.layerStyle).toBeUndefined()
  await act(async () => {
    document.body.setAttribute('data-modal-overlay-layer', '62')
  })
  expect(result.current.layerStyle).toEqual({
    '--toaster-dimmed-z-index': 61,
    '--toaster-raised-z-index': 63
  })
  await act(async () => {
    document.body.removeAttribute('data-modal-overlay-open')
    document.body.removeAttribute('data-modal-overlay-layer')
  })
  expect(result.current.layerStyle).toBeUndefined()
})
