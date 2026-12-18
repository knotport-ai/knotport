import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const EMULATOR_HANDLER_GROUP: HandlerGroup = {
  name: 'emulator',
  keys: [
    'emulator list',
    'emulator devices',
    'emulator attach',
    'emulator tap',
    'emulator type',
    'emulator gesture',
    'emulator button',
    'emulator rotate',
    'emulator exec',
    'emulator kill',
    'emulator shutdown',
    'emulator install',
    'emulator launch',
    'emulator permissions',
    'emulator ax',
    'emulator logcat'
  ],
  load: async () => (await import('./emulator.js')).EMULATOR_HANDLERS
}
