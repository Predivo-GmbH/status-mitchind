// THE RULES of the self-healing status page, as one pure function (no network, no clock of its own),
// so every case is tested offline. incident-sync.mjs feeds it the latest Upptime verdicts and the
// stored state, then carries out the actions it returns.
//
// Rules (Playbook docs/PLAN-self-healing-status-page-2026-10-01.md, section 3A; Roger 2026-10-01):
//   - a service counts as failing only after 2 failed checks in a row (one blip does nothing);
//   - then ONE incident opens (or the last one reopens if it closed less than 60 min ago), and
//     subscribers are emailed;
//   - while it fails and nobody has posted for 60 min, a fixed "still working on it" line goes up;
//   - the first good check moves the incident to "monitoring" and turns the service green;
//   - 3 good checks in a row resolve it, and subscribers are emailed again.
//   Emails go out on open and on close only (Roger, 2026-10-01: "the email question, yes").

export const OPEN_AFTER = 2
export const RESOLVE_AFTER = 3
export const REOPEN_WINDOW_MIN = 60
export const SILENCE_MIN = 60
// A CONTENT FAILURE IS HELD BACK (Roger 2026-12-11, «Yes, build all four guards»). On 11.12.2026 the portal
// answered HTTP 200 all night, but a page wording change hid the words the check looks for: the public page
// showed a major outage for 6.5 h and subscribers were emailed. Now a failure where the service answers with
// its normal code and only the words are missing opens NO public incident for CONTENT_HOLD_MIN, unless a
// second service on the page fails at the same time (then it is real, e.g. a host error page everywhere).
// While held, the state carries `held`; production-monitor turns that into an urgent board row.
export const CONTENT_HOLD_MIN = 30
const COMPONENT = { up: 'operational', degraded: 'degraded_performance', down: 'major_outage' }

const minutes = (a, b) => (new Date(a) - new Date(b)) / 60000

/**
 * Pure: is this failure a CONTENT failure? Upptime said "down" although the service answered with the
 * code it normally answers (statuspage.json `content_checks: { slug: [codes] }`), so only the words were
 * missing. A service without a text check (e.g. the mail server) is never a content failure.
 */
export function contentFailure(slug, verdict, code, cfg) {
  const codes = cfg?.content_checks?.[slug]
  return verdict !== 'up' && Array.isArray(codes) && codes.includes(Number(code))
}

/**
 * @param {object} state      { [slug]: { down, up, component, incident: {id, status, kind, lastPostAt}|null, lastResolved: {id, at}|null, held?: {since} } }
 * @param {object} verdicts   { [slug]: 'up' | 'down' | 'degraded' }   (Upptime, this run)
 * @param {string} now        ISO time of this run
 * @param {object} [opts]     { content: { [slug]: true } } - this run's failure of slug is a content failure
 *                            { check: number } - when the Uptime CI run that produced the verdicts ended
 * @returns {{ state: object, actions: object[] }}
 */
