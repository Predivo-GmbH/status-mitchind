import test from 'node:test'
import assert from 'node:assert/strict'
import { lastCheck, checkEnd, RECENT } from '../scripts/last-check.mjs'

const job = (time, conclusion = 'success') => ({ conclusion, steps: [{ completed_at: `2026-12-13T${time}Z` }, { completed_at: null }] })
const at = (time) => Date.parse(`2026-12-13T${time}Z`) / 1000

// listed: run ids as GitHub lists them (newest created first); attempts: the first-attempt jobs of each
const api = (listed, attempts) => async (path) => {
  if (path.includes('/workflows/')) {
    const page = Number(path.match(/&page=(\d+)/)[1])
    return { workflow_runs: listed.slice((page - 1) * RECENT, page * RECENT).map((id) => ({ id, run_attempt: 1, conclusion: attempts[id]?.[0]?.conclusion ?? null })) }
  }
  return { jobs: attempts[path.match(/runs\/(\d+)\/attempts\/1\/jobs/)[1]] }
}

test('the check that ended last counts, not the one created last', async () => {
  const get = api([2, 1], { 1: [job('09:10:00')], 2: [job('09:05:00')] })
  assert.equal(await lastCheck(get), at('09:10:00'))
})

test('every sync of one check gets the same mark, with or without the triggering run', async () => {
  const get = api([1], { 1: [job('09:00:00')] })
  assert.equal(await lastCheck(get, '1'), await lastCheck(get))
})

test('the triggering run counts even before the list shows it', async () => {
  const get = api([1], { 1: [job('09:00:00')], 2: [job('09:05:00')] })
  assert.equal(await lastCheck(get, '2'), at('09:05:00'))
})

test('a first attempt that failed or is still running is no check', async () => {
  const get = api([3, 2, 1], { 1: [job('09:00:00')], 2: [job('09:05:00', 'failure')], 3: [] })
  assert.equal(await lastCheck(get, '2'), at('09:00:00'))
  assert.equal(checkEnd([job('09:05:00', null)]), 0)
})

test('after many failed checks the last successful one is still found, and an old trigger does not hide it', async () => {
  const failed = Array.from({ length: RECENT }, (_, i) => 10 + i)
  const attempts = { 1: [job('07:00:00')], 2: [job('08:00:00')] }
  for (const id of failed) attempts[id] = [job('09:00:00', 'failure')]
  const get = api([...failed, 2, 1], attempts)
  assert.equal(await lastCheck(get), at('08:00:00'))
  assert.equal(await lastCheck(get, '1'), at('08:00:00'))
})

test('a check that ended later is found just past a page boundary', async () => {
  const failed = Array.from({ length: RECENT - 1 }, (_, i) => 10 + i)
  const attempts = { 1: [job('09:10:00')], 2: [job('09:05:00')] }
  for (const id of failed) attempts[id] = [job('09:00:00', 'failure')]
  assert.equal(await lastCheck(api([...failed, 2, 1], attempts)), at('09:10:00'))
})

test('a re-run run is judged by its first attempt, whatever the list says now', async () => {
  const get = async (path) => (path.includes('/workflows/')
    ? { workflow_runs: path.endsWith('page=1') ? [{ id: 1, run_attempt: 2, conclusion: 'failure' }] : [] }
    : { jobs: [job('09:00:00')] })
  assert.equal(await lastCheck(get), at('09:00:00'))
})

test('no successful check stops the sync', async () => {
  await assert.rejects(lastCheck(api([1], { 1: [job('09:00:00', 'failure')] })), /no successful/)
})

test('R4-4 when the search found no check, an old re-run trigger does not reach past the page limit', async () => {
  const created = (id) => '2026-12-13T' + String(id % 24).padStart(2, '0') + ':00:00Z'
  const get = (listed, ok) => async (path) => {
    if (path.includes('/workflows/')) {
      const page = Number(path.match(/&page=(\d+)/)[1])
      return { workflow_runs: listed.slice((page - 1) * RECENT, page * RECENT).map((id) => ({ id, run_attempt: 1, conclusion: 'failure', created_at: created(id) })) }
    }
    if (path.endsWith('/attempts/1')) return { created_at: created(Number(path.match(/runs\/(\d+)/)[1])) }
    const id = Number(path.match(/runs\/(\d+)\/attempts\/1\/jobs/)[1])
    return { jobs: [job('09:00:00', ok.includes(id) ? 'success' : 'failure')] }
  }
  const failed = [20, 19, 18]
  await assert.rejects(lastCheck(get(failed, [1]), '1'), /no successful/) // created before every run the search read
  assert.equal(await lastCheck(get(failed, [21]), '21'), at('09:00:00')) // newer than the list: the list lags
})

test('R6-5 the check names the commit its run checked out', async () => {
  const get = async (path) => (path.includes('/workflows/')
    ? { workflow_runs: path.endsWith('page=1') ? [{ id: 2, run_attempt: 1, conclusion: 'success' }, { id: 1, run_attempt: 1, conclusion: 'success' }] : [] }
    : { jobs: [{ ...job(path.includes('/runs/2/') ? '09:05:00' : '09:10:00'), head_sha: path.includes('/runs/2/') ? 'b' : 'a' }] })
  const info = {}
  assert.equal(await lastCheck(get, undefined, info), at('09:10:00'))
  assert.equal(info.sha, 'a')
})
