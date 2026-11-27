SELECT
    r.restore_id,
    r.backup_id,
    b.file_name,
    r.target_database,
    r.restored_at,
    r.restored_by,
    r.status,
    r.duration_seconds,
    r.error_message
FROM restores AS r
LEFT JOIN backups AS b
    ON b.backup_id = r.backup_id
WHERE (%s IS NULL OR r.backup_id = %s)
ORDER BY r.restored_at DESC, r.restore_id DESC
LIMIT %s;
