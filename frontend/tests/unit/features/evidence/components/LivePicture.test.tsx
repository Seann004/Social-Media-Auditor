import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LivePictureView from '../../../../../src/features/evidence/components/LivePicture'

/** A page 1 200 px wide, shown 300 px wide: every point is multiplied by 4. */
const PICTURE = { url: 'blob:picture', width: 1200, height: 600 }

function shown(): { img: HTMLElement; onClick: ReturnType<typeof vi.fn<(x: number, y: number) => Promise<void>>> } {
  const onClick = vi.fn<(x: number, y: number) => Promise<void>>(async () => undefined)
  render(<LivePictureView picture={PICTURE} interactive onClick={onClick} onDrag={async () => undefined} onKeys={async () => undefined} />)
  return { img: screen.getByRole('img', { name: 'Live view of the app page' }), onClick }
}

describe('the live picture', () => {
  it('takes a press where it was made, although a browser scrolls what gets the focus into view', () => {
    const { img, onClick } = shown()
    let top = 0
    img.getBoundingClientRect = () => ({ left: 0, top, width: 300, height: 150, right: 300, bottom: top + 150, x: 0, y: top, toJSON: () => ({}) })
    vi.spyOn(img, 'focus').mockImplementation((options) => {
      if (options?.preventScroll !== true) top = -100
    })
    fireEvent.pointerDown(img, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(img, { clientX: 30, clientY: 15, pointerId: 1 })
    expect(img.focus).toHaveBeenCalledTimes(1)
    expect(onClick.mock.calls).toEqual([[120, 60]])
  })

  it('has its full height from the start, so that nothing below it jumps once it is drawn', () => {
    const { img } = shown()
    expect(img).toHaveAttribute('width', '1200')
    expect(img).toHaveAttribute('height', '600')
  })
})
