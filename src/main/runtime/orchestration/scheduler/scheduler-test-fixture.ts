import type { Pool, ScheduleTask } from '../../../../shared/orchestration/scheduler'
export const pool: Pool = {
  id: 'pool',
  host: 'local',
  capacity: 8,
  memoryMiB: 8192,
  scratchMiB: 1024,
  accountCap: 6,
  revision: 0
}
export function task(key: string, after: string[] = []): ScheduleTask {
  return {
    key,
    after,
    priority: 50,
    queuedAt: 0,
    estimateMs: 1000,
    status: 'queued',
    checkpointable: true,
    touches: []
  }
}
