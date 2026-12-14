import { useEffect, useRef } from 'react'

/** Whether the component is still on the page. For slow work that must not take the user away from where they went since. */
export function useIsOpen(): () => boolean {
  const isOpen = useRef(false)
  useEffect(() => {
    isOpen.current = true
    return () => { isOpen.current = false }
  }, [])
  return () => isOpen.current
}
