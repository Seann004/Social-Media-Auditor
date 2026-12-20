/** A request that cannot be carried out. The message is written for the person, the status for the HTTP answer. */
export class TrackingError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 422 | 503,
    message: string,
  ) {
    super(message)
    this.name = 'TrackingError'
  }
}
