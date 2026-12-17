# Decisions

## 2026-12-16 Reviews post as a postmortem; optional incident input
Chosen: port status-predivo's post-update.mjs (a review is PUT /postmortem plus publish, no email) and add an optional "incident" input, so an older closed incident can be reviewed when a newer one closed first.
Alternatives: pick the oldest incident without a review automatically (the script would have to read the public feed); leave older incidents to manual postmortems.
Whose: technical, settled.

## 2026-12-13 - one Uptime result counts once

- Chosen: a check is the first attempt of an Uptime CI run that succeeded, marked by the end of its last step (runner clock, the clock of Upptime's commits); every sync compares the recent runs and the triggering one by that end, reads history/ as of it and counts it once (scripts/last-check.mjs).
- Alternatives, rejected in review: the run id or GitHub's listing order as the order of checks (that is creation order); GitHub's run end time (a faster runner clock could cut off the run's last commits); the latest attempt of a run (a re-run changes it between syncs); counting only the sync Uptime CI triggers, with a safety net (a delayed sync reads the next run's result); a minimum time between counts (runs are 7-10 minutes apart, too close to tell apart).
- Accepted: a re-run of an Uptime CI run is never a check of its own; the next scheduled check, minutes later, is.
- Known and unchanged: a sync reads only the latest finished check, as before; if two finish before a sync starts, the older one is not counted and an incident opens or closes one check later.
- Not changed: a check that times out takes 5 minutes per service, so one Uptime run of a full outage lasts about 20 minutes.
- Accepted limit: if the last 50 pages of Uptime CI runs (more than 400 runs in a row) hold no successful check, the sync stops with an error instead of acting on unconfirmed results. A fallback that kept acting without a check drew new review findings on each attempt and was removed.

## 2026-12-17 - port of status-predivo#100, unchanged
- Chosen: copy status-predivo's merged 13.12 code ("one check counts once") as it is, because the same double count opened a false incident here on 17.12 (rsyydy1nrxlg).
- Alternatives: the larger "every check in order" design (pull requests status-mitchind#32, status-predivo#174, status-leaderanswers#27). Thirteen review rounds kept finding new cases in it, so it is set aside for a simpler later design.
- Whose: technical, settled.
