/** Loaded into the server by load.ts with --import. Reports event loop delay, memory and CPU when asked. */
import { monitorEventLoopDelay } from 'node:perf_hooks';

/** How often the delay is sampled. A healthy process shows about this much even when idle. */
const RESOLUTION_MS = 10;
const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
delay.enable();
let cpu = process.cpuUsage();
let since = performance.now();

export interface ProbeReport {
  p50: number;
  p99: number;
  max: number;
  rssMb: number;
  heapMb: number;
  /** Share of one core. */
  cpuPercent: number;
}

const toMs = (nanoseconds: number): number => nanoseconds / 1e6;

// Never outlive an interrupted test.
process.on('disconnect', () => process.exit(0));
process.on('message', (request) => {
  const memory = process.memoryUsage();
  const used = process.cpuUsage(cpu);
  const report: ProbeReport = {
    p50: toMs(delay.percentile(50)),
    p99: toMs(delay.percentile(99)),
    max: toMs(delay.max),
    rssMb: memory.rss / 2 ** 20,
    heapMb: memory.heapUsed / 2 ** 20,
    cpuPercent: (used.user + used.system) / 10 / (performance.now() - since),
  };
  if (request === 'reset') {
    delay.reset();
    cpu = process.cpuUsage();
    since = performance.now();
  }
  process.send?.(report);
});
