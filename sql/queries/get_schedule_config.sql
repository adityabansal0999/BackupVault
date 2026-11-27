SELECT
    id,
    cron_expression,
    is_enabled,
    retention_days,
    next_run_at,
    updated_at
FROM schedule_config
WHERE id = 1
LIMIT 1;
