// A startKnotportd test that fails partway must not leave latches closed: later tests in the worker would wait 10 s.
import { afterEach } from 'vitest'
import { _resetKnotportdFeatureReadinessForTests } from '../../../../src/main/runtime/rpc/startup/knotportd-readiness'

afterEach(() => {
  _resetKnotportdFeatureReadinessForTests()
})