export function decide(state, verdicts, now, opts = {}) {
  const next = structuredClone(state || {})
  const actions = []
  const failingSlugs = Object.entries(verdicts).filter(([, v]) => v !== 'up').map(([k]) => k)
  for (const [slug, verdict] of Object.entries(verdicts)) {
    const known = !!next[slug]
    if (!COMPONENT[verdict]) throw new Error(`unknown verdict "${verdict}" for ${slug}`)
    const s = next[slug] || (next[slug] = { down: 0, up: 0, component: 'operational', incident: null, lastResolved: null })
    const failing = verdict !== 'up'
    // ONE CHECK COUNTS ONCE (13.12.2026). Several syncs can read the same Upptime result (the hourly schedule
    // 20 s after the run's own sync): one failed check counted as "2 in a row", four incidents opened and
    // subscribers were emailed about services that had already answered again. A record written before this
    // rule carries no check: what it reads first it may already have counted, so it only takes over the mark.
    // Results older than the ones already counted change nothing.
    if (opts.check && s.check > opts.check) continue
    // (a verdict that contradicts such a record's streak was certainly not counted yet)
    const contradicts = failing ? s.up > 0 : s.down > 0
    const counts = !opts.check || (s.check ? opts.check > s.check : !known || contradicts)
    if (opts.check) s.check = opts.check
    if (failing) s.up = 0; else s.down = 0
    if (counts) { if (failing) s.down += 1; else s.up += 1 }
    // A CHECK READ AGAIN IS QUIET (17.12.2026, review of the mitchind port). It must not undo an update made after
    // it (an incident moved to monitoring, given a new status or resolved by hand), and must not end a content hold
    // or a reopen window on the clock alone. So it opens, reopens, relapses, recovers and recolours nothing; only
    // "still working on it" is posted. The one exception is a retry: when a public action on this service failed,
    // undoAction() marks the record, and the same check is then judged in full again, timed as the failed attempt.
    // The mark holds only for that check and only while nobody changed the incident since (a resolution by hand
    // in between is respected). Quiet reads also neither start nor end a content hold.
    const retry = s.retry
    delete s.retry
    const valid = !!retry && retry.check === opts.check && retry.incident === incidentKey(s.incident, retry.reopen && s.lastResolved)
    const quiet = !!opts.check && !counts && !valid
    const at = (valid && retry.at) || now

    // what the service should show: red only after OPEN_AFTER failures, green on the first good check
    let wantComponent = s.component
    if (failing && s.down >= OPEN_AFTER) wantComponent = COMPONENT[verdict]
    if (!failing) wantComponent = 'operational'

    const inc = s.incident
    // The content hold: only before an incident exists, only while no other service fails.
    const alone = failingSlugs.length === 1
    if (failing && !inc && opts.content?.[slug] && alone && !quiet) {
      s.held = s.held || { since: now }
      if (minutes(now, s.held.since) < CONTENT_HOLD_MIN) {
        actions.push({ type: 'hold', slug, since: s.held.since })
        continue // nothing public: the colour stays, no incident, no email
      }
    }
    if (!failing && s.held && !quiet) { s.lastHeld = { since: s.held.since, until: now }; delete s.held }

    if (failing && s.down >= OPEN_AFTER) {
      const recent = !inc && s.lastResolved && minutes(at, s.lastResolved.at) < REOPEN_WINDOW_MIN
      if (quiet && (!inc || inc.status === 'monitoring')) {
        // a check read again: nothing new starts, see above
      } else if (!inc) {
        if (s.held) { s.lastHeld = { since: s.held.since, until: now, opened: true }; delete s.held }
        actions.push({ type: recent ? 'reopen' : 'open', slug, kind: verdict, id: recent ? s.lastResolved.id : undefined, component: wantComponent, notify: true })
        s.incident = { id: recent ? s.lastResolved.id : null, status: 'investigating', kind: verdict, lastPostAt: now }
        s.lastResolved = null
      } else if (inc.status === 'monitoring') {
        // it failed again while we were watching: back to investigating, no second email
        actions.push({ type: 'relapse', slug, kind: verdict, id: inc.id, component: wantComponent, notify: false })
        inc.status = 'investigating'; inc.lastPostAt = now
      } else if (minutes(now, inc.lastPostAt) >= SILENCE_MIN) {
        actions.push({ type: 'still', slug, id: inc.id, notify: false })
        inc.lastPostAt = now
      }
    }
    if (!failing && inc && !quiet) {
      if (s.up >= RESOLVE_AFTER) {
        actions.push({ type: 'resolve', slug, id: inc.id, component: 'operational', notify: true })
        s.lastResolved = { id: inc.id, at: now }
        s.incident = null
      } else if (inc.status !== 'monitoring') {
        actions.push({ type: 'monitoring', slug, id: inc.id, component: 'operational', notify: false })
        inc.status = 'monitoring'; inc.lastPostAt = now
      }
    }
    if (quiet) wantComponent = s.component
    // a colour change rides on "still working on it": one PATCH, so a failed colour never undoes a post that went out
    const still = actions.find((a) => a.slug === slug && a.type === 'still')
    if (still && wantComponent !== s.component) still.component = wantComponent
    // a colour change that no incident action carries (e.g. recovery after a single blip never opened one)
    if (wantComponent !== s.component && !actions.some((a) => a.slug === slug && a.component)) {
      actions.push({ type: 'component', slug, component: wantComponent })
    }
    s.component = wantComponent
  }
  return { state: next, actions }
}

/**
 * Pure: what is kept for a service whose public action failed: the incident as it was, so the action is
 * tried again, and the checks as counted, so the retry needs no further check. `retry` lets the next read of the
 * same check act in full, timed as the first failed attempt (now), so a reopen does not turn into a new incident.
 */
export function undoAction(before, after, now) {
  if (!before) return undefined
  // a failed reopen targets before.lastResolved; a plain open does not depend on any old resolution
  const reopen = !before.incident && !!after.incident?.id
  const incident = incidentKey(before.incident, reopen && before.lastResolved)
  const same = before.retry && before.retry.check === after.check && before.retry.incident === incident
  const retry = same ? before.retry : { at: now, check: after.check, incident, ...(reopen && { reopen: true }) }
  return { ...structuredClone(before), down: after.down, up: after.up, ...(after.check && { check: after.check }), retry }
}

/** Pure: the time of a Statuspage incident's latest update as ISO UTC, or '' when it has none */
export function latestPost(inc) {
  const t = Math.max(0, ...(inc?.incident_updates || []).map((u) => Date.parse(u.created_at) || 0))
  return t ? new Date(t).toISOString() : ''
}

/**
 * Pure: may a failed reopen still be retried? Only while the incident it would reopen is still resolved
 * on Statuspage and nobody resolved it again or posted on it since the failed attempt (retry.at). `inc` is
 * Statuspage's incident, or null when it could not be read.
 */
export function reopenRetryHolds(retry, inc) {
  if (!retry || !inc || (inc.status !== 'resolved' && inc.status !== 'postmortem')) return false
  // a postmortem is published apart from the incident updates, so its own times count as a touch too
  const touched = [inc.resolved_at, inc.postmortem_published_at, inc.postmortem_body_last_updated_at,
    ...(inc.incident_updates || []).map((u) => u.created_at)].map((t) => Date.parse(t) || 0)
  return Math.max(0, ...touched) <= Date.parse(retry.at)
}

/**
 * which incident, in which state: a retry is void once this changed (reconciled with Statuspage). An update posted
 * by hand moves lastPostAt even when the status stays. With no open incident, a failed reopen is keyed on the
 * resolution it reopens, so a resolution recorded since voids it too.
 */
function incidentKey(inc, resolved) {
  if (inc) return `${inc.id}:${inc.status}:${inc.lastPostAt}`
  return resolved ? `r:${resolved.id}:${resolved.at}` : null
}
