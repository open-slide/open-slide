---
'@open-slide/core': patch
---

Return 413 instead of resetting the connection when an asset upload without a Content-Length goes over the size limit.
