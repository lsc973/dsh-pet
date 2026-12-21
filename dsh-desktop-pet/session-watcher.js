/**
 * Session watcher for the standalone desktop pet.
 *
 * DSH appends one zstd frame per event to
 *   ~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd
 * Frames are NOT independently decodable from arbitrary offsets: a frame may reference earlier
 * history, so the log is decoded by walking frames from the start, which costs ~0.4 s for a
 * 12 MB / 20 000-event session. The watcher therefore decodes only the tail window it needs, and
 * caches per-file work between polls so an idle session costs one `stat` call.
 *
 * Reported state is for whichever session moved most recently:
 *   status   'busy' | 'success' | 'error' | 'idle'
 *   title    the session title DSH assigns (falls back to its folder name)
 *   text     excerpt of the newest real assistant reply (not tool calls)
 *   activity 'thinking' | 'responding' | tool name
 */
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { EventEmitter } = require('node:events')

const SESSION_FILE = 'session.v4.jsonl.zstd'
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const POLL_MS = 800
/** Events folded per poll; a long tool-heavy turn must still reach its own `turn/start`. */
const TAIL_EVENTS = 40000
const TAIL_FRAMES = 1200
/** Re-read the newest log on this cadence while idle so quiet state changes still surface. */
const QUIET_REFRESH_MS = 6000
/** Compact feed the page bridge republishes for the pet UI when a page is attached. */
const FEED_FILE = 'dsh-pet-feed.json'

/** Every session log under the DSH sessions root. */
function listSessionFiles(root) {
  const out = []
  let workspaces = []
  try { workspaces = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const space of workspaces) {
    if (!space.isDirectory()) continue
    const spaceDir = path.join(root, space.name)
    let sessions = []
    try { sessions = fs.readdirSync(spaceDir, { withFileTypes: true }) } catch { continue }
    for (const session of sessions) {
      if (!session.isDirectory()) continue
      const file = path.join(spaceDir, session.name, SESSION_FILE)
      try {
        const stat = fs.statSync(file)
        out.push({ file, sessionId: session.name, workspace: space.name, mtime: stat.mtimeMs, size: stat.size })
      } catch { /* no log yet */ }
    }
  }
  return out
}

/** Frame start offsets inside `buffer`, newest last. */
function frameOffsets(buffer) {
  const offsets = []
  let at = buffer.indexOf(ZSTD_MAGIC, 0)
  while (at >= 0) {
    offsets.push(at)
    at = buffer.indexOf(ZSTD_MAGIC, at + 4)
  }
  return offsets
}

/**
 * Decode the newest events of one session log.
 * @param {string} file absolute path
 * @param {number} size current file size
 * @returns {object[]} the last {@link TAIL_FRAMES} frames' events, in append order
 */
function readTailEvents(file, size) {
  if (!size) return []
  // Read the window that holds roughly the last TAIL_FRAMES frames. Frames average a few hundred
  // bytes but a single frame can carry a large message, so the window is generous.
  const windowBytes = size
  const start = 0
  const buffer = Buffer.alloc(size - start)
  const fd = fs.openSync(file, 'r')
  try { fs.readSync(fd, buffer, 0, buffer.length, start) } finally { fs.closeSync(fd) }
  let offsets = frameOffsets(buffer)
  if (start > 0) {
    // The first offsets may be coincidental matches inside compressed payloads: keep only frames
    // that decode, walking from the earliest candidate to the newest.
    offsets = offsets.slice(-TAIL_FRAMES)
  }
  const events = []
  for (const offset of offsets) {
    let text
    try { text = zlib.zstdDecompressSync(buffer.subarray(offset)).toString('utf8') } catch { continue }
    for (const line of text.split('\n')) {
      if (!line || line[0] !== '{') continue
      try { events.push(JSON.parse(line)) } catch { /* partial trailing line */ }
    }
  }
  return events.slice(-TAIL_EVENTS)
}

/** Text out of an assistant/user message payload. */
function messageText(message) {
  if (!message) return ''
  const content = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(part => {
        if (typeof part === 'string') return part
        if (part?.type === 'text') return part.text ?? ''
        return ''
      })
      .join('')
  }
  if (typeof message.text === 'string') return message.text
  return ''
}

