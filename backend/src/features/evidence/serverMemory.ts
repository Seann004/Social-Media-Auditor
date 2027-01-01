/**
 * How much memory this server uses, all its processes together (the browser's too), from the container it runs in. A server that
 * goes over its limit is stopped with no word in the log, so a run writes down how close it came.
 */
import { readFile } from 'node:fs/promises'

const FOLDER = '/sys/fs/cgroup'
const MB = 1024 * 1024

export interface ServerMemory {
  usedMb: number
  limitMb: number
}

/** Null where there is no container, or no limit: on a person's own computer. */
export async function readServerMemory(read: (path: string) => Promise<string> = (path) => readFile(path, 'utf8')): Promise<ServerMemory | null> {
  try {
    const [current, max, stat] = await Promise.all(['memory.current', 'memory.max', 'memory.stat'].map((name) => read(`${FOLDER}/${name}`)))
    // Files kept in spare memory are given back when it is needed, so they don't count.
    const spare = Number(/^inactive_file (\d+)$/m.exec(stat)?.[1] ?? 0)
    const [used, limit] = [Number(current.trim()) - spare, Number(max.trim())]
    return Number.isFinite(used) && Number.isFinite(limit) ? { usedMb: Math.round(used / MB), limitMb: Math.round(limit / MB) } : null
  } catch {
    // Not in a container: there is nothing to say.
    return null
  }
}

/** One line in the log: where the run is, and how much memory is used. */
export async function logServerMemory(runId: string, when: string, read?: (path: string) => Promise<string>): Promise<void> {
  const memory = await readServerMemory(read)
  if (memory !== null) console.info(`[evidence] memory ${when}: ${memory.usedMb} of ${memory.limitMb} MB (run ${runId})`)
}
