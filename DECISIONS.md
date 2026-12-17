# Decisions

## 2026-12-16 Reviews post as a postmortem; optional incident input
Chosen: port status-predivo's post-update.mjs (a review is PUT /postmortem plus publish, no email) and add an optional "incident" input, so an older closed incident can be reviewed when a newer one closed first.
Alternatives: pick the oldest incident without a review automatically (the script would have to read the public feed); leave older incidents to manual postmortems.
Whose: technical, settled.

## 2026-12-17 One check counts once: status-predivo's fix of 13.12 ported unchanged
Chosen: copy status-predivo's "one check counts once" (#100) as it is: scripts/last-check.mjs, the two workflow steps that pin history/ to the end of the last finished Uptime CI check, decide() with opts.check and undoAction(), and both tests. On 17.12 the hourly safety-net sync read the one failed check of 07:26 a second time, and incident rsyydy1nrxlg opened on a single blip. The page-specific line (status.mitchind.ch) is kept.
Alternatives: a smaller mitchind-only variant keyed on the Uptime CI run id (written first, then dropped: a second design of the same rule breaks "copied code, one behaviour everywhere" and lacks predivo's pinning of history/ and its migration of records written before the rule).
Whose: technical, settled.

## 2026-12-17 No customer text for incident rsyydy1nrxlg from the session that fixed it
Chosen: the session that found the cause posted nothing to the public page, because it may not publish outside the company. The incident closes by itself (layer A), and the look-back is left to the pending-review row.
Alternatives: post «Fehlalarm» (rejected: GitHub's runner really got no answer for 5 minutes, and nothing shows that visitors reached the site then, so "no outage" cannot be claimed).
Whose: technical, settled.