/** Fold events into one view of the session. */
function summarize(events) {
  const state = { status: 'idle', title: '', text: '', activity: '', pending: false, titleSource: '' }
  // The tail window can begin mid-turn; events that carry a `turn` id still prove a run is live.
  let lastTurn = -1
  let lastTurnId = -1
  for (const event of events) {
    const data = event.data ?? {}
    const turn = typeof data.turn === 'number' ? data.turn : undefined
    if (turn !== undefined && turn > lastTurnId) {
      lastTurnId = turn
      lastTurn = turn
      if (event.type !== 'turn/start' && event.type !== 'turn/end' && !state.pending) {
        // A turn started inside the window we can see, so its start was dropped.
        state.pending = true
        state.status = 'busy'
        state.activity = 'thinking'
      }
    }
    switch (event.type) {
      case 'session':
        state.sessionTitle = data.title ?? state.sessionTitle
        break
      case 'session/end-seed':
        // Replay of an earlier attempt by this Host process marks the end of a historical turn:
        // those turns are closed, not pending.
        state.pending = false
        break
      case 'session/title':
        if (data.title) { state.title = String(data.title) }
        break
      case 'turn/start':
        state.pending = true
        state.status = 'busy'
        state.activity = 'thinking'
        state.text = ''
        break
      case 'turn/end':
        state.pending = false
        state.status = data.aborted ? 'error' : data.error ? 'error' : 'success'
        state.activity = ''
        state.finishedAt = Date.now()
        break
      case 'step/start':
        if (state.pending) state.activity = state.activity === 'responding' ? state.activity : 'thinking'
        break
      case 'tool/call':
        if (state.pending) { state.activity = String(data.name ?? 'tool') }
        break
      case 'tool/result':
        if (state.pending) state.activity = 'thinking'
        break
      case 'assistant/message': {
        const content = data.message?.content
        const isToolOnly = Array.isArray(content) && content.length > 0 && content.every(part => part?.type === 'tool-call')
        if (isToolOnly) { if (state.pending) state.activity = 'thinking'; break }
        // Reasoning-only messages are not a reply the user is waiting to read.
        if (Array.isArray(content) && content.length > 0 && content.every(part => part?.type === 'reasoning')) {
          if (state.pending) state.activity = 'thinking'
          break
        }
        const text = messageText(data.message).trim()
        if (text) { state.text = text; if (state.pending) state.activity = 'responding' }
        break
      }
      case 'user/message': {
        if (!state.title) {
          const text = messageText(data.message).trim()
          if (text) state.title = text.split(/\r?\n/)[0].slice(0, 60)
        }
        break
      }
      default:
        break
    }
  }
  if (!state.title && state.sessionTitle) state.title = String(state.sessionTitle).slice(0, 60)
  // The pet card shows one excerpt, so it must stay short: first sentence/line, hard-capped.
  state.text = excerpt(state.text)
  return state
}

/** First ~120 characters of the newest reply, cut at a sentence or line break. */
function excerpt(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  if (flat.length <= 120) return flat
  const cut = flat.slice(0, 120)
  const at = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('. '), cut.lastIndexOf('; '))
  return (at >= 40 ? cut.slice(0, at + 1) : cut.slice(0, 119) + '…')
}

class SessionWatcher extends EventEmitter {
  /**
   * @param {string} sessionsRoot `~/.dsh/sessions`
   * @param {{ feedDir?: string }} [options] where to publish the compact feed file
   */
  constructor(sessionsRoot, options = {}) {
    super()
    this.root = sessionsRoot
    this.feedFile = options.feedDir ? path.join(options.feedDir, FEED_FILE) : null
    this.timer = null
    /** file → { size, mtime, summary } for every recent log, so quiet re-reads are free. */
    this.seen = new Map()
    this.state = null
    this.feedSerialized = ''
    /** Local ms of the last append observed; ranks sessions by activity, not by directory order. */
    this.lastAppend = new Map()
  }

