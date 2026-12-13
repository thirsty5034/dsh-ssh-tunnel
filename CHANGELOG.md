# Changelog

[English](./CHANGELOG.md) | [简体中文](./CHANGELOG.zh-CN.md)

## 0.6.0 — 2026-11-22

### Added
- **Per-host session budget.** One host now holds at most 3 live sessions per project. At the cap the least-recently-used idle session is recycled; when every held session is busy the call is refused with the busy list instead of silently piling up connections.
- **Idle session reaper.** Sessions with no in-flight work are closed after 10 minutes idle, and disconnected tombstones are dropped, so the registry and the SSH Tunnel panel can no longer accumulate orphaned sessions.
- **`close_sessions_for_host` SSHManager action** closes every session of one authorized host in a single call.
- **`[ssh-session]` result footer.** `exec`/`sftp_*` results echo the session id, how it was obtained (reused / created / ephemeral) and the host's live-session count, making the budget visible to the caller.

### Changed
- **`session_strategy: "new"` is now ephemeral.** A `new` session is a dedicated connection for that single `exec`/`sftp_*` call and is closed automatically when the operation finishes (success, error, timeout or cancel). Persistent dedicated sessions remain available via `create_session`. This stops the repeated-`new` pattern from ballooning one host into a pile of lingering sessions (2026-11-22 debian-wsl incident: 1 session at 08:41 → 10 connected sessions by 09:36, all opened with explicit `session_strategy: "new"`).

### Fixed
- **The sidebar API and vendor routes returned `{"ok":false,"error":"forbidden"}` on DSH 0.3.** DSH 0.3 removed `connection.requestRejection`, so the fence fell through to `webStartup.trustedHosts` and the listener bind address — bare service reads cordis refuses without `inject` — leaving the trusted-host list empty and the decision loopback-only, which rejected every request through the reverse proxy. Admission now delegates to `connection.admit`, the documented replacement, and maps `{ rejection }` to 401/403/503; both routes declare `auth: 'anonymous'` explicitly (DSH 0.3 defaults to `required`) and keep their own fence. `admit` reads `connection.authentication` through the caller's scope, so `inject` now lists that service too.
- **Timed-out or cancelled SFTP transfers no longer poison the session.** A `fastPut`/`fastGet` timeout used to leave the transfer orphaned on the session's SFTP channel — the session still looked `connected` while later SFTP operations hung. The channel is now destroyed on timeout/cancel and transparently reopened on the next use (`ensureSessionSftp`), both in the SSHManager tool and in the sidebar SFTP API.

## 0.5.2 — 2026-11-16

