#!/usr/bin/env node
// WHICH CHECK DO THE VERDICTS COME FROM (13.12.2026). A check is the FIRST attempt of an Uptime CI run that
// succeeded, marked by the end of its last step. Only first attempts are read because they never change: a
// re-run changes what GitHub lists for a run, and two syncs would then disagree. Step times come from the
// runner's clock, like Upptime's commit times; GitHub's own run times do not, and could cut off a run's last
// commits. The recent runs are compared by when they ENDED, since GitHub lists them by when they were created.
//
//   node scripts/last-check.mjs   writes end=<ISO> and at=<epoch seconds> to GITHUB_OUTPUT
import fs from 'fs'
import { pathToFileURL } from 'url'

export const RECENT = 8
// how far back to look when the recent runs all failed: 50 pages are well over a day of checks
export const PAGES = 50

/** Pure: when the check of this first attempt ended (epoch seconds), or 0 if it did not succeed. */
export function checkEnd(jobs) {
  const ends = (jobs || []).filter((j) => j.conclusion === 'success')
    .flatMap((j) => (j.steps || []).map((s) => Date.parse(s.completed_at) || 0))
  return Math.floor(Math.max(0, ...ends) / 1000)
}

/**
 * @param {(path: string) => Promise<object>} get  GitHub API, relative to the repository
 * @param {string} [trigger]  id of the Uptime CI run that started this sync; the list may not show it yet
 * @param {object} [info]  receives sha: the commit the check's run checked out (the configuration it checked)
 */
export async function lastCheck(get, trigger, info = {}) {
  const shas = new Map() // check end -> the commit its run checked out
  const latestEnd = async (ids) => Math.max(0, ...await Promise.all(ids.map(async (id) => {
    const { jobs } = await get(`/actions/runs/${id}/attempts/1/jobs`)
    const end = checkEnd(jobs)
    if (end) shas.set(end, (jobs || []).find((j) => j.head_sha)?.head_sha || '')
    return end
  })))
  // No status filter: GitHub filters by the latest attempt. After a long run of failed checks the recent page holds
  // no success, so older pages are read until one does: the hourly sync can still post "still working on it" and
  // retry a failed action. One page beyond that one is read too: pages are in creation order, so a check that
  // ended later can sit just past the boundary.
  let listed = 0
  let oldest = Infinity // creation time of the oldest run the search read
  for (let page = 1; page <= PAGES; page++) {
    const { workflow_runs: runs } = await get(`/actions/workflows/uptime.yml/runs?branch=master&per_page=${RECENT}&page=${page}`)
    for (const r of runs) oldest = Math.min(oldest, Date.parse(r.created_at) || Infinity)
    const found = listed
    // a run that was never re-run and did not succeed needs no look at its jobs (API allowance in a long outage)
    listed = Math.max(listed, await latestEnd(runs.filter((r) => r.run_attempt > 1 || r.conclusion === 'success').map((r) => String(r.id))))
    if (found || !runs.length) break
  }
  // the triggering run is compared with what the list holds; an old one never stands in for it
  let triggered = trigger ? await latestEnd([String(trigger)]) : 0
  // When the search found no check, a trigger counts only if it was created after the oldest run the search read:
  // an old re-run is not allowed to reach past the PAGES limit (17.12.2026, review of the port)
  if (triggered && !listed && oldest < Infinity) {
    const created = Date.parse((await get(`/actions/runs/${trigger}/attempts/1`)).created_at)
    if (!(created >= oldest)) triggered = 0
  }
  const end = Math.max(listed, triggered)
  if (!end) throw new Error('no successful Uptime CI check found')
  info.sha = shas.get(end) || ''
  return end
}

async function get(path) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
  })
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${path}`)
  return res.json()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const info = {}
  const at = await lastCheck(get, process.env.TRIGGER, info)
  const out = `end=${new Date(at * 1000).toISOString()}\nat=${at}\nsha=${info.sha}\n`
  console.log(out.trim())
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, out)
}
