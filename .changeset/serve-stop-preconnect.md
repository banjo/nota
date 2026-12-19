---
"@nota/desktop": patch
---

Fix: `nota serve` stops within a moment again when a browser holds an unused preconnected connection, instead of waiting out the whole grace period and exiting with "context deadline exceeded".
