import {
  configureElectronNetworkCompatibility,
  disableUnsupportedChromiumFeatures,
  enableMainProcessGpuFeatures,
  optOutOfHiddenPageWakeUpThrottling
} from '../configure-process'
import { configureLinuxDevShmUsage } from '../linux-runtime/linux-dev-shm-policy'
import { maybeApplyGpuFallbackForThisLaunch } from '../gpu-recovery/gpu-lifecycle'
import { mainProcessState } from '../main-process-state'

export function configureDesktopChromiumProcess(): void {
  disableUnsupportedChromiumFeatures()
  optOutOfHiddenPageWakeUpThrottling()
  configureElectronNetworkCompatibility()
  configureLinuxDevShmUsage()
  maybeApplyGpuFallbackForThisLaunch()
  if (!mainProcessState.gpuFallbackActiveThisLaunch) {
    enableMainProcessGpuFeatures()
  }
}
