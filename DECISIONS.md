# Decisions

## 2026-12-16 Reviews post as a postmortem; optional incident input
Chosen: port status-predivo's post-update.mjs (a review is PUT /postmortem plus publish, no email) and add an optional "incident" input, so an older closed incident can be reviewed when a newer one closed first.
Alternatives: pick the oldest incident without a review automatically (the script would have to read the public feed); leave older incidents to manual postmortems.
Whose: technical, settled.
