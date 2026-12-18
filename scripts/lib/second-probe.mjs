// THE SECOND PROBE (18.12.2026). Upptime checks from one GitHub runner. On 17 and 18.12.2026 runners in some
// networks (e.g. AWS us-west-2) got no answer at all from our web host (HTTP 0, curl timeout on every attempt)
// while runners elsewhere and predivo.ch on the same server answered normally: three public «Website nicht
// erreichbar» incidents on 18.12 alone, each emailed to subscribers and each corrected by hand as a false alarm.
// So a failure in which the site gave NO answer is asked again from the runner of the sync job, a separate
// machine. If that probe gets the site's normal answer, the failure was the first runner's route, not the site,
// and it does not count towards an incident (decide.mjs, opts.unconfirmed). If it gets no normal answer either,
// the failure stands and counts as before, so a real outage still opens an incident.
// Only a no-answer failure is asked again: a site that answered with an error code did answer.

export const SECOND_PROBE_TIMEOUT_MS = 20000

/**
 * Pure: should this failure be asked again? Only a failing verdict of a service with a second probe configured
 * (statuspage.json `second_probe`) whose check recorded no HTTP answer (code 0 or none).
 */
export function wantsSecondProbe(slug, verdict, code, cfg) {
  return verdict !== 'up' && !!cfg?.second_probe?.[slug]?.url && !(Number(code) > 0)
}

/**
 * Ask the service once from this runner. true = it gave its normal answer (one of `codes`, default 200, with
 * `text` in the body when one is set); false = anything else, including no answer within the time limit.
 * Never throws: a probe that cannot run confirms the failure, so the first verdict stands.
 */
export async function secondProbe(probe, { fetchImpl = fetch, timeoutMs = SECOND_PROBE_TIMEOUT_MS } = {}) {
  try {
    const r = await fetchImpl(probe.url, {
      signal: AbortSignal.timeout(timeoutMs), redirect: 'follow',
      headers: { 'User-Agent': 'Predivo-GmbH status second probe', 'Cache-Control': 'no-cache' },
    })
    const body = await r.text()
    const codes = Array.isArray(probe.codes) && probe.codes.length ? probe.codes.map(Number) : [200]
    return codes.includes(r.status) && (!probe.text || body.includes(probe.text))
  } catch {
    return false
  }
}
