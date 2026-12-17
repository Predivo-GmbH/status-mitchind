// 17.12.2026, review of the port of status-predivo#100: a check read again is quiet unless a public action on it
// failed, and a sync pinned to one check reads that check's own verdict.
import test from 'node:test'
import assert from 'node:assert/strict'
import { decide, undoAction, reopenRetryHolds, latestPost, CONTENT_HOLD_MIN, REOPEN_WINDOW_MIN } from '../scripts/lib/decide.mjs'
import { verdicts, probeSlugs } from '../scripts/lib/io.mjs'

const T = (m) => new Date(Date.parse('2026-12-17T07:00:00Z') + m * 60000).toISOString()
const types = (r) => r.actions.map((a) => a.type).filter((t) => t !== 'component')
const resolvedAt = (m) => ({ email: { down: 2, up: 0, component: 'operational', incident: null, lastResolved: { id: 'x', at: T(m) }, check: 5 } })

test('a check read again does not reopen an incident resolved after it, inside or past the reopen window', () => {
  for (const later of [20, 10 + REOPEN_WINDOW_MIN + 5]) {
    const again = decide(resolvedAt(10), { email: 'down' }, T(later), { check: 5 })
    assert.deepEqual(again.actions, [])
  }
  assert.deepEqual(types(decide(resolvedAt(10), { email: 'down' }, T(25), { check: 6 })), ['reopen'])
})

test('a failed reopen retried after the window closes is still a reopen', () => {
  const before = resolvedAt(0)
  const tried = decide(before, { email: 'down' }, T(REOPEN_WINDOW_MIN - 1), { check: 6 })
  assert.deepEqual(types(tried), ['reopen'])
  const kept = { email: undoAction(before.email, tried.state.email, T(REOPEN_WINDOW_MIN - 1)) }
  assert.deepEqual(types(decide(kept, { email: 'down' }, T(REOPEN_WINDOW_MIN + 1), { check: 6 })), ['reopen'])
})

test('a fresh check after a failed reopen is timed by itself, so past the window it opens a new incident', () => {
  const before = resolvedAt(0)
  const tried = decide(before, { email: 'down' }, T(REOPEN_WINDOW_MIN - 1), { check: 6 })
  const kept = { email: undoAction(before.email, tried.state.email, T(REOPEN_WINDOW_MIN - 1)) }
  assert.deepEqual(types(decide(kept, { email: 'down' }, T(REOPEN_WINDOW_MIN + 5), { check: 7 })), ['open'])
})

test('a retry is void once the incident was changed by hand, e.g. resolved after a failed update', () => {
  const before = { email: { down: 3, up: 0, component: 'major_outage', incident: { id: 'x', status: 'investigating', kind: 'down', lastPostAt: T(0) }, lastResolved: null, check: 5 } }
  const tried = decide(before, { email: 'down' }, T(70), { check: 5 })
  assert.deepEqual(types(tried), ['still'])
  const kept = { email: undoAction(before.email, tried.state.email, T(70)) }
  kept.email.incident = null // reconciled: resolved by hand on Statuspage
  kept.email.lastResolved = { id: 'x', at: T(75) }
  assert.deepEqual(decide(kept, { email: 'down' }, T(80), { check: 5 }).actions, [])
})

test('a check read again neither starts nor ends a content hold', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: null, lastResolved: { id: 'x', at: T(0) }, check: 5 } }
  const again = decide(s, { email: 'down' }, T(10), { check: 5, content: { email: true } })
  assert.equal(again.state.email.held, undefined)
  const held = { email: { ...s.email, down: 0, up: 1, held: { since: T(0) } } }
  assert.ok(decide(held, { email: 'up' }, T(10), { check: 5 }).state.email.held)
})

