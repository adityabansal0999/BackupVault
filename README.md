# BackupVault

Automated MySQL backup verification and restore testing.

BackupVault creates compressed full logical backups, verifies archive integrity and tests recovery into a temporary database. A saved manifest provides the expected table names, row counts and MySQL table checksums. The CLI and web dashboard use shared Python services.

## Features

- Full backups through `mysqldump`, streamed directly into gzip files.
- Archive checks: file existence, size, complete gzip readability and SHA-256.
- Backup-specific table manifests and automated recovery testing.
- Manual recovery testing and date-based recovery into an existing empty database.
- Backend rejection of protected or populated recovery destinations.
- Scheduled backups, backup history and recorded operation outcomes.
- Four alert types: `BACKUP_FAILED`, `RESTORE_TEST_FAILED`, `NO_BACKUP_48H` and `STORAGE_HIGH`.
- CLI, FastAPI endpoints and a static HTML/CSS/JavaScript dashboard served by FastAPI.
- Legacy archives without manifests can be reported as `UNVERIFIED` after successful import, rather than being labeled corrupt solely because the baseline is missing.

## Architecture and data model

```text
Browser dashboard -> FastAPI routes -> shared Python services
Typer CLI --------------------------> shared Python services
APScheduler ------------------------> backup and alert services
Python services -> MySQL Connector -> metadata and validation queries
Python services -> mysqldump/mysql clients -> compressed export and recovery
Alert service -> SMTP server
```

The metadata database, `backupvault_meta`, has seven InnoDB tables:

| Table | Purpose |
|---|---|
| `backups` | Archive identity, size, hash and current status |
| `backup_table_manifests` | Expected tables, row counts and checksums |
| `backup_verifications` | Archive verification history |
| `restore_tests` | Recovery-test outcomes |
| `restores` | Import attempts and durations |
| `alert_log` | Alerts and SMTP submission status |
| `schedule_config` | Singleton schedule configuration |

`backup_id` links the event and manifest tables to `backups`. The manifest primary key is `(backup_id, table_name)`. `schedule_config` has no foreign-key link and uses `CHECK(id=1)`. Full definitions are in `sql/schema_metadata.sql`.

## Requirements

The documented demonstration used Windows 11, Python 3.13.7 and MySQL Server 8.0.45. The Python package versions in `requirements.txt` come from the supplied working-environment record. This is a dependency snapshot, not a fully locked transitive environment.

Install these prerequisites separately:

- Python with pip and virtual-environment support.
- MySQL Server 8.0 and MySQL Workbench or the MySQL client.
- The `mysql` and `mysqldump` executables, available on PATH.
- A local MySQL account with the permissions needed for source reads, metadata writes, dump operations and creating/importing/dropping temporary test databases. Use an isolated development instance. Do not expose a broadly privileged account through a public API.
- SMTP access and a test recipient to demonstrate email notifications. Without SMTP configuration, email delivery is not available.

The current API is intended for trusted local use. Bind it to localhost rather than exposing it to the internet.

## Setup in five steps

### 1. Obtain the code and create a Python environment

Download the source archive for the `v1.0-report` release, or clone the repository and check out that tag once published:

```powershell
git clone https://github.com/adityabansal0999/BackupVault.git
cd BackupVault
git checkout v1.0-report
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip check
mysql --version
mysqldump --version
```

Run subsequent commands from this repository root. Calling the environment's Python directly avoids changing PowerShell execution policy. If Python 3.13 is not registered with the Windows launcher, use the appropriate installed Python executable.

### 2. Configure local credentials

On a fresh installation:

```powershell
Copy-Item .env.example .env
```

Edit `.env` locally. Replace the MySQL username/password placeholders. Keep `DB_NAME=backupvault_meta` and `TARGET_DB_NAME=customer_db` for the supplied demonstration schema. Do not overwrite an existing configured `.env` when updating a working installation.

