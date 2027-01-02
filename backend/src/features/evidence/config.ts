/** Every limit for the evidence feature lives here. */

export const PROMPT_VERSION = 'evidence-v1'
export const USER_AGENT = 'SafetyAuditEvidenceBot/1.0'

// Capture
export const MAX_PAGES_PER_RUN = 30
export const LINK_DEPTH = 1
export const PAGE_TIMEOUT_MS = 30_000
/**
 * Waits before the 2nd and 3rd try at robots.txt after a network failure. Spaced out so a short network blip
 * is over by the next try: tries back to back fail together, and the run then reads no help pages at all.
 */
export const ROBOTS_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000]
export const RUN_TIMEOUT_MS = 900_000
export const MAX_START_URLS = 10
export const MAX_CONCURRENT_RUNS = 1
export const DEFAULT_MAX_RUNS_PER_PROJECT_PER_DAY = 10
/** The most EVIDENCE_MAX_RUNS_PER_DAY may be set to, so a typo cannot remove the cost protection. */
export const MAX_RUNS_PER_PROJECT_PER_DAY_CEILING = 100
/** The built-in limit. The running limit comes from maxRunsPerProjectPerDay. */
export const MAX_RUNS_PER_PROJECT_PER_DAY = DEFAULT_MAX_RUNS_PER_PROJECT_PER_DAY

/**
 * How many evidence runs one project may start in 24 hours. Set EVIDENCE_MAX_RUNS_PER_DAY to a
 * whole number from 1 up to the ceiling; anything else (unset, 0, negative, text) keeps the default.
 */
export function maxRunsPerProjectPerDay(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.EVIDENCE_MAX_RUNS_PER_DAY ?? '').trim()
  if (!/^\d+$/.test(raw)) return DEFAULT_MAX_RUNS_PER_PROJECT_PER_DAY
  const value = Number(raw)
  if (value < 1) return DEFAULT_MAX_RUNS_PER_PROJECT_PER_DAY
  return Math.min(value, MAX_RUNS_PER_PROJECT_PER_DAY_CEILING)
}
export const MAX_REDIRECT_HOPS = 5
export const NETWORK_IDLE_WAIT_MS = 5_000
export const MAX_RESPONSE_BYTES = 25 * 1024 * 1024
export const BROWSER_CLOSE_TIMEOUT_MS = 5_000
/** A visit may take this many page timeouts: check, navigate, screenshot and read. */
export const VISIT_DEADLINE_PAGE_TIMEOUTS = 4

// AI budget
export const MAX_INPUT_TOKENS_PER_CALL = 5_000
export const MAX_OUTPUT_TOKENS_PER_CALL = 1_500
export const MAX_TOKENS_PER_RUN = 80_000
export const MAX_ITEMS_PER_CALL = 10
/**
 * How many categories of one pages run are assessed at the same time. Kept at 1: with more, each extra call in flight
 * can overshoot MAX_TOKENS_PER_RUN by one call's tokens, and a daily-limit stop leaves a different set unassessed.
 * Raise it only together with a budget that reserves tokens before a call.
 */
export const ASSESS_CONCURRENCY = 1
export const GROQ_MAX_WAIT_MS = 60_000
export const AI_TEMPERATURE = 0.1
/** Waits before each extra try at a Groq call that failed on the network (no HTTP status at all). */
export const GROQ_NETWORK_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000]

