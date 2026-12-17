// 17.12.2026, review of the port of status-predivo#100: a check read again starts nothing new, and a sync pinned
// to one check reads that check's own verdict.
import test from 'node:test'
import assert from 'node:assert/strict'
import { decide, CONTENT_HOLD_MIN } from '../scripts/lib/decide.mjs'
import { cfg, verdicts } from '../scripts/lib/io.mjs'

const T = (m) => new Date(Date.parse('2026-12-17T07:00:00Z') + m * 60000).toISOString()
const types = (r) => r.actions.map((a) => a.type).filter((t) => t !== 'component')

test('a check read again does not reopen an incident resolved after it', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: null, lastResolved: { id: 'x', at: T(10) }, check: 5 } }
  const again = decide(s, { email: 'down' }, T(20), { check: 5 })
  assert.deepEqual(again.actions, [])
  assert.deepEqual(types(decide(again.state, { email: 'down' }, T(25), { check: 6 })), ['reopen'])
})

test('a check read again does not pull an incident back out of monitoring, nor turn it red', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: { id: 'x', status: 'monitoring', kind: 'down', lastPostAt: T(10) }, lastResolved: null, check: 5 } }
  const again = decide(s, { email: 'down' }, T(20), { check: 5 })
  assert.deepEqual(again.actions, [])
  assert.equal(again.state.email.component, 'operational')
  assert.deepEqual(types(decide(again.state, { email: 'down' }, T(25), { check: 6 })), ['relapse'])
})

test('a content hold does not end on a check read again, only on a fresh one', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: null, lastResolved: null, held: { since: T(0) }, check: 5 } }
  const later = T(CONTENT_HOLD_MIN + 5)
  const again = decide(s, { email: 'down' }, later, { check: 5, content: { email: true } })
  assert.deepEqual(types(again), [])
  assert.ok(again.state.email.held)
  assert.deepEqual(types(decide(again.state, { email: 'down' }, later, { check: 6, content: { email: true } })), ['open'])
})

test('a failed plain open is still retried on the same check', () => {
  const s = { email: { down: 2, up: 0, component: 'operational', incident: null, lastResolved: null, check: 5 } }
  assert.deepEqual(types(decide(s, { email: 'down' }, T(20), { check: 5 })), ['open'])
})

test('a pinned sync reads the verdict the check wrote, not a summary that lags behind it', () => {
  const slug = Object.keys(cfg.components).find((k) => cfg.components[k])
  if (!slug) return // no component is mapped in this repository yet
  const files = {
    'history/summary.json': JSON.stringify([{ slug, status: 'down' }]),
    [`history/${slug}.yml`]: 'url: https://example.test/\nstatus: up\ncode: 200\n',
  }
  const read = (f) => files[f]
  assert.equal(verdicts({ own: true, read })[slug], 'up')
  assert.equal(verdicts({ read })[slug], 'down')
  assert.throws(() => verdicts({ own: true, read: (f) => (f.endsWith('.yml') ? 'url: x\n' : files[f]) }), /names no status/)
})