For SMTP, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL` and `ALERT_EMAIL`. Use the authentication mechanism required by your provider. For STARTTLS on port 587, use `SMTP_USE_TLS=true` and `SMTP_USE_SSL=false`. For implicit SSL on port 465, use the opposite combination. Do not enable both.

Never commit `.env`, real credentials or private backup archives. The existing `.gitignore` excludes secrets and generated backups while permitting `.env.example`.

### 3. Create the schema and optional synthetic dataset

**Fresh isolated installation only:** open and execute these files in MySQL Workbench, in order:

1. `sql/schema_metadata.sql`
2. `sql/schema_customer_db.sql`

Do not rerun the CREATE TABLE scripts against an existing working database. They are not a reset procedure. The metadata schema already inserts the initial schedule row. The current fresh schema already includes `UNVERIFIED`, so the historical migration is not needed for a fresh installation.

The customer schema creates tables but does not populate them. On a new, empty demonstration database, with the API, scheduler and other writers stopped, optionally run:

```powershell
.\.venv\Scripts\python.exe scripts\seed_demo.py --confirm-empty
```

This new helper creates 10,000 synthetic customers and 50,000 synthetic orders. It refuses a different source-database name and refuses nonempty source tables. It does not drop or truncate data. Its advisory lock coordinates other copies of the helper, not arbitrary database writers; keep other writers stopped. Insertion errors roll back the transactional inserts, although auto-increment counters may still advance.

This reproduces the dataset scale, not the exact historical contents, checksums, archive size or timings. Do not run it on the team's populated source database. The helper requires an end-to-end test on a fresh local instance before claiming independently verified installation.

Check the dataset in Workbench:

```sql
SELECT VERSION();
SELECT COUNT(*) AS customers FROM customer_db.customers;
SELECT COUNT(*) AS orders FROM customer_db.orders;
```

### 4. Run a CLI smoke test

```powershell
.\.venv\Scripts\python.exe cli\backup_vault_cli.py --help
.\.venv\Scripts\python.exe cli\backup_vault_cli.py backup --database customer_db
.\.venv\Scripts\python.exe cli\backup_vault_cli.py history --limit 5
```

Backup creation automatically runs a recovery test. Inspect both the backup status and the nested test result. A successful dump alone is not the same as a passing recovery test. The application removes its temporary test database after checking it.

To verify or test an existing archive, replace the placeholders with values returned by your run:

```powershell
.\.venv\Scripts\python.exe cli\backup_vault_cli.py verify BACKUP_ID
.\.venv\Scripts\python.exe cli\backup_vault_cli.py test --backup "EXACT_ARCHIVE_FILENAME.sql.gz"
```

These are command templates: `BACKUP_ID` must be an actual integer. The test command expects an archive filename, not an ID. No historical backup ID is guaranteed to exist on a fresh installation.

### 5. Start the API and dashboard

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

Open:

- Dashboard: http://127.0.0.1:8000/dashboard/
- API documentation: http://127.0.0.1:8000/docs

No Node.js, React build or separate frontend server is required. The API starts its scheduler automatically. Use one API process; do not also start `cli schedule` or multiple API workers. For the demonstration, avoid `--reload`, which can restart the scheduler. Startup can trigger a catch-up backup if the most recent successful backup is too old or missing.

## Normal recovery

The target database must already exist, be empty and not be a protected database. Create a separate, uniquely named empty target in Workbench; never empty a working database just to bypass a guard.

```powershell
.\.venv\Scripts\python.exe cli\backup_vault_cli.py restore --date YYYY-MM-DD --target YOUR_EMPTY_TARGET
```

Replace the date and target with actual values. The CLI selects the latest successful backup for that date and requests confirmation. Check the selected archive before confirming. Restoration into the configured source database, metadata database or MySQL system schemas is blocked.

## Inspecting results

```sql
SELECT backup_id, status, verification_status, restore_test_status,
       file_size_bytes, duration_seconds