test('a check read again does not pull an incident back out of monitoring, nor turn it red', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: { id: 'x', status: 'monitoring', kind: 'down', lastPostAt: T(10) }, lastResolved: null, check: 5 } }
  const again = decide(s, { email: 'down' }, T(20), { check: 5 })
  assert.deepEqual(again.actions, [])
  assert.equal(again.state.email.component, 'operational')
  assert.deepEqual(types(decide(again.state, { email: 'down' }, T(25), { check: 6 })), ['relapse'])
})

test('a good check read again does not undo a later update of the incident', () => {
  const s = { email: { down: 0, up: 1, component: 'operational', incident: { id: 'x', status: 'identified', kind: 'down', lastPostAt: T(10) }, lastResolved: null, check: 5 } }
  assert.deepEqual(decide(s, { email: 'up' }, T(20), { check: 5 }).actions, [])
  assert.deepEqual(types(decide(s, { email: 'up' }, T(25), { check: 6 })), ['monitoring'])
})

test('a content hold does not end on a check read again, only on a fresh one', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: null, lastResolved: null, held: { since: T(0) }, check: 5 } }
  const later = T(CONTENT_HOLD_MIN + 5)
  const again = decide(s, { email: 'down' }, later, { check: 5, content: { email: true } })
  assert.deepEqual(types(again), [])
  assert.ok(again.state.email.held)
  assert.deepEqual(types(decide(again.state, { email: 'down' }, later, { check: 6, content: { email: true } })), ['open'])
})

test('a failed open is retried on the same check, also after a hard failure ended a hold', () => {
  const before = { email: { down: 1, up: 0, component: 'operational', incident: null, lastResolved: null, held: { since: T(0) }, check: 5 } }
  const tried = decide(before, { email: 'down' }, T(10), { check: 6 })
  assert.deepEqual(types(tried), ['open'])
  const kept = { email: undoAction(before.email, tried.state.email, T(10)) }
  assert.deepEqual(types(decide(kept, { email: 'down' }, T(11), { check: 6 })), ['open'])
  // without a failed action, the same check stays quiet
  assert.deepEqual(types(decide(tried.state, { email: 'down' }, T(11), { check: 6 })), [])
})

test('a pinned sync reads the verdict each check wrote, not a summary that lags behind it', () => {
  const components = { website: 'c1', email: 'c2', unmapped: '' }
  const files = {
    'history/summary.json': JSON.stringify([{ slug: 'website', status: 'down' }]),
    'history/website.yml': 'url: https://example.test/\nstatus: up\ncode: 200\n',
    'history/email.yml': 'url: https://example.test/mail\nstatus: down\ncode: 0\n',
    '.upptimerc.yml': 'sites:\n  - name: Website\n    slug: website\n  - name: Email\n    slug: email\n',
  }
  const read = (f) => files[f] ?? null
  assert.deepEqual(verdicts({ own: true, read, components }), { website: 'up', email: 'down' })
  assert.deepEqual(verdicts({ read, components }), { website: 'down' })
  assert.throws(() => verdicts({ own: true, components, read: (f) => (f.startsWith('history/') && f.endsWith('.yml') ? 'url: x\n' : files[f]) }), /names no status/)
})

// ---- round 4 of the port's review (17.12.2026) ----------------------------------------------------------------

test('R4-1 a retry is void once someone posted on the incident by hand, even with the status unchanged', () => {
  const before = { email: { down: 0, up: 2, component: 'operational', incident: { id: 'x', status: 'monitoring', kind: 'down', lastPostAt: T(10) }, lastResolved: null, check: 5 } }
  const tried = decide(before, { email: 'up' }, T(20), { check: 6 })
  assert.deepEqual(types(tried), ['resolve'])
  const kept = { email: undoAction(before.email, tried.state.email, T(20)) }
  // nobody touched it: the same check resolves again
  assert.deepEqual(types(decide(structuredClone(kept), { email: 'up' }, T(21), { check: 6 })), ['resolve'])
  // a monitoring update posted by hand since (reconciled: lastPostAt moves, the status stays)
  kept.email.incident.lastPostAt = T(20.5)
  assert.deepEqual(decide(kept, { email: 'up' }, T(21), { check: 6 }).actions, [])
})

