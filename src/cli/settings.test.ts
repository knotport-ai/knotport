import { expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, validateCommandAndFlags } from './arguments/args'
import { dispatch } from './dispatch/dispatch'
import { RuntimeClient } from './runtime/client'
import { COMMAND_SPECS } from './specs/index'
import { printResult } from './output/command-result-output'

vi.mock('./output/command-result-output', () => ({ printResult: vi.fn() }))

it('limits settings set to the holiday key and returns only that value', async () => {
  const client = new RuntimeClient('/test')
  const call = vi.spyOn(client, 'call').mockResolvedValue({
    id: 'settings',
    _meta: { runtimeId: 'test' },
    ok: true,
    result: { settings: { holidayDecorations: 'off', machineName: 'desktop' } }
  })
  const set = async (key: string, value: string) => {
    const parsed = normalizeCommandPositionals(COMMAND_SPECS, {
      commandPath: ['settings', 'set', key, value],
      flags: new Map()
    })
    validateCommandAndFlags(COMMAND_SPECS, parsed)
    await dispatch(parsed.commandPath, { flags: parsed.flags, client, cwd: '/', json: true })
  }
  const key = 'appearance.holidayDecorations'
  await set(key, 'off')
  expect(call).toHaveBeenCalledWith('settings.update', { holidayDecorations: 'off' })
  expect(vi.mocked(printResult).mock.calls[0][0].result).toEqual({ key, value: 'off' })
  await expect(set('machineName', 'on')).rejects.toThrow()
  await expect(set(key, 'sometimes')).rejects.toThrow()
  expect(call).toHaveBeenCalledTimes(1)
})