// Passages and highlights
export const MAX_WORDS_PER_PASSAGE = 250
/** About 1 000 tokens, so that any one passage fits the input budget of a call. */
export const MAX_CHARS_PER_PASSAGE = 4_000
export const MAX_PASSAGES_PER_ITEM = 5
export const MAX_HIGHLIGHTS_PER_SUGGESTION = 2
export const JPEG_QUALITY = 70
/** The tallest picture of a page, in pixels. One of all of a long policy page (34,000) took about 480 MB for a moment, one this tall about 90 MB. */
export const MAX_SCREENSHOT_HEIGHT = 10_000
/** And the widest. */
export const MAX_SCREENSHOT_WIDTH = 2_560
/** How many public pages are opened again at the end of an app check to photograph quoted words; each takes one or two page loads. */
export const MAX_PICTURED_PAGES_PER_RUN = 15
/** Of the server's memory: with more in use, no page is opened for a picture. A page takes up to a quarter of a small server. */
export const PICTURE_MEMORY_SHARE = 0.7
/** Context kept around a highlighted quote in its close-up, in CSS pixels. */
export const HIGHLIGHT_PADDING_PX = 80
/** How many places a quote is tried at before it is left out, when its words occur more than once. */
export const HIGHLIGHT_MAX_OCCURRENCES = 5
/** Extra tries at a picture when the page moved while it was being taken. */
export const HIGHLIGHT_SHOT_RETRIES = 1

// Links and sessions (seconds unless named otherwise)
export const VIEWING_LINK_SECONDS = 300
export const ACCEPTED_EVIDENCE_LINK_SECONDS = 31_536_000
export const SESSION_HOURS = 12

// Reading from Supabase
/** Rows asked for at a time by reads with no natural limit. Below PostgREST's default cap of 1 000, so a short page always means the end. */
export const SUPABASE_READ_PAGE_SIZE = 500
/** How many rows one read may ask for by id: the ids go into its address, and a database refuses an address that is too long. */
export const SUPABASE_IDS_PER_READ = 50
/** Waits before each extra try at a Supabase call that failed on the network. Errors Postgres returned are never retried. */
export const SUPABASE_NETWORK_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000]

// Keeping a run's status true: waits between tries at an update that failed (about a minute in all)
export const RUN_UPDATE_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 20_000, 25_000]

// Decisions
export const MAX_OVERRIDE_REASON_CHARS = 2_000
/** Text the auditor typed that travels with a decision. The older save routes have no cap, so these are generous. */
export const MAX_DECISION_FINDINGS_CHARS = 50_000
export const MAX_DECISION_NOTES_CHARS = 10_000
/** Submission statuses in which the audit's answers can no longer change. */
export const LOCKED_SUBMISSION_STATUSES: readonly string[] = ['pending_review', 'approved']

// Starting runs
/** Extra time past the whole-run timeout before a capturing or assessing run is taken to be lost. */
export const STALE_RUN_MARGIN_MS = 300_000
/** The queue runs one job at a time, so a queued run can wait a long time. Past this it is taken to be lost. */
export const STALE_QUEUED_RUN_MS = 6 * 60 * 60 * 1000
export const RUNS_WINDOW_MS = 24 * 60 * 60 * 1000

// Runs that outlast a restart
/** How often a server shows that the runs in its hands are alive. */
export const BEAT_MS = 30_000
/** How often a server looks for runs of its own that nobody works on any more. */
export const KEEPER_LOOK_MS = 60_000
/** A server's own run counts as silent after this long: four signs of life were missed. */
export const SILENT_MS = 120_000
/** Another server's run is taken to be lost after this long, so that a restart or a slow deploy doesn't end it. */
export const OTHER_SERVER_SILENT_MS = 600_000
/** How many lost runs one sweep fails before it gives up. */
export const MAX_STALE_SWEEP = 10

// API
/** Per signed-in user. The page polls every 3 seconds and several tabs may be open. */
export const API_REQUESTS_PER_MINUTE = 300
export const API_RATE_WINDOW_MS = 60_000
export const MAX_BODY_SIZE = '64kb'
export const MAX_ROUTE_PARAM_LENGTH = 64
/** An id in a route: letters, digits and dashes. */
export const ROUTE_ID_PATTERN = /^[A-Za-z0-9-]+$/
export const MAX_URL_LENGTH = 2_048
export const MAX_PERMISSION_NOTE_CHARS = 500

