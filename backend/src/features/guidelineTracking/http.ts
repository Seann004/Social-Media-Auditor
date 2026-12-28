import type { Request, RequestHandler, Response } from 'express'
import type { z } from 'zod'
import { MAX_DOCUMENT_BYTES } from './config.js'
import { WebsiteError } from './download.js'
import type { GuidelineVersion } from './repository.js'
import { TrackingTablesMissingError } from './supabaseRepository.js'
import { TrackingError, UnlikeUploadError } from './trackingError.js'

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (!result.success) throw new TrackingError(400, result.error.issues[0]?.message ?? 'The request is not complete.')
  return result.data
}

/** A version as the website sees it: where the file is stored stays on the server. */
export function shownVersion({ storagePath: _path, textHash: _hash, followedUpAt: _told, ...version }: GuidelineVersion) {
  return version
}

export function answerError(err: unknown, res: Response): void {
  if (err instanceof UnlikeUploadError) res.status(err.status).json({ error: err.message, share: err.share, needsAnyway: true })
  else if (err instanceof TrackingError) res.status(err.status).json({ error: err.message })
  else if (err instanceof WebsiteError) res.status(422).json({ error: err.message, problem: err.problem })
  else if (err instanceof TrackingTablesMissingError) res.status(503).json({ error: err.message })
  else if ((err as { type?: string } | null)?.type === 'entity.too.large') {
    res.status(413).json({ error: `The document is larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.` })
  } else {
    console.error('[guideline-tracking] A request failed:', err)
    res.status(500).json({ error: 'Something went wrong with guideline tracking. Please try again.' })
  }
}

/** Runs a handler and turns anything it throws into an answer. */
export const handle = (work: (req: Request, res: Response) => Promise<void>): RequestHandler => (req, res) => {
  work(req, res).catch((err: unknown) => answerError(err, res))
}
