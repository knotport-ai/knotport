import { join } from 'node:path'
import { hashKnotportdLauncher } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-build-identity'
import { KNOTPORTD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'

export function computeLocalKnotportdBuildHash(localKnotportdDir: string): string {
  return hashKnotportdLauncher(join(localKnotportdDir, KNOTPORTD_LAUNCHER_FILENAME))
}