test('R4-2 a failed reopen is keyed on the resolution it reopens; a new resolution voids it', () => {
  const before = resolvedAt(0)
  const tried = decide(before, { email: 'down' }, T(5), { check: 6 })
  assert.deepEqual(types(tried), ['reopen'])
  const kept = { email: undoAction(before.email, tried.state.email, T(5)) }
  assert.ok(kept.email.retry.incident, 'the retry names the resolution')
  assert.deepEqual(types(decide(structuredClone(kept), { email: 'down' }, T(6), { check: 6 })), ['reopen'])
  // reopened and resolved again by hand in between: reconciled into a new resolution
  kept.email.lastResolved = { id: 'x', at: T(5.5) }
  assert.deepEqual(decide(kept, { email: 'down' }, T(6), { check: 6 }).actions, [])
})

test('R4-2 a reopen is retried only while Statuspage still shows the incident resolved and untouched since', () => {
  const retry = { at: T(5), check: 6, incident: 'r:x:' + T(0) }
  const resolved = { status: 'resolved', resolved_at: T(0), incident_updates: [{ created_at: T(0) }] }
  assert.equal(reopenRetryHolds(retry, resolved), true)
  assert.equal(reopenRetryHolds(retry, { ...resolved, status: 'investigating' }), false)
  assert.equal(reopenRetryHolds(retry, { ...resolved, resolved_at: T(5.5) }), false)
  assert.equal(reopenRetryHolds(retry, { ...resolved, incident_updates: [{ created_at: T(6) }] }), false)
  assert.equal(reopenRetryHolds(retry, null), false)
})

test('R4-3 a pinned sync counts only probes that .upptimerc.yml still lists', () => {
  const components = { website: 'c1', signin: 'c2' }
  const files = {
    '.upptimerc.yml': '# comment\nsites:\n  # one site\n  - name: Website\n    slug: website\n    headers:\n      - "x: y"\n\nskipDescriptionUpdate: true\n',
    'history/website.yml': 'status: up\n',
    'history/signin.yml': 'status: down\n', // the retired probe's last result
  }
  assert.deepEqual(verdicts({ own: true, components, read: (f) => files[f] ?? null }), { website: 'up' })
  assert.deepEqual([...probeSlugs('sites:\n  - name: Client portal\n  - name: "Sign-in" # x\n    slug: "signin"\n')], ['client-portal', 'signin'])
  assert.throws(() => verdicts({ own: true, components, read: (f) => (f === '.upptimerc.yml' ? null : files[f]) }), /upptimerc.yml is missing/)
})

// ---- round 5 of the port's review (17.12.2026) ----------------------------------------------------------------

test('R5-1 a probe counts only when .upptimerc.yml lists it now and at the pinned check', () => {
  const components = { website: 'c1', signin: 'c2' }
  const both = 'sites:\n  - name: Website\n    slug: website\n  - name: Sign-in\n    slug: signin\n'
  const files = {
    '.upptimerc.yml': both, // restored since
    'pinned.yml': 'sites:\n  - name: Website\n    slug: website\n', // retired at the check
    'history/website.yml': 'status: up\n',
    'history/signin.yml': 'status: down\n', // its result from before it was retired
  }
  const read = (f) => files[f] ?? null
  assert.deepEqual(verdicts({ own: true, components, read, pinned: 'pinned.yml' }), { website: 'up' })
  assert.deepEqual(verdicts({ own: true, components, read, pinned: undefined }), { website: 'up', signin: 'down' })
  assert.throws(() => verdicts({ own: true, components, read, pinned: 'gone.yml' }), /gone.yml is missing/)
})

