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

## 2026-12-17 - review of the port: a repeated check starts nothing new; a pinned sync reads the check's own file
- Chosen: a check read again (same mark) never reopens, relapses or ends a content hold. Those wait for a fresh check, minutes later. A failed plain open is still retried at once, and "still working on it" is still posted. With CHECK_AT set, each verdict comes from history/<slug>.yml, which the check commits itself; summary.json can still hold the previous result at the pinned commit.
- Alternatives: no actions at all on a repeated check (a failed open would then wait for the next check); retry every failed action on the same check (a check read again could undo an incident update made after it, or end a hold on the clock alone); remember which action failed (more state for the same result one check later).
- Accepted: a failed reopen or relapse is retried on the next fresh check, not on the same one. post-update.mjs reads master unpinned and keeps summary.json.
- Whose: technical, settled.

## 2026-12-17 - second review of the port: a check read again is quiet unless its action failed (replaces the entry above)
- Chosen: a check read again opens, reopens, relapses, recovers and recolours nothing; only "still working on it" is posted. When a public action failed, undoAction() marks the record (retry, with the time of the failed attempt), and the next read of the same check is judged in full, timed as that attempt, so a failed reopen stays a reopen. With CHECK_AT set, the services come from the configuration and each verdict from its own history/<slug>.yml; a service with no file yet has had no check.
- Alternatives: guard only the transitions a review named (each round named new ones); retry nothing on the same check (a failed open would wait minutes for the next check).
- Whose: technical, settled.
- Third review (same day): the retry mark carries its check and the incident's id and status. It counts only for that check and only while the incident is unchanged, so a fresh check is timed by itself and a resolution by hand in between is respected. Quiet reads neither start nor end a content hold. The pinned history/ is restored with --no-overlay, so a file that exists on master but not yet at that check is not read.

## 2026-12-17 - fourth review of the port: retry key, reopen check, retired probes, page limit
- Chosen: (1) the retry key of an open incident carries its lastPostAt as well as its id and status, so an update posted by hand since the failed attempt voids the retry. (2) With no open incident the key is the resolution the reopen targets (r:<id>:<at>), and before the sync judges anything it reads that incident on Statuspage: the retry holds only while it is still resolved and nothing was resolved again or posted on it after the failed attempt; an unreadable incident also voids it. (3) A pinned sync counts only services whose probe the checked-out .upptimerc.yml still lists (its slug, or Upptime's slug of the name); a retired probe's old history/<slug>.yml is no result. master's config is read, not the pinned one: a probe added since has no file at the check anyway, and the offline tests keep reading master's config. (4) When the runs search found no check, the trigger counts only if its run was created at or after the oldest run the search read, so an old re-run cannot reach past the 50-page limit.
- Alternatives: (2) adopt a reopened-by-hand incident into the record (more behaviour than the finding asked for); (3) restore .upptimerc.yml with history/ (would feed the pinned config to the offline tests too); (4) drop the trigger whenever the search found nothing (a lagging list would then stop the sync).
- Accepted: a failed reopen whose incident cannot be read on the next sync is not retried on that check; the next fresh check counts normally and reopens then.
- Whose: technical, settled.
- Fifth review (same day): (1) a probe counts only when .upptimerc.yml lists it both on master and at the pinned check; the workflow writes that revision's file to the runner's temp folder (CHECK_RC), so the offline tests keep master's file. (2) Only a failed reopen is keyed on, and checked against, the resolution it targets (retry.reopen); a failed plain open depends on no old incident. (3) A colour change due with "still working on it" rides on that post's PATCH instead of a separate component call, so a failed colour can never undo a post that went out. (4) probeSlugs() also reads a sites list that starts at column 0. Alternatives: a YAML parser (the repo has no dependencies and Upptime's files are this simple shape); tracking each action's success separately in undoAction (more state for the one combination that had two actions without an incident status).
