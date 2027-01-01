/** The server's own sentence when it refused a request for a reason the person can act on; otherwise the fallback. */
export function reasonOr(err: unknown, fallback: string): string {
  const { status, message } = (err ?? {}) as { status?: number; message?: string }
  return (status === 403 || status === 409) && message ? message : fallback
}