// App evidence: the AI checks items by using the platform's web app
export const APP_PROMPT_VERSION = 'app-evidence-v21'
/** Steps of looking around that one check may take. Steps that sign an account in are not counted: see APP_MAX_SIGN_IN_STEPS. */
export const APP_MAX_STEPS_PER_CHECK = 15
/** Steps for an item whose answer is spread over several places: an action on a post, comment or account, or one between two people. */
export const APP_MAX_STEPS_WIDE_CHECK = 25
/** Sign-in steps (switching account, filling a credential, clicking Sign in) that do not count against the step limit, so that logging in does not use up the check. */
export const APP_MAX_SIGN_IN_STEPS = 12
/**
 * Settings pages the system opens by itself, when the AI is about to finish or has run out of steps and has seen links to
 * pages it never opened.
 * They use no AI tokens and are not counted against APP_MAX_STEPS_PER_CHECK.
 */
export const APP_MAX_AUTO_OPEN_STEPS = 15
/** Help-centre searches (the search_help action) allowed in one check, and the most characters searched for. */
export const APP_MAX_HELP_SEARCHES = 3
export const APP_MAX_HELP_SEARCH_CHARS = 100
/** The settings tour at the start of a run (see `CheckInput.tour`): at most this many sections are opened per test account. */
export const APP_TOUR_MAX_SECTIONS = 40
/** How many passages of the project's help pages (its latest finished pages run) go to the judge with each item's steps. */
export const APP_HELP_PASSAGES = 10
/** How many help links (Help Center, Safety Center, …) an app run keeps from the pages it sees, to read after its checks. */
export const APP_MAX_HELP_LINKS = 5
/** How many help pages an app run reads in all, from the help links its checks found (no AI). */
export const APP_MAX_HELP_PAGES = 30
/** What one visit to the app for an item may use, its steps and its judge together, counted at their price (see OUTPUT_RATE). */
export const APP_TOKENS_PER_ITEM = 90_000

/**
 * Kept back in an app run's budget for each item's judge (the judge call and its second check): a real run's judge calls read
 * 11 000 to 13 000 (2026-12-21) and write about 500, which count five times. Without it, earlier judges used up the last item's
 * share and its check was never judged.
 */
export const APP_JUDGE_TOKENS = 25_000

// Answering an item from every saved page of the app at once
/** How much page text one question may hold. Every item of a run sends the same text, so it is paid in full only once. */
export const MAP_MAX_INPUT_TOKENS = 150_000
/** How much text of pages seen after the run began one question may hold beside that. */
export const MAP_MAX_LATER_TOKENS = 40_000
/** How many pages' pictures the AI may ask for, for one item. */
export const MAP_MAX_PICTURES = 4
/**
 * What a run of picked items may cost, in US dollars: this for reading the saved pages the first time, which costs the same for
 * one item as for five, this per item, and this in all.
 */
export const APP_RUN_READ_USD = 0.7
export const APP_RUN_ITEM_USD = 0.26
export const APP_RUN_MAX_USD = 2
/** What 1,000 tokens that the AI reads cost (Claude Sonnet 5.5, January 2027). A run's meter counts every other token at its price against these. */
export const USD_PER_1000_TOKENS = 0.002
/** What a token that the AI writes costs, against one it reads. */
export const OUTPUT_RATE = 5
/** What text the AI kept from an earlier call costs, against new text, and what keeping it for five minutes or an hour does. */
export const CACHE_READ_RATE = 0.05
export const CACHE_WRITE_RATE = 1.25
export const CACHE_HOUR_WRITE_RATE = 2
/** The most any one app run may use, however many items it checks. */
export const APP_MAX_TOKENS_PER_RUN = Math.floor((APP_RUN_MAX_USD * 1_000) / USD_PER_1000_TOKENS)
export const APP_MAX_ITEMS_PER_RUN = 5

