/**
 * A person's input from a live picture, replayed on the page it shows: a run's page while the run waits at a bot check, or a
 * sign-in window's. The routes check every value with the schemas here first (inside the page, capped sizes). Typed text is
 * never logged.
 */
import type { Page } from 'playwright'
import { z } from 'zod'
import { LIVE_DRAG_MAX_MS, LIVE_DRAG_MAX_POINTS, LIVE_TEXT_MAX } from './config.js'

export type LiveKey = 'Enter' | 'Backspace' | 'Tab' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'
export const LIVE_KEYS: readonly LiveKey[] = ['Enter', 'Backspace', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

export interface DragPoint {
  x: number
  y: number
  /** Milliseconds after the press. */
  t: number
}

export type LiveInput = { kind: 'click'; x: number; y: number } | { kind: 'keys'; text?: string; key?: LiveKey } | { kind: 'drag'; path: DragPoint[] }

const finite = z.number().finite().min(0)
export const liveClickBody = z.object({ x: finite, y: finite }).strict()
export const liveKeysBody = z
  .object({ text: z.string().min(1).max(LIVE_TEXT_MAX).optional(), key: z.enum(LIVE_KEYS as [LiveKey, ...LiveKey[]]).optional() })
  .strict()
  .refine((b) => (b.text === undefined) !== (b.key === undefined))
export const liveDragBody = z
  .object({ path: z.array(z.object({ x: finite, y: finite, t: finite.max(LIVE_DRAG_MAX_MS) }).strict()).min(2).max(LIVE_DRAG_MAX_POINTS) })
  .strict()
  .refine((b) => b.path.every((p, i) => i === 0 || p.t >= b.path[i - 1].t))

/** Every point of the input lies on the page as the live picture shows it. */
export function insidePage(input: LiveInput, size: { width: number; height: number }): boolean {
  const points = input.kind === 'click' ? [input] : input.kind === 'drag' ? input.path : []
  return points.every((p) => p.x <= size.width && p.y <= size.height)
}

export async function replayLiveInput(page: Page, input: LiveInput): Promise<void> {
  if (input.kind === 'click') await liveClick(page, input.x, input.y)
  else if (input.kind === 'drag') await liveDrag(page, input.path)
  else await liveKeys(page, { text: input.text, key: input.key })
}

export async function liveClick(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.click(x, y)
}

export async function liveKeys(page: Page, input: { text?: string; key?: LiveKey }): Promise<void> {
  if (input.text !== undefined) await page.keyboard.type(input.text)
  if (input.key !== undefined) await page.keyboard.press(input.key)
}

/** Presses at the first point, moves through the others at their recorded times, and lets go at the last. */
export async function liveDrag(page: Page, path: readonly DragPoint[]): Promise<void> {
  const [first, ...rest] = path
  if (first === undefined) return
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  const pressedAt = Date.now()
  try {
    for (const point of rest) {
      const due = pressedAt + point.t - Date.now()
      if (due > 0) await new Promise((resolve) => setTimeout(resolve, due))
      await page.mouse.move(point.x, point.y)
    }
  } finally {
    await page.mouse.up()
  }
}
