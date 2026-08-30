---
name: Crime data sources on Render
description: Production source policy for current Policía Nacional crime data and the large AICRI workbook constraint.
---

Use the public SIEDCO Qlik application as the primary source for current crime totals through small aggregated queries. Avoid loading the full AICRI workbook in production; retain existing database data if SIEDCO is temporarily unavailable.

**Why:** Loading the full AICRI workbook into memory caused the Render API service to restart, while the direct SIEDCO query returned current data, including the partial current month, without a large in-memory import.

**How to apply:** Keep historical database rows intact, replace only the current year after a successful SIEDCO aggregation, and use the workbook only as an emergency fallback if that policy is intentionally reintroduced.