test('R5-2 a failed plain open is retried whatever happened to an old resolution', () => {
  const before = resolvedAt(0)
  const tried = decide(before, { email: 'down' }, T(REOPEN_WINDOW_MIN + 30), { check: 6 })
  assert.deepEqual(types(tried), ['open'])
  const kept = { email: undoAction(before.email, tried.state.email, T(REOPEN_WINDOW_MIN + 30)) }
  assert.equal(kept.email.retry.reopen, undefined)
  assert.equal(kept.email.retry.incident, null) // keyed on no old resolution, so the sync reads none
  assert.deepEqual(types(decide(kept, { email: 'down' }, T(REOPEN_WINDOW_MIN + 32), { check: 6 })), ['open'])
  // a failed reopen is marked as one
  const reopened = decide(before, { email: 'down' }, T(5), { check: 6 })
  assert.equal(undoAction(before.email, reopened.state.email, T(5)).retry.reopen, true)
})

test('R5-3 a colour change after a long silence rides on the "still working on it" post', () => {
  const s = { email: { down: 3, up: 0, component: 'degraded_performance', incident: { id: 'x', status: 'investigating', kind: 'degraded', lastPostAt: T(0) }, lastResolved: null, check: 5 } }
  const r = decide(s, { email: 'down' }, T(70), { check: 6 })
  assert.deepEqual(r.actions.map((a) => [a.type, a.component]), [['still', 'major_outage']])
})

test('R5-4 a sites list that starts at column 0 is read too', () => {
  const yml = 'owner: x\nsites:\n- name: Website\n  slug: website\n  headers:\n    - "x: y"\n- name: Client portal\n# done\nskipTopicsUpdate: true\n'
  assert.deepEqual([...probeSlugs(yml)], ['website', 'client-portal'])
})

// ---- round 6 of the port's review (17.12.2026) ----------------------------------------------------------------

test('R6-1 a probe counts only when every pinned configuration lists it, including the one its run checked out', () => {
  const components = { website: 'c1', signin: 'c2' }
  const both = 'sites:\n  - name: Website\n    slug: website\n  - name: Sign-in\n    slug: signin\n'
  const files = { '.upptimerc.yml': both, 'end.yml': both, 'start.yml': 'sites:\n  - name: Website\n    slug: website\n', 'history/website.yml': 'status: up\n', 'history/signin.yml': 'status: down\n' }
  const read = (f) => files[f] ?? null
  assert.deepEqual(verdicts({ own: true, components, read, pinned: ['end.yml', 'start.yml'] }), { website: 'up' })
  assert.deepEqual(verdicts({ own: true, components, read, pinned: ['end.yml', undefined] }), { website: 'up', signin: 'down' })
})

test('R6-2 a site entry whose "-" stands alone on its line is read', () => {
  assert.deepEqual([...probeSlugs('sites:\n  -\n    name: Website\n    slug: website\n  -\n    name: Sign-in\n    slug: signin\n')], ['website', 'signin'])
  assert.deepEqual([...probeSlugs('sites:\n-\n  name: Website\n  slug: website\n')], ['website'])
})

test('R6-3 a postmortem published after a failed reopen voids its retry', () => {
  const retry = { at: T(5), check: 6, incident: 'r:x:' + T(0), reopen: true }
  const pm = { status: 'postmortem', resolved_at: T(0), incident_updates: [{ created_at: T(0) }], postmortem_published_at: T(4) }
  assert.equal(reopenRetryHolds(retry, pm), true)
  assert.equal(reopenRetryHolds(retry, { ...pm, postmortem_published_at: T(6) }), false)
  assert.equal(reopenRetryHolds(retry, { ...pm, postmortem_body_last_updated_at: T(6) }), false)
})

test('R6-4 the latest incident update is found by time, whatever offset Statuspage writes', () => {
  const inc = { incident_updates: [{ created_at: '2026-12-17T07:10:00Z' }, { created_at: '2026-12-17T02:21:00-05:00' }] }
  assert.equal(latestPost(inc), '2026-12-17T07:21:00.000Z')
  assert.equal(latestPost({}), '')
})
