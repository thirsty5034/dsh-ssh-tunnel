/**
 * Admission for this plugin's local HTTP surface.
 *
 * The Connection service owns the deployment's source fence (loopback, the
 * listener bind address, `--trusted-host`) and its credential verification.
 * DSH 0.3 removed `connection.requestRejection`; `connection.admit` is the
 * replacement and answers `{ peer }` or `{ rejection: 401 | 403 | 503 }`
 * (upgrade guide `v0.2.2-rc.2/connection-page-peer` §5: “Use `admit` instead
 * of `requestRejection`”). Reading `webStartup`/`webRuntime` directly is not
 * an option: cordis refuses an un-injected service property, so those reads
 * always came back empty and every proxied request was rejected.
 *
 * `admit` reads `connection.authentication` through the caller's scope, so
 * `inject` must list both `connection` and `connection.authentication`;
 * otherwise the call throws `cannot get property "connection.authentication"
 * without inject` and the fence fails closed with 503. The loopback-only
 * branch below only covers a connection service that lacks `admit`.
 */

export function isLoopbackHostname(hostname) {
  const h = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase()
  return h === 'localhost' || h === '127.0.0.1' || h === '::1'
}

function reqHostPort(req) {
  const hostHeader = req.headers?.host || req.headers?.Host
  if (!hostHeader) return null
  try {
    const url = new URL('http://' + hostHeader)
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return { host, port: url.port || '80', hostHeader: String(hostHeader) }
  } catch {
    return null
  }
}

/** Last resort for a host whose Connection service has no `admit`: same-host loopback traffic only. */
function isLoopbackOnlyRequest(req) {
  const reqInfo = reqHostPort(req)
  if (!reqInfo || !isLoopbackHostname(reqInfo.host)) return false
  const origin = req.headers?.origin || req.headers?.Origin
  if (!origin) return true
  try {
    return isLoopbackHostname(new URL(String(origin)).hostname)
  } catch {
    return false
  }
}

/**
 * Ask the Connection service to admit one request.
 * @param {object} ctx cordis context
 * @param {import('node:http').IncomingMessage} req Node HTTP request
 * @returns {401 | 403 | 503 | undefined} `undefined` admits the request
 */
export function apiTrustDecision(ctx, req) {
  const connection = ctx?.connection
  if (connection && typeof connection.admit === 'function') {
    try {
      const verdict = connection.admit(req)
      if (verdict && typeof verdict === 'object') {
        if ('rejection' in verdict) return verdict.rejection
        if ('peer' in verdict) return undefined
      }
      return 503
    } catch {
      // An admission failure must never widen access.
      return 503
    }
  }
  return isLoopbackOnlyRequest(req) ? undefined : 403
}

export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024
