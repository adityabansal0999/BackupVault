SELECT
    backup_id,
    file_name,
    file_path,
    created_at,
    status,
    verification_status
FROM backups
WHERE created_at >= %s
  AND created_at < %s
  AND status = 'SUCCESS'
ORDER BY created_at DESC, backup_id DESC
LIMIT 1;