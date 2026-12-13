/**
 * A person's input from the live view, replayed on the run's page while the run waits at a bot check. The routes
 * check every value first (inside the page, capped sizes); this file only replays it. Typed text is never logged.
 */
import type { Page } from 'playwright'

export type LiveKey = 'Enter' | 'Backspace' | 'Tab' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'
export const LIVE_KEYS: readonly LiveKey[] = ['Enter', 'Backspace', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

export interface DragPoint {
  x: number
  y: number
  /** Milliseconds after the press. */
  t: number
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
