# Manual Search index

Run `python manage.py migrate` to enable the SQLite FTS5 trigram candidate index.
Migration `manuals.0046` builds it from the already extracted page text for ZIP,
standalone, common, and OTHER manuals. No PDF re-upload or extraction is needed.
New uploads, replacements, and deletions update the index automatically.

Back up the SQLite database before deploying. Schedule the first migration for a
quiet period and allow additional disk space for the index and SQLite journal:
the initial build reads all existing page text and writes a new index.

Manual Search uses FTS candidates for broad searches and continues to apply
the original text and regex filters afterward. When both an aircraft and one
or more of its manuals are selected, it uses the original lookup directly.
Unsupported terms and SQLite builds without FTS5/trigram support also use the
original lookup. If a deployment needs to disable FTS lookups, set
`DJANGO_MANUAL_SEARCH_FTS_ENABLED=false` and restart the app. This leaves the
index in place and synchronized.
