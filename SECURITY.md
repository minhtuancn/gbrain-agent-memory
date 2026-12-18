# Security policy

Report vulnerabilities privately using GitHub private vulnerability reporting if enabled. Do not include secrets or customer records in public issues. Public CI must use isolated hosted runners; do not execute untrusted contributions on internal infrastructure. No automatic permission escalation, cross-project writes, or credential reuse. This project is experimental.

Release gates: hosted CI runs unit suites, a heuristic public-content scan, a production dependency audit and PR dependency review. Install only artifacts whose SHA-256 matches the published `SHA256SUMS`; the installer rejects links, absolute or parent-relative paths and version mismatches.