// Step prompt budget
export const APP_STEP_INPUT_TOKENS = 3_000
export const APP_STEP_OUTPUT_TOKENS = 800
/** What the AI writes for one step with its thinking, which its reply limit leaves room for: 1 500 to 1 900 on a real app (2 January 2027). */
export const APP_STEP_WRITTEN_TOKENS = 2_000
export const APP_PAGE_TEXT_CHARS = 4_800
export const APP_MAX_ELEMENTS = 120
export const APP_ELEMENT_LINE_CHARS = 160
export const APP_HISTORY_LINES = 12
/** The run memory in the step prompt: at most this many seen screens (the newest), each cut to this many characters. */
export const APP_SEEN_SCREENS_LINES = 30
/** The run memory the judge reads: the newest this many pages earlier items saved (a cap on one database read and on ranking work). */
export const APP_RUN_MEMORY_PAGES = 60
export const APP_SEEN_SCREEN_CHARS = 140
export const APP_HISTORY_LINE_CHARS = 300
// Fixed caps on the other step-prompt fields, so the whole prompt stays within APP_STEP_INPUT_TOKENS
export const APP_PROMPT_ITEM_TEXT_CHARS = 500
export const APP_PROMPT_NAME_CHARS = 100
export const APP_PROMPT_ACCOUNT_CHARS = 30
export const APP_PROMPT_SESSION_CHARS = 100
export const APP_PROMPT_URL_CHARS = 200
/** The search plan's places to look first, as the step prompt shows them. */
export const APP_PROMPT_LOOK_FIRST_CHARS = 400
export const APP_PROMPT_LEFT_CHANGED_LINES = 5
export const APP_PROMPT_LEFT_CHANGED_CHARS = 100

// Reading and typing
export const APP_CONTEXT_TEXT_CHARS = 400
export const APP_MAX_TYPE_CHARS = 500
/** Shorter secrets are not looked for in the view or the page text: they would match everywhere. */
export const APP_MIN_SECRET_CHARS = 4

// Timing
export const APP_ACTION_TIMEOUT_MS = 30_000
/** How long the browser's own error page may take to come after an address that failed to load. */
export const APP_ERROR_PAGE_MS = 1_000
/** How long the browser may take to give back memory after an action: the check goes on without it. */
export const APP_EASE_MEMORY_MS = 5_000
export const APP_SETTLE_MS = 500
export const APP_NETWORK_IDLE_WAIT_MS = 2_000
/** A page is steady once it shows something and has not changed, with no request in flight, for this long. */
export const APP_STEADY_QUIET_MS = 500
/** The longest wait for a page drawn by script to become steady; after it, the page is read as it is. */
export const APP_STEADY_MAX_MS = 6_000
/** How often the page is looked at while waiting for it to be steady. */
export const APP_STEADY_POLL_MS = 100
export const APP_RUN_TIMEOUT_MS = 1_800_000
/** After the run timeout, how long putting back one check's changes may still take (ruling A22). */
export const APP_RESTORE_GRACE_MS = 60_000
/** How long the response a followed redirect ended on waits for the browser's navigation to it. */
export const APP_REDIRECT_ARRIVAL_MS = 10_000

// Project limits
export const APP_MAX_TEST_ACCOUNTS = 6
export const APP_MAX_LOGIN_DOMAINS = 5
export const APP_MAX_HANDLES = 5

// Giving up
export const APP_LOGIN_FAILURES_BEFORE_UNUSABLE = 2
/** A test account's saved sign-in, sealed. A bigger one leaves out what the app stored in the browser; its cookies always stay. */
export const SIGN_IN_MAX_BYTES = 2_000_000
/** How long reading an app's browser databases may take before a sign-in is kept without them. */
export const SIGN_IN_DATABASES_MS = 10_000
/** How long after opening them the app's pages are looked at again: some draw their log-in late, others take it away once they know the account. */
export const SECOND_LOOK_MS = 5_000
/** The longest a check of whether an account is signed in may take. */
export const CONNECTION_CHECK_TIMEOUT_MS = 90_000
/** SafetyAudit types an account's saved password at most this often: tries in a row are what gets an account locked. */
export const PASSWORD_TRY_EVERY_MS = 24 * 60 * 60 * 1000
/** After a login name and password were sent, how long the app gets to answer, and how often its page is read meanwhile. */
export const SIGN_IN_WAIT_MS = 10_000
export const SIGN_IN_POLL_MS = 1_000
export const APP_UNREADABLE_REPLIES_BEFORE_STOP = 3
/** Refused or failed steps in a row after which a check stops: the AI is stuck, and each further step costs tokens for nothing. */
export const APP_STALLED_STEPS_BEFORE_STOP = 4

