import { useRef } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useStore } from '../store/useStore'

export default function ProtectedRoute() {
  const isAuthenticated = useStore((s) => s.isAuthenticated)
  const sessionEnded = useStore((s) => s.sessionEnded)
  const { pathname, search } = useLocation()
  // Someone who signs out leaves no page behind for the next person. A link opened while signed out is
  // remembered, also when the session only turns out to have ended once the page asks for its data.
  const wasSignedIn = useRef(isAuthenticated)
  if (isAuthenticated) {
    wasSignedIn.current = true
    return <Outlet />
  }
  return <Navigate to="/" replace state={wasSignedIn.current && !sessionEnded ? null : { from: pathname + search }} />
}
