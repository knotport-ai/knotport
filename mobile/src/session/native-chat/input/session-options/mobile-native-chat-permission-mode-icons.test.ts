import { FilePenLine, KeyRound, Lock, LockOpen } from 'lucide-react-native'
import { expect, it } from 'vitest'
import { permissionModeIcon } from './mobile-native-chat-permission-mode-icons'

it('resolves the shared lock and key names to their icons', () => {
  expect(permissionModeIcon('ask')).toBe(Lock)
  expect(permissionModeIcon('accept-edits')).toBe(FilePenLine)
  expect(permissionModeIcon('auto')).toBe(KeyRound)
  expect(permissionModeIcon('full-access')).toBe(LockOpen)
  expect(permissionModeIcon('own')).toBeUndefined()
})