// Saving an app's screens, for the audits that read them
/** How long one turn of saving an app's screens may take. */
export const COLLECT_TIMEOUT_MS = 3_600_000
/** How many settings sections are opened per test account: more than in a check, since every later audit's "no" rests on them. */
export const COLLECT_MAX_SECTIONS = 100
/** How many pages outside the settings are saved per test account: those the app's own menu leads to. */
export const COLLECT_MAX_MAIN_PAGES = 15
/** How often Continue is pressed on the way through the deletion or download screens of an account. */
export const LOOK_MAX_READ_ON = 5
/** How many help pages are read while screens are saved, for all accounts together. */
export const COLLECT_MAX_HELP_PAGES = 60
/** The browser window's height while screens are saved. A picture shows what the window shows, and settings pages are long. */
export const COLLECT_WINDOW_HEIGHT = 2_000
/** How often an account's walk is started before the account is left: one that is cut off each time would never end. */
export const COLLECT_MAX_TRIES = 2
/** While screens are saved, and on an audit's visits, nobody is waited for at a bot check, but one that clears by itself gets this long. */
export const UNWATCHED_BLOCK_WAIT_MS = 15_000

// Reading the saved screens back
/** Saved screens older than this are saved again before an audit reads them. */
export const SCREENS_FRESH_MS = 604_800_000
/** An account whose walk was cut short isn't walked again within this time: what stopped it would stop it again. */
export const SCREENS_RETRY_MS = 86_400_000
/** How many of a project's newest savings are looked through for the last complete walk of each account. */
export const COLLECT_RUNS_READ = 20
/** How many more visits of an account are looked through for other versions of its settings pages. */
export const OTHER_VISITS_READ = 10
/** How many words a page of another visit must hold that the newest doesn't: one more may be another value of the same setting. */
export const OTHER_VERSION_WORDS = 2

// Visits: what the saved screens don't show is looked for in the app, one item at a time
/** What one visit may use for its steps: as much as a checked item may (APP_TOKENS_PER_ITEM), less what is kept for its judge. */
export const AUDIT_VISIT_TOKENS = APP_TOKENS_PER_ITEM - APP_JUDGE_TOKENS
/** How long one visit may take. */
export const AUDIT_VISIT_TIMEOUT_MS = 600_000
/** An item's visit that comes to nothing is made once more, and not again. */
export const AUDIT_MAX_VISITS = 2
/** After this many visits in a row during which the server stopped, an audit opens the app no more: that may be what stops it. */
export const AUDIT_MAX_CUT_OFF = 3
/** What one audit of a whole checklist may cost, in US dollars, unless the server sets EVIDENCE_AUDIT_MAX_USD. */
export const AUDIT_MAX_USD = 15
/** What one item of an audit costs, in US dollars, when it is read from the saved screens, and what looking for one in the app adds. */
export const AUDIT_READ_USD = 0.044
export const AUDIT_VISIT_USD = 0.185
/** Of how many items one is expected to need such a visit, at most. */
export const AUDIT_ITEMS_PER_VISIT = 3
/** The longest one turn of an audit takes, whatever else happens: a turn ends by itself after SITTING_MS. */
export const AUDIT_TIMEOUT_MS = 5_400_000
/** Turns after which an audit ends with the answers it has, however little each one got done. */
export const AUDIT_MAX_SITTINGS = 50
/** How often one audit waits for an account that the app or a problem has stopped for a time. */
export const AUDIT_MAX_NEXT_DAYS = 3
/** An account that reached its app's daily time limit is used again after this long. */
export const AUDIT_DAY_MS = 86_400_000
/** An account whose pages couldn't be opened is tried again after this long. */
export const AUDIT_MOMENT_MS = 900_000
/** How long an audit waits before it looks again whether the app's screens are saved, or a person has finished signing in. */
export const WAIT_FOR_SCREENS_MS = 60_000

