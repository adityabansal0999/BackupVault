SELECT
    rt.test_id,
    rt.backup_id,
    b.file_name,
    rt.test_db_name,
    rt.started_at,
    rt.completed_at,
    rt.row_count_original,
    rt.row_count_restored,
    rt.checksum_match,
    rt.status,
    rt.error_message
FROM restore_tests AS rt
LEFT JOIN backups AS b
    ON b.backup_id = rt.backup_id
WHERE (%s IS NULL OR rt.backup_id = %s)
ORDER BY rt.started_at DESC, rt.test_id DESC
LIMIT %s;
