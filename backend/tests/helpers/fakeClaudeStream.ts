import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A fake Claude Messages endpoint on this machine that answers streamed requests as Server-Sent Events,
 * or with an error status. It records every request body. Nothing leaves the machine.
 */
export interface StreamReply {
  kind: 'stream'
  text: string
  stopReason?: string
  /** The model the reply says answered; the request's model when left out (a fallback answers as another). */
  model?: string
  inputTokens?: number
  outputTokens?: number
  /** Wait this long before answering, to make replies overlap or arrive out of order. */
  delayMs?: number
}

export interface ErrorReply {
  kind: 'error'
  status: number
  type: string
  message: string
}

export type FakeAnswer = StreamReply | ErrorReply

export interface FakeClaude {
  baseURL: string
  bodies: Record<string, unknown>[]
  answer: (next: FakeAnswer) => void
  /** Answers for the next requests, in order; after them every request gets the `answer` default. */
  queue: (...answers: FakeAnswer[]) => void
  /** Chooses an answer from the request body; tried before the queue. Returning undefined falls through. */
  respond: (choose: (body: Record<string, unknown>) => FakeAnswer | undefined) => void
  /** The most requests that were being answered at the same time. */
  maxInFlight: () => number
  close: () => Promise<void>
}

export function streamReply(text: string, extra: Omit<StreamReply, 'kind' | 'text'> = {}): StreamReply {
  return { kind: 'stream', text, ...extra }
}

export function errorReply(status: number, type: string, message: string): ErrorReply {
  return { kind: 'error', status, type, message }
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

function writeStream(res: ServerResponse, reply: StreamReply, model: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  res.write(
    sse('message_start', {
      type: 'message_start',
      message: {
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: reply.model ?? model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: reply.inputTokens ?? 100, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }),
  )
  res.write(sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }))
  res.write(sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: reply.text } }))
  res.write(sse('content_block_stop', { type: 'content_block_stop', index: 0 }))
  res.write(
    sse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: reply.stopReason ?? 'end_turn', stop_sequence: null },
      usage: { output_tokens: reply.outputTokens ?? 20 },
    }),
  )
  res.write(sse('message_stop', { type: 'message_stop' }))
  res.end()
}

export async function startFakeClaude(): Promise<FakeClaude> {
  const bodies: Record<string, unknown>[] = []
  let next: FakeAnswer = streamReply('{"items":[]}')
  const queued: FakeAnswer[] = []
  let chooser: ((body: Record<string, unknown>) => FakeAnswer | undefined) | undefined
  let inFlight = 0
  let peak = 0
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>
      bodies.push(body)
      const reply = chooser?.(body) ?? queued.shift() ?? next
      if (reply.kind === 'error') {
        res.writeHead(reply.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ type: 'error', error: { type: reply.type, message: reply.message } }))
        return
      }
      inFlight += 1
      peak = Math.max(peak, inFlight)
      setTimeout(() => {
        writeStream(res, reply, String(body.model ?? 'claude-sonnet-5-5'))
        inFlight -= 1
      }, reply.delayMs ?? 0)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    bodies,
    answer: (a) => {
      next = a
    },
    queue: (...answers) => {
      queued.push(...answers)
    },
    respond: (choose) => {
      chooser = choose
    },
    maxInFlight: () => peak,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
