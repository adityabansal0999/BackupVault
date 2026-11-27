-- BackupVault legacy restore-test status migration
-- Run once in MySQL Workbench against the existing backupvault_meta database.
-- This preserves all existing rows and adds UNVERIFIED as a supported status.

ALTER TABLE backupvault_meta.backups
MODIFY COLUMN restore_test_status
    ENUM('PENDING','PASS','FAIL','NOT_RUN','UNVERIFIED')
    NOT NULL DEFAULT 'NOT_RUN';

ALTER TABLE backupvault_meta.restore_tests
MODIFY COLUMN status
    ENUM('RUNNING','PASS','FAIL','UNVERIFIED')
    NOT NULL DEFAULT 'RUNNING';
