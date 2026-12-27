/** One request holds at most this many changes or questions: more, and the answer would be cut short. */
export const CHANGES_PER_PART = 120
export const QUESTIONS_PER_PART = 25
export const PARTS_AT_ONCE = 3
export const JUDGE_EFFORT = 'medium' as const
export const JUDGE_MAX_TOKENS = 64_000
export const JUDGE_TIMEOUT_MS = 15 * 60_000
/** A running update says so this often. One that was silent for longer than SILENT_MS lost its server. */
export const BEAT_MS = 15_000
export const SILENT_MS = 2 * 60_000
