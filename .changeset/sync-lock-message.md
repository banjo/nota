---
"@nota/desktop": patch
---

`nota sync` says who holds the vault when it is already being synced. When the Nota app (or `nota sync --watch`) is syncing in the background, the message tells you there is nothing to run and points to `nota sync status`, instead of reading like a failure.
