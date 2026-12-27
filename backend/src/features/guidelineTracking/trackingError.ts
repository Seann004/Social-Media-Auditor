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

/** An uploaded PDF that does not look like the guideline. An admin can upload it anyway. */
export class UnlikeUploadError extends TrackingError {
  constructor(message: string, readonly share: number) {
    super(409, message)
    this.name = 'UnlikeUploadError'
  }
}
