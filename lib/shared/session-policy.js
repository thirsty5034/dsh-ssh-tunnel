/**
 * Pure SSH session policy: timeouts, status invariant, reuse vs tombstone.
 * No ssh2, no I/O.
 */

export const SSH_KEEPALIVE_INTERVAL_MS = 30_000
export const SSH_KEEPALIVE_COUNT_MAX = 3
export const SSH_READY_TIMEOUT_MS = 20_000
export const SSH_RECONNECT_MAX_ATTEMPTS = 3
export const SSH_RECONNECT_DELAYS_MS = [5_000, 10_000, 10_000]
export const SSH_RECONNECT_ATTEMPT_TIMEOUT_MS = 20_000
export const SSH_TOOL_TIMEOUT_MS = 300_000
export const SSH_TIMEOUT_MIN_MS = 1_000
export const SSH_TIMEOUT_MAX_MS = 300_000
export const SSH_EXEC_DEFAULT_TIMEOUT_MS = 30_000
export const SSH_SFTP_META_TIMEOUT_MS = 30_000
export const SSH_SFTP_TRANSFER_TIMEOUT_MS = 120_000
export const SSH_SHELL_OPEN_TIMEOUT_MS = 10_000

export const SSH_STATUS_CONNECTED = 'connected'
export const SSH_STATUS_RECONNECTING = 'reconnecting'
export const SSH_STATUS_DISCONNECTED = 'disconnected'

export function clampTimeoutMs(value, fallback) {
  const n = Number(value)
  const base = Number.isFinite(n) && n > 0 ? n : fallback
  return Math.min(SSH_TIMEOUT_MAX_MS, Math.max(SSH_TIMEOUT_MIN_MS, Math.floor(base)))
}

/** Clamp a pty dimension to the ssh2 protocol's uint32 window size. */
export function clampPtyDimension(value, fallback) {
  const n = Number(value)
  const base = Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
  return Math.min(0xffffffff, Math.max(1, base))
}

export function defaultTimeoutMsForAction(action) {
  const a = String(action || '')
  if (a === 'exec') return SSH_EXEC_DEFAULT_TIMEOUT_MS
  if (a === 'sftp_read_text' || a === 'sftp_write_text' || a === 'sftp_upload' || a === 'sftp_download') {
    return SSH_SFTP_TRANSFER_TIMEOUT_MS
  }
  if (a.startsWith('sftp_')) return SSH_SFTP_META_TIMEOUT_MS
  if (a === 'read_session' || a === 'send_input' || a === 'resize_session') return SSH_SHELL_OPEN_TIMEOUT_MS
  return SSH_EXEC_DEFAULT_TIMEOUT_MS
}

export function isLiveStatus(status, running) {
  return status === SSH_STATUS_CONNECTED && running === true
}

export function assertStatusInvariant(rec) {
  const running = rec.status === SSH_STATUS_CONNECTED
  return { ...rec, running }
}

export function findReusableLive(sessions, { projectPathKey, hostId, needsSftp }) {
  return sessions
    .filter((s) => {
      if (s.projectPathKey !== projectPathKey || s.hostId !== hostId) return false
      if (!isLiveStatus(s.status, s.running)) return false
      if (needsSftp && !s.sftpEnabled) return false
      return true
    })
    .sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)))[0]
}

export function pickOldestTombstone(sessions, { projectPathKey, hostId, needsSftp }) {
  return sessions
    .filter((s) => {
      if (s.projectPathKey !== projectPathKey || s.hostId !== hostId) return false
      if (s.status !== SSH_STATUS_DISCONNECTED || s.running) return false
      if (needsSftp && !s.sftpEnabled) return false
      return true
    })
    .sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)))[0]
}

export function disconnectedSessionError() {
  return 'SSH session is disconnected. Reconnect in the SSH Tunnel tab, or omit session_id to reuse_or_create.'
}

export function kbiReconnectError() {
  return 'keyboard-interactive auth is not supported; edit the host to password or private key.'
}

export function kbiUnsupportedError() {
  return 'keyboard-interactive auth is not supported; edit the host to password or private key.'
}

export function withTimeout(work, ms, { signal, onTimeout } = {}) {
  const timeoutMs = clampTimeoutMs(ms, SSH_EXEC_DEFAULT_TIMEOUT_MS)
  const run = typeof work === 'function' ? work() : work
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (kind, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (kind === 'ok') resolve(value)
      else reject(value)
    }
    const onAbort = () => {
      try {
        onTimeout?.()
      } catch {}
      const err = new Error('Cancelled')
      err.aborted = true
      finish('err', err)
    }
    const timer = setTimeout(() => {
      try {
        onTimeout?.()
      } catch {}
      const err = new Error('timeout')
      err.timedOut = true
      finish('err', err)
    }, timeoutMs)
    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    Promise.resolve(run).then(
      (v) => finish('ok', v),
      (e) => finish('err', e),
    )
  })
}

/* ---------------- Session budget policy (incident 29e6) ---------------- */

/** Maximum simultaneously live sessions one host may hold per project. */
export const SSH_MAX_LIVE_SESSIONS_PER_HOST = 3
/**
 * A session younger than this is never picked for LRU eviction: its owner's
 * first operation may not have started yet, so it is "about to be busy".
 */
export const SSH_SESSION_MIN_AGE_MS = 10_000
/** A session with no in-flight work whose last use is older than this is reaped. */
export const SSH_IDLE_TTL_MS = 10 * 60_000
/** How often the idle reaper sweeps the registry. */
export const SSH_REAPER_INTERVAL_MS = 60_000

/** Live (connected) sessions of one project+host, oldest first. */
export function liveSessionsForHost(sessions, { projectPathKey, hostId }) {
  return sessions
    .filter(
      (s) =>
        s.projectPathKey === projectPathKey &&
        s.hostId === hostId &&
        !s.closing &&
        isLiveStatus(s.status, s.running),
    )
    .sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)))
}

/**
 * Admission decision before opening one more session for a host at its live
 * budget. `inFlight` counts operations currently using a session; records
 * without the field are treated as idle.
 *  - allow:  under the budget
 *  - evict:  at/over budget but an idle LRU session can be recycled
 *  - refuse: at/over budget and every held session is busy
 */
export function planHostSessionAdmission(live, { maxLive, now = Date.now(), minAgeMs = 0 }) {
  if (live.length < maxLive) return { action: 'allow' }
  const idle = live.filter(
    (s) => !s.closing && (s.inFlight || 0) === 0 && now - (s.createdAt || 0) >= minAgeMs,
  )
  if (!idle.length) return { action: 'refuse', busy: live }
  const evict = idle.reduce((oldest, s) =>
    (s.updatedAt || s.createdAt || 0) < (oldest.updatedAt || oldest.createdAt || 0) ? s : oldest,
  )
  return { action: 'evict', evict }
}

/**
 * Idle reaper candidates: sessions with no in-flight work whose last use is
 * older than ttlMs. Live sessions are closed; disconnected tombstones are
 * dropped from the registry. Reconnecting sessions are never touched.
 */
export function findIdleExpiredSessions(sessions, { now, ttlMs }) {
  return sessions.filter((s) => {
    if (s.closing) return false
    if ((s.inFlight || 0) > 0) return false
    if (s.status === SSH_STATUS_RECONNECTING) return false
    const last = Math.max(s.updatedAt || 0, s.createdAt || 0)
    if (now - last < ttlMs) return false
    return isLiveStatus(s.status, s.running) || (!s.running && s.status === SSH_STATUS_DISCONNECTED)
  })
}