### Fixed
- **LAN deployments work without an explicit `--trusted-host` (fork issue #7).** In the fallback trust layer, the listener's concrete bind address (`--host` + `--port` from `webStartup`) is now admitted alongside the configured trusted hosts, matching the upstream connection fence which accepts the bind IP on its own. Wildcard bind targets (`0.0.0.0`/`::`) still authorize nothing.
- **The "already at root" hint is actually visible (fork PR #3 review).** The hint was a `title` on the disabled button, and disabled buttons never receive hover — the tooltip could never appear. The hint now lives on the always-hoverable wrapper, the button inside is pointer-events-gated, and the click is gated in JS. Applies to both SFTP panes (the wrapper is shared).

## 0.5.1 — 2026-11-15

### Fixed
- **SSH terminal output no longer corrupts multi-byte characters (H1).** ssh2 channel chunks do not respect UTF-8 boundaries; decoding each chunk independently turned characters split across packets into U+FFFD forever. Both the terminal ring (`pushOutput`) and `SSHManager.exec` now decode incrementally with `StringDecoder`.
- **Ring eviction can no longer skip unread output (H2).** The eviction budget now counts UTF-16 code units — the same unit the client cursor uses — instead of `Buffer.byteLength`. A large multi-byte burst (e.g. a 600 KB CJK dump) is no longer evicted early by the byte budget, and the eviction boundary always aligns with what the client has actually read.
- **`exec` `max_bytes` is a byte budget again (M1).** The old `slice(0, maxBytes)` cut at a UTF-16 index, exceeding the promise up to 3x on CJK / 4x on emoji; capping now happens on the byte array at a code-point boundary, and the result carries `truncated: true` when the cap engaged.
- **Migrated draft files are deleted (M2).** The one-time migration copied plaintext passwords/passphrases/PEMs into `secrets.json` but left the old draft JSON on disk; it is now removed after the migration marker is durable.
- **Concurrent shell opens share one PTY (M3).** Overlapping `shellOpen`/`read_session` calls could each open a shell channel; the loser leaked as an orphan stream that kept feeding duplicate output. Opens are now serialized per session.
- **Post-handshake authorization re-check (M4).** A grant revoked while the SSH handshake was in flight no longer leaves a live connection to an unauthorized host; the client is closed immediately.
- **Trusted-host layer is port-aware (S1).** In the fallback fence, an `Origin` from the same hostname on a different port is now rejected; a configured entry may be `host`, `host:port`, or a URL.
- **Empty `projectPathKey` fails closed (L3)** in the result-delivery gates instead of skipping the revocation check.
- **`shellResize` clamps pty dimensions (L4)** to the ssh2 uint32 range (1..4294967295) in both the HTTP API and the SSHManager action.
- **`exec` `cwd` is trimmed (L6)** so `"/workspace "` no longer silently drops the `cd`.
- **Host-key prompts expire (L1)** after 10 minutes and the pending map is capped at 64 entries; abandoned prompts no longer accumulate forever.
- **Vendor assets revalidate hourly (L2)** instead of `max-age=31536000, immutable`, so a plugin upgrade actually replaces the xterm bundle.

### Added
- **Host compatibility metadata.** `dsh.manifestVersion: 1` and `engines.dsh: ">=0.2.1-rc.1"` are now declared (DSH 0.2.x line, matching the connection-service requirement), and `react`/`react-dom` are declared as optional peers since the client renders through the host's React.
- **`scripts/smoke-test.mjs` ships in the package**, so `npm test` / `npm run check` work from an npm/tarball install (closes the upstream issue about the missing smoke script in the packed install).

## 0.5.0 — 2026-11-15

### Added
- **Layered API trust chain.** The request fence now degrades gracefully when the DSH `connection` service is not mounted: `connection.requestRejection` (authoritative) → `webStartup.trustedHosts` (self-managed `--trusted-host` list) → loopback-only admission. Deployments without the Connection service keep a fenced API instead of a blanket 403. Behavior in the current DSH 0.2.x web profile is unchanged (Connection stays authoritative).

### Fixed
- **SFTP/terminal overlays yield the desktop top bar.** Full-screen overlays use `inset: var(--dsh-frame-chrome-top, 0px) 0 0 0`, so the native window chrome stays clickable on desktop builds (no visual change in the web deployment, where the variable is absent).
- **Cursor unit pinned to the host's string index.** The polling tick adopts `r.length` verbatim instead of re-deriving the cursor from `chunk.length`, and the boot drain re-anchors to the retained base when ring eviction shrank the buffer — multi-byte output can no longer desync the cursor.

## 0.4.7 — 2026-11-15

### Fixed
- **Routes mount again on DSH 0.2.** `inject` required the deleted `webRuntime` service, so the plugin stayed pending and every `/dsh-ssh-tunnel/*` request fell through to the static fallback (empty HTTP 405). Admission now uses `ctx.connection.requestRejection` (only `undefined` is allowed), covering both the JSON API and the vendor asset route. Requires DSH **0.2.1-rc.1+** and `dsh-better-sidebar` v0.28. No `webRuntime` fallback is kept.
- **Terminal output no longer duplicates while polling (issue #11).** The 120 ms shell-read timer could start a new `shellRead` while the previous request was still awaited; both carried the same `since` cursor and both resolved with the same chunk, so the terminal wrote `abcabc`. The tick now skips while a read is in flight, and every write re-checks the cancelled/disposed terminal after `await`. A transient API error no longer leaves the guard stuck.
- **Initial terminal dump no longer loses output.** The boot read used a single `shellRead(since: 0, full: true)` snapshot; output appended while that request was in flight was dropped (command banner/first prompt truncated). The boot path now drains incrementally against the live session cursor (bounded catch-up loop) before polling takes over.

## 0.4.6 — 2026-09-15

### Fixed
- **Terminal no longer fails with "无法加载 xterm".** `require("@xterm/xterm")` is unresolvable in the DSH browser module table (only platform seeds and registered plugin rows answer), and the 0.4.4 removal of the jsDelivr fallback left no working path. The plugin now pins `@xterm/xterm@5.5.0` + `@xterm/addon-fit@0.11.0` as runtime dependencies and serves their UMD/CSS from a same-origin allowlisted route (`/dsh-ssh-tunnel/vendor/*`); the client loads them with plain `<script>`/`<link>` tags, with the old module-table path kept only as a fallback. No third-party CDN is ever fetched.

### Security
- **Vendor route is allowlisted.** `/dsh-ssh-tunnel/vendor/*` resolves exactly three asset names; anything else (including path traversal) is a 404 sent without touching the filesystem path.

## 0.4.5 — 2026-09-09

### Removed
- **Keyboard-interactive auth is no longer offered.** Bastion/MFA hosts that only work inside a vendor web/client cannot be bound here. The sidebar auth dropdown is password or private key only. Existing `keyboardInteractive` host records are kept on disk but Connect, save-as-KBI, reconnect, and `SSHManager` all fail with a message to switch the host to password or private key (`credential=unsupported`).

## 0.4.4 — 2026-09-09

### Security
- **Local paths stay under `/workspace` after symlink resolution.** Upload/download/list/mkdir/delete/rename now reject lexical escapes *and* outbound symlinks (for example `ln -s $DSH_HOME /workspace/.escape`). Deleting a symlink unlinks the link only; it does not walk the target.
- **HTTP session APIs require `projectPathKey`.** Omitting it no longer skips the project check on PTY/SFTP/`disconnect`. Cross-origin `Origin` headers are rejected; `0.0.0.0` is not treated as loopback.
- **Corrupt `secrets.json` fails closed.** Parse errors no longer become an empty store that the next `saveHost` would write back. JSON files are written atomically (`tmp` + rename).
- **Draft migration is idempotent.** A marker file plus host+port+username matching prevent duplicate hosts on every restart.
- **Result gates cover writes and HTTP.** `sftp_write_text` / upload / mkdir / rename / delete / `send_input` and the matching sidebar APIs re-check grants before reporting success. A missing authorization predicate throws instead of no-op.
- **keyboard-interactive empty answers are refused.** The sidebar will not dial KBI with no prompt UI; unexpected KBI drops tombstone immediately instead of a 25s reconnect loop.
- **xterm is bundled-only.** The previous jsDelivr CSS/JS fallback is removed.

### Fixed
- Reconnect that wins a race against `close` now `end()`s the new client instead of attaching it to a deleted record.
- `openSftp` and `ensureShell` honor the same timeout/abort contract as exec.

## 0.4.3 — 2026-09-08

### Security
- **Result gate for in-flight operations.** If a host's project grant is revoked while an `SSHManager` operation (exec / read_session / sftp_list / sftp_stat / sftp_read_text / sftp_download) is running, the result is re-validated right before delivery: output from the revoked host is discarded and the call fails with `not authorized`.
- **`sftp_download` never leaves data behind after a revocation.** If the grant is revoked during or after a pull, the locally written file is removed (even a partially written one on a mid-transfer failure) and the result is refused.

### Fixed
- **Terminal panel no longer silently polls a dead session.** When a session is closed or its host grant revoked while the terminal is open, the client stops polling and shows `Session disconnected` instead of hammering the server every 120ms with no feedback.

## 0.4.2 — 2026-09-08

### Security
- **Revoking a host's project grant now takes effect on established tunnel sessions.** Previously only new connections and the `SSHManager` tool re-checked grants; shell / SFTP operations over an already-open session and reconnection (including auto-reconnect) kept working after the grant was revoked. Now every session use re-validates the host against the session's project grants (`requireLiveSession`), reconnect / auto-reconnect refuse to resurrect a revoked host, and `setGrants` / host deletion actively close the affected live sessions.

## 0.4.1 — 2026-09-08

### Fixed
- Remove **`@deepseek-ai/dsh-client-runtime`** from `dsh.client.inject`. The package was deleted in DSH 0.1.2 (community upgrade card `DSH-0.1.2-A1-25`); keeping the phantom in `inject` could leave the client assembly row pending on 0.1.2 hosts. `@deepseek-ai/dsh-client-locale` is retained (provides `ctx.locale`).

## 0.4.0 — 2026-09-01

### Added
- Disconnected sessions stay as **tombstones** (Reconnect + Close). No TTL. Unexpected drops auto-reconnect up to 3 times on the same `session_id`.
- ssh2 **keepalive** 30s × 3 misses so half-open TCP becomes a real disconnect instead of a false-alive row.
- `SSHManager` `timeout_ms` (1s–300s) for exec, SFTP, and shell. Defaults: exec/SFTP metadata 30s, SFTP transfer 120s. Host ceiling 300s. Stop/`exec.signal` aborts in-flight work and destroys the channel.

### Changed
- `reuse_or_create` **revives** the oldest disconnected session for that host instead of opening a parallel live row. Reconnect failure leaves the tombstone and fails the tool call.
- Explicit `session_id` that is disconnected fails immediately (no ssh2 hang). Reconnecting ids wait for live.
- keyboard-interactive hosts cannot reconnect in place; close and Connect from the UI.

## 0.3.11 — 2026-08-26

### Fixed
- **Compatibility with dsh-better-sidebar ≥ 0.16**: the terminal / SFTP center panel is full-screen centered again. 0.16.x adds `contain: layout` to the sidebar panel containers (plus the unified panel host / free windows); per CSS Containment such a container becomes the **containing block for descendant `position:fixed` elements**, which trapped the previously inline-rendered viewport overlay inside the narrow right rail. The overlay now mounts through a React portal into `document.body` and no longer depends on ancestor positioning assumptions (context menu and dialogs travel with it); falls back to the legacy inline render if react-dom is unavailable.

## 0.3.10 — 2026-08-18

### Fixed
- Host library / tunnel rows: long endpoints (IPv6) no longer push **Edit/Delete** (and other actions) off-screen — text wraps, action cluster stays visible

## 0.3.9 — 2026-08-18

### Fixed
- **SSHManager registers as a global model tool** without importing `@deepseek-ai/dsh-tools` (raw JSON-Schema definition, same pattern as modlens). Out-of-tree `defineTool` resolution left the tool missing from standard chat catalogs.

## 0.3.8 — 2026-08-18

### Fixed
- Host key pinning: use ssh2 `hostHash: sha256` and store hex digests (legacy `String(Buffer)` entries are ignored and re-prompted)
- Trust UI shows the SHA256 fingerprint; `health.version` tracks `package.json`
- **Connect no longer auto-writes project grants**; host must already be authorized under Project access

## 0.3.7 — 2026-08-18

### Docs
- README (EN/ZH): explicit **Credits / prior art** — product shape informed by open-source [LiveAgent](https://github.com/thirsty5034/LiveAgent); DSH-native reimplementation, not a fork  

## 0.3.6 — 2026-08-16

### Community packaging
- Public GitHub repo layout aligned with dsh-better-sidebar  
- `scripts/install.sh` / `install.ps1` (GitHub default; `--from npm` ready)  
- package.json: `repository` / `homepage` / `bugs` / `publishConfig`  

### Docs
- Add Simplified Chinese README / CHANGELOG alongside English

## 0.3.5 — 2026-08-16

### Added
- Client i18n following dsh-better-sidebar: `ctx.locale.register("sshTunnel", zh|en)`, `t(key)`, live switch via `useSyncExternalStore`

### Fixed
- Plugin load TDZ when `zh.footerHint` incorrectly called `t()` during dictionary init

## 0.3.4 — 2026-08-16

### Changed
- Publish prep: package metadata, MIT LICENSE, README, CHANGELOG
- Extract shared pure modules (`lib/shared/*`) with offline smoke tests
- `shellRead` returns incremental `chunk` by default (omit full buffer unless `full: true`)
- Theme-safe UI tokens; in-panel dialogs for SFTP prompts (0.3.x)
- Neutral package description (no third-party product marketing)

### Fixed
- Host library delete asks for confirmation again
- Style sheet cache bust when CSS updates

## 0.3.0 — 2026-08-16

- Center overlay terminal (xterm) and dual-pane SFTP
- Project-scoped grants, SSHManager tool, OpenSSH scan

## 0.1.0 — 2026-08-16

- Initial permanent plugin scaffold
