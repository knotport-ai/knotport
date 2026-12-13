import { expect, it } from 'vitest'
import { hostsRuntimeChildren } from './wsl-knotportd-runtime-children'

it('knows a WSL-deployed knotportd by its launch marker and the distro, never one alone', () => {
  const wsl = { KNOTPORT_WSL_KNOTPORTD_HOST: '1', WSL_DISTRO_NAME: 'Ubuntu' }
  expect(hostsRuntimeChildren(wsl, 'linux')).toBe(true)
  expect(
    hostsRuntimeChildren({ KNOTPORT_WSL_KNOTPORTD_HOST: '1', WSL_INTEROP: '/run/x' }, 'linux')
  ).toBe(true)
  expect(hostsRuntimeChildren({ KNOTPORT_WSL_KNOTPORTD_HOST: '1' }, 'linux')).toBe(false)
  expect(hostsRuntimeChildren({ WSL_DISTRO_NAME: 'Ubuntu' }, 'linux')).toBe(false)
  expect(hostsRuntimeChildren(wsl, 'darwin')).toBe(false)
})