// Long jobs work in turns, so that other runs get theirs
/** The longest turn. The browser's memory is freed after it. */
export const SITTING_MS = 3_600_000
/** The longest turn while another run waits. */
export const SHARED_SITTING_MS = 1_200_000

// Crypto and AI
export const SECRET_KEY_BYTES = 32
export const AI_REASONING_EFFORT = 'low'

// Claude, used instead of Groq when CLAUDE_API_KEY is set
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5'
/** Claude's thinking depth: low, as Groq's reasoning effort, to keep the cost per step down. */
export const CLAUDE_EFFORT = 'low'
/** Added to each caller's reply limit: Claude's thinking counts toward it, and the answer still needs its room. */
export const CLAUDE_THINKING_ROOM_TOKENS = 4_000
/** Tries the library makes again after a rate limit or an overloaded server, each after the wait Claude asks for: a per-minute limit clears well within them. */
export const CLAUDE_MAX_RETRIES = 6
export const CLAUDE_TIMEOUT_MS = 120_000

// Own-Chrome mode: the app audit runs in a Chrome the auditor started (npm run audit-chrome)
/** How long a bot check or captcha is waited out, so the auditor can solve it in the window. */
export const APP_BLOCK_WAIT_MS = 300_000
export const APP_BLOCK_POLL_MS = 2_000
/** Live view: the most points one recorded drag may have, and its longest duration from press to release. */
export const LIVE_DRAG_MAX_POINTS = 400
export const LIVE_DRAG_MAX_MS = 10_000
/** Live view: the most characters one typing request may carry (a code, a short answer). */
export const LIVE_TEXT_MAX = 64
/** Live view: requests a user may make a minute to the live routes. The picture alone is asked for twice a second. */
export const LIVE_REQUESTS_PER_MINUTE = 600
/** The audit Chrome's own profile folder, under backend/: never the auditor's everyday profile. */
export const AUDIT_CHROME_PROFILE_DIR = '.audit-chrome-profile'
export const AUDIT_CHROME_DEBUG_PORT = 9222

// Repo evidence: the AI checks items against the code of a public GitHub repository
export const REPO_PROMPT_VERSION = 'repo-evidence-v1'
export const REPO_MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024
export const REPO_MAX_UNPACKED_BYTES = 200 * 1024 * 1024
/** Kept files; reading stops after this many. */
export const REPO_MAX_FILES = 5_000
export const REPO_MAX_FILE_BYTES = 300_000
/** Kept lines across all files; reading stops before passing this many. */
export const REPO_MAX_TOTAL_LINES = 2_000_000
export const REPO_MAX_ITEMS_PER_RUN = 10
export const REPO_LINES_AROUND = 20
export const REPO_MAX_PIECES_PER_ITEM = 6
export const REPO_MAX_MORE_TERMS = 3
export const REPO_MAX_SEARCH_WORDS = 12
/** The fewest search words the first search-terms prompt asks for, so that one wording does not decide what is found. */
export const REPO_MIN_SEARCH_WORDS = 8
/** Path words the AI may name as areas to rank lower (such as "admin"). */
export const REPO_MAX_AVOID_PATHS = 4
export const REPO_MAX_PATH_HINTS = 6
export const REPO_PROMPT_PATHS_CHARS = 3_000
export const REPO_FETCH_TIMEOUT_MS = 60_000
export const REPO_MAX_REDIRECTS = 3
/** Folders skipped at any depth. */
export const REPO_SKIP_DIRS: readonly string[] = [
  'node_modules', 'vendor', 'dist', 'build', '.git', '.next', 'out', 'coverage', 'target',
]
export const REPO_LOCK_FILES: readonly string[] = [
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'poetry.lock', 'composer.lock', 'Gemfile.lock',
]
/** The only hosts a repo run talks to. */
export const REPO_GITHUB_HOSTS: readonly string[] = ['api.github.com', 'codeload.github.com']

/** How long a click on a covered element rests the mouse over it before checking again: pages that show controls on hover (a "more" button on a video, say). */
export const APP_HOVER_SETTLE_MS = 300
