import { createContext, useContext, useEffect } from 'react'

/** Told whether the running check waits for a person, so that the button outside the drawer can say so. */
export const LiveWaitingContext = createContext<(isWaiting: boolean) => void>(() => {})

/** The live view already asks for it every 2 seconds; this passes the answer on. */
export function useReportWaiting(isWaiting: boolean): void {
  const report = useContext(LiveWaitingContext)
  useEffect(() => {
    report(isWaiting)
    return () => report(false)
  }, [isWaiting, report])
}
