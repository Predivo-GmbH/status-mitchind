// The two outside things the self-healing status page talks to, shared by incident-sync.mjs (layer A)
// and post-update.mjs (layers B and C): the Statuspage API and the incident state on the
// incident-state branch (GitHub contents API, sha-checked so two runs never overwrite each other).
import fs from 'fs'

export const cfg = JSON.parse(fs.readFileSync('statuspage.json', 'utf8'))

export async function sp(method, path, body) {
  const r = await fetch(`https://api.statuspage.io/v1/pages/${cfg.page_id}${path}`, {
    method, headers: { Authorization: `OAuth ${process.env.STATUSPAGE_API_KEY}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  })
  await new Promise((res) => setTimeout(res, 1100)) // Statuspage allows about one request per second
  if (!r.ok) throw new Error(`Statuspage ${method} ${path} -> HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.status === 204 ? null : r.json()
}

const REPO = process.env.GITHUB_REPOSITORY || 'Predivo-GmbH/status-mitchind'
const BRANCH = 'incident-state'
const FILE = 'incidents-state.json'
async function gh(method, path, body) {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method, headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, j: r.status === 204 ? null : await r.json().catch(() => null) }
}

export async function loadState() {
  if (!process.env.GITHUB_TOKEN) return { state: {}, sha: null }
  const r = await gh('GET', `/contents/${FILE}?ref=${BRANCH}`)
  if (r.status === 404) {
    const branch = await gh('GET', `/branches/${BRANCH}`)
    if (branch.status === 404) {
      const head = await gh('GET', '/git/ref/heads/master')
      const made = await gh('POST', '/git/refs', { ref: `refs/heads/${BRANCH}`, sha: head.j.object.sha })
      if (made.status !== 201) throw new Error(`could not create branch ${BRANCH}: HTTP ${made.status}`)
    }
    return { state: {}, sha: null }
  }
  if (r.status !== 200) throw new Error(`could not read ${FILE}: HTTP ${r.status}`)
  return { state: JSON.parse(Buffer.from(r.j.content, 'base64').toString('utf8')), sha: r.j.sha }
}

export async function saveState(state, sha) {
  const body = { message: `incident state ${new Date().toISOString()}`, branch: BRANCH, content: Buffer.from(JSON.stringify(state, null, 2) + '\n').toString('base64') }
  if (sha) body.sha = sha
  const r = await gh('PUT', `/contents/${FILE}`, body)
  // 409/422 = another run wrote first; failing loudly is right - the next run starts from its state
  if (r.status !== 200 && r.status !== 201) throw new Error(`could not save ${FILE}: HTTP ${r.status} ${JSON.stringify(r.j).slice(0, 160)}`)
}

/**
 * Upptime's latest verdict per mapped service: { slug: 'up' | 'down' | 'degraded' }
 * own: true (a sync pinned to one check, CHECK_AT): each verdict comes from history/<slug>.yml, which the check
 * commits itself together with its code. summary.json follows seconds later, so at the pinned commit it can still
 * hold the previous result (17.12: "Website is down" at 07:26:21, the summary at 07:26:27). post-update.mjs reads
 * master unpinned and keeps the summary.
 */
export function verdicts({ own = false, read = readOrNull, components = cfg.components, pinned = [process.env.CHECK_RC, process.env.CHECK_RC_START] } = {}) {
  if (!own) {
    const text = read('history/summary.json')
    if (text === null) throw new Error('history/summary.json is missing')
    const summary = JSON.parse(text)
    return Object.fromEntries(summary.filter((s) => components[s.slug]).map((s) => [s.slug, s.status]))
  }
  // every mapped service, from its own file; a service with no file yet has had no check. Only probes that
  // .upptimerc.yml lists both now and at the pinned check (CHECK_RC, the workflow's copy of that revision's file):
  // a retired probe's old history/<slug>.yml stays behind and is no result, also after the probe is restored.
  const listed = (f) => {
    const rc = read(f)
    if (rc === null) throw new Error(`${f} is missing`)
    return probeSlugs(rc)
  }
  // CHECK_RC_START: the same file as the check's own run checked it out (its head_sha)
  const lists = ['.upptimerc.yml', ...[].concat(pinned || []).filter(Boolean)].map(listed)
  return Object.fromEntries(Object.keys(components).filter((slug) => components[slug] && lists.every((l) => l.has(slug))).flatMap((slug) => {
    const yml = read(`history/${slug}.yml`)
    if (yml === null) return []
    const status = (yml.match(/^status:\s*(\w+)/m) || [])[1]
    if (!status) throw new Error(`history/${slug}.yml names no status`)
    return [[slug, status]]
  }))
}

/**
 * Pure: the slugs of the probes under `sites:` in .upptimerc.yml. Each entry's own `slug:`, or else Upptime's
 * slug of its name (lower case, words joined by "-").
 */
export function probeSlugs(yml) {
  const lines = yml.split(/\r?\n/)
  const start = lines.findIndex((l) => /^sites:\s*(#.*)?$/.test(l))
  if (start < 0) return new Set()
  const block = []
  // the list may be indented or start at column 0 ("- name: ..."), which YAML allows for a sequence under a key
  for (const l of lines.slice(start + 1)) { if (/^\S/.test(l) && !/^(#|-(\s|$))/.test(l)) break; block.push(l) }
  // an entry starts with "- name: ..." or with a "-" alone on its line
  const indent = (block.find((l) => /^\s*-(\s|$)/.test(l)) || '').match(/^\s*/)[0]
  const entries = block.join('\n').split(new RegExp(`^${indent}-(?:[ \\t]+|$)`, 'm')).slice(1)
  return new Set(entries.map((e) => {
    const unquote = (v) => v.trim().replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2')
    const slug = e.match(/^\s*slug:(.*)$/m)
    if (slug) return unquote(slug[1])
    const name = unquote((e.match(/^\s*name:(.*)$/m) || [])[1] || '')
    return name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z\d]+/g, '-').replace(/^-+|-+$/g, '')
  }).filter(Boolean))
}

/** the file's text, or null when it does not exist; any other read failure is an error */
function readOrNull(f) {
  try { return fs.readFileSync(f, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e }
}