FROM backupvault_meta.backups
ORDER BY backup_id DESC
LIMIT 5;

SELECT test_id, backup_id, row_count_original, row_count_restored,
       checksum_match, status,
       TIMESTAMPDIFF(SECOND, started_at, completed_at) AS test_elapsed_seconds
FROM backupvault_meta.restore_tests
ORDER BY test_id DESC
LIMIT 5;

SELECT alert_id, backup_id, alert_type, is_sent, created_at
FROM backupvault_meta.alert_log
ORDER BY alert_id DESC
LIMIT 5;
```

A complete recovery test compares table names, individual table row counts and table checksums against the saved manifest. Equal total row counts alone are insufficient. A `PASS` result records these checks; it is not a guarantee against all possible failure modes.

Normal restore duration includes archive verification and decompression/import and is stored in whole seconds using a monotonic timer. The restore-test timestamp interval covers the broader workflow, including preparation, comparisons and cleanup. Backup duration excludes the subsequent automatic restore test.

## Scheduling and alerts

Default configuration:

| Setting | Default |
|---|---|
| Backup cron | `0 2 * * *` |
| Scheduler timezone | `Asia/Kolkata` |
| Catch-up age | 24 hours |
| Alert monitor interval | 15 minutes |
| Missing-backup threshold | 48 hours |
| High-storage threshold | 90 percent |
| Storage-alert cooldown | 24 hours |

`RETENTION_DAYS=90` is a recorded setting, not an implemented automatic deletion policy. Local history is not automatically deleted by that setting. `schedule_config.is_enabled` is not fully enforced by the current scheduler. Change `.env` settings and restart the single API process when appropriate.

`is_sent` indicates successful submission to SMTP, not independent confirmation of inbox delivery. Confirm the received message when demonstrating email. Some historical alert examples were controlled simulations rather than real disk exhaustion or 48-hour outages.

## Design choices

- Shared services enforce the same core workflow for CLI and API callers.
- A five-connection metadata pool reduces repeated connection setup.
- SQL templates are cached in memory; this is not result caching.
- Streaming limits application buffering instead of loading the complete dump in memory.
- Indexed keys and timestamp filters support metadata access; actual access plans depend on the optimizer.
- Event history is separate from the latest-status fields stored on each backup.
- An advisory backup lock and scheduler concurrency settings help prevent overlapping backup work.

## Current scope

Full local snapshots are implemented. Incremental backups, binary-log point-in-time recovery, off-site copies and encryption are not implemented. Short local restore measurements are not end-to-end disaster-recovery RTO measurements. Backup frequency influences recovery-point freshness but is not proof of a measured or guaranteed RPO.

Manifest queries and the dump do not share one connection/snapshot, so concurrent-write consistency needs further work. UTC recording, crash reconciliation and production authentication are also future improvements. Keep this version on a trusted local environment.

## Repository layout

```text
backend/app/       API, services, repositories, configuration and scheduler
cli/               Typer command-line interface
dashboard/         Static HTML, CSS and JavaScript frontend
sql/               Metadata/sample schemas, queries and historical migration
scripts/           Optional synthetic-data setup helper
backups/           Local generated archives, excluded from version control
```

## Team

| Member | Contribution | Main work |
|---|---:|---|
| Aditya Bansal | 64% | Database design, MySQL setup and backend modules |
| Naveen Bhardwaj | 18% | Dashboard development and interface integration |
| Yashvinder Singh | 18% | CLI development and documentation |

AI assisted technical wording, parts of report drafting, improvements to some code and understanding related concepts. The newly supplied synthetic-data helper was also prepared with AI assistance.

## Release and license

The course submission tag is `v1.0-report`. It should be published only after the final documentation and setup files are committed. The earlier `v1.0.0` release can remain available. Tags identify code snapshots; a tag alone does not establish that a fresh installation has been independently tested.

MIT license. See `LICENSE`.
