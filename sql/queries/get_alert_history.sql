SELECT
    a.alert_id,
    a.backup_id,
    b.file_name,
    a.alert_type,
    a.message,
    a.sent_to_email,
    a.is_sent,
    a.created_at
FROM alert_log AS a
LEFT JOIN backups AS b
    ON b.backup_id = a.backup_id
ORDER BY a.created_at DESC, a.alert_id DESC
LIMIT %s;