  start() {
    this.poll()
    this.timer = setInterval(() => this.poll(), POLL_MS)
    return this
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  poll() {
    const files = listSessionFiles(this.root)
    if (!files.length) return
    let target = null
    let firstPoll = this.seen.size === 0
    for (const entry of files) {
      // Known entries start out parked (no summary yet); only a real append makes them candidates.
      if (!this.seen.has(entry.file)) this.seen.set(entry.file, { size: entry.size, mtime: entry.mtime, sessionId: entry.sessionId, summary: undefined })
      const known = this.seen.get(entry.file)
      const changed = known.size !== entry.size || known.mtime !== entry.mtime
      if (firstPoll) this.lastAppend.set(entry.file, entry.mtime)
      else if (changed) this.lastAppend.set(entry.file, Date.now())
      if (changed && (!target || (this.lastAppend.get(entry.file) ?? 0) > (this.lastAppend.get(target.file) ?? 0))) target = entry
    }
    if (firstPoll) {
      // On boot, adopt the newest session as the baseline instead of replaying history: a quiet
      // read can only decode a few logs per tick, so the first frame used to be a stale finished
      // conversation that briefly flashed "done" past sessions.
      this.polledAt = Date.now()
      const newest = files.reduce((best, entry) => (!best || (this.lastAppend.get(entry.file) ?? 0) > (this.lastAppend.get(best.file) ?? 0) ? entry : best), null)
      if (newest) this.refresh(newest)
      return
    }
    // A quiet tail still needs an occasional refresh: a turn that ends without new bytes, or a
    // projection change, must not leave the pet stuck on "busy". Recent logs are cached by size
    // and mtime, so this costs a handful of `stat` calls unless something actually changed.
    const quietRefresh = this.state !== null && Date.now() - (this.lastReadAt ?? 0) > QUIET_REFRESH_MS
    if (!target) {
      if (!quietRefresh) return
      const newest = files.reduce((best, entry) => (!best || entry.mtime > best.mtime ? entry : best), null)
      if (newest) this.refresh(newest)
      return
    }
    this.refresh(target)
  }

  /** Decoded summary for one log, reusing the cache while size and mtime are unchanged. */
  summaryOf(entry) {
    const known = this.seen.get(entry.file)
    if (known && known.summary && known.size === entry.size && known.mtime === entry.mtime) return known
    let events
    try { events = readTailEvents(entry.file, entry.size) } catch { return known }
    if (!events.length) return known
    // A session that was explicitly ended (archived/closed) is not waiting on anything.
    const ended = events.some((event) => event && event.type === 'session/end')
    const summary = summarize(events)
    if (ended && summary.status === 'busy') {
      summary.status = 'success'
      summary.activity = ''
      summary.pending = false
    }
    const next = { size: entry.size, mtime: entry.mtime, sessionId: entry.sessionId, summary }
    this.seen.set(entry.file, next)
    return next
  }

  refresh(entry) {
    if (!entry) return
    const decoded = this.summaryOf(entry)
    const summary = decoded && decoded.summary
    if (!summary) return
    this.lastReadAt = Date.now()
    const next = {
      sessionId: entry.sessionId,
      workspace: readableWorkspace(entry.workspace),
      title: summary.title || readableWorkspace(entry.workspace),
      status: summary.status,
      activity: summary.activity,
      text: summary.text,
      finishedAt: summary.finishedAt ?? null,
      updatedAt: Date.now(),
    }
    const before = this.state
    const same = before && before.sessionId === next.sessionId && before.status === next.status &&
      before.title === next.title && before.text === next.text && before.activity === next.activity
    // A turn that finished before the pet came up is history, not news: never announce it. The
    // tail's `finishedAt` is the session clock, the same time base as `mtime`.
    if (!before && next.status === 'success' && this.polledAt && Number(next.finishedAt || 0) < this.polledAt) {
      next.stale = true
    }
    this.state = next
    if (!same) this.emit('change', next)
    this.publishFeed(next)
  }

  /**
   * Write the compact feed the page bridge republishes for the pet window. The page half owns the
   * channel between DSH and the pet; this file only carries what the session log knows.
   */
  publishFeed(state) {
    if (!this.feedFile) return
    const feed = {
      sessionId: state.sessionId,
      status: state.status,
      activity: state.activity,
      title: state.title,
      text: state.text,
      workspace: state.workspace,
      updatedAt: Date.now(),
    }
    const serialized = [feed.sessionId, feed.status, feed.activity, feed.title, feed.text].join('\u0000')
    if (serialized === this.feedSerialized) return
    this.feedSerialized = serialized
    try {
      const tmp = this.feedFile + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(feed), 'utf8')
      fs.renameSync(tmp, this.feedFile)
    } catch { /* the bridge directory may not exist yet */ }
  }
}

/** `--C-Users-ly-workspace--` → `workspace`. */
function readableWorkspace(raw) {
  const compact = String(raw).replace(/^--/, '').replace(/--$/, '')
  const parts = compact.split('-').filter(Boolean)
  const marker = parts.lastIndexOf('default')
  if (marker >= 0 && parts[marker + 1] === 'workspace') return '默认工作区'
  return parts.pop() ?? 'DeepSeek Harness'
}

module.exports = { SessionWatcher, listSessionFiles, readTailEvents, summarize, readableWorkspace, excerpt }
