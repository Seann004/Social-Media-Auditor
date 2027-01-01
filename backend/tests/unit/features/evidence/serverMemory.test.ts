import { afterEach, describe, expect, it, vi } from 'vitest'
import { logServerMemory, readServerMemory } from '../../../../src/features/evidence/serverMemory.js'

const MB = 1024 * 1024
const files = (current: string, max: string, stat = `anon 5\ninactive_file ${100 * MB}\n`) => async (path: string): Promise<string> =>
  path.endsWith('memory.current') ? current : path.endsWith('memory.max') ? max : stat

afterEach(() => void vi.restoreAllMocks())

describe('the memory of the server', () => {
  it('is what the container uses, without the files it only keeps in spare memory', async () => {
    expect(await readServerMemory(files(`${900 * MB}\n`, `${1024 * MB}\n`))).toEqual({ usedMb: 800, limitMb: 1024 })
  })

  it('is unknown without a limit, or without a container', async () => {
    expect(await readServerMemory(files(`${900 * MB}`, 'max\n'))).toBeNull()
    expect(await readServerMemory(async () => Promise.reject(new Error('ENOENT')))).toBeNull()
  })

  it('is written in the log with the moment and the run, and nothing is written when it is unknown', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    await logServerMemory('r1', 'after an item', files(`${900 * MB}`, 'max'))
    expect(info).not.toHaveBeenCalled()
    await logServerMemory('r1', 'after an item', files(`${900 * MB}`, `${1024 * MB}`))
    expect(info).toHaveBeenCalledWith('[evidence] memory after an item: 800 of 1024 MB (run r1)')
  })
})
