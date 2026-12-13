/** Standalone compiled `knotportd` executable names used by zero-Node distribution slots. */
export const KNOTPORTD_STANDALONE_POSIX_EXECUTABLE = 'knotportd'
export const KNOTPORTD_STANDALONE_WINDOWS_EXECUTABLE = 'knotportd.exe'

export function knotportdStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? KNOTPORTD_STANDALONE_WINDOWS_EXECUTABLE
    : KNOTPORTD_STANDALONE_POSIX_EXECUTABLE
}
