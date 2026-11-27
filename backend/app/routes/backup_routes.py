from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request

from backend.app import config
from backend.app.db import get_conn, load_sql
from backend.app.models.schemas import BackupCreateRequest, RestoreRequest
from backend.app.repositories import backup_repo
from backend.app.services import backup_service, verification_service
from backend.app.services.restore_service import restore_backup, test_restore_auto

router = APIRouter(prefix="/api", tags=["BackupVault"])


def _fetch_rows(sql_name: str, params: tuple = ()):
    """Run a read-only query from sql/queries and return dictionary rows."""
    conn = get_conn()
    cur = None
    try:
        cur = conn.cursor(dictionary=True)
        cur.execute(load_sql(sql_name), params)
        return cur.fetchall()
    finally:
        if cur:
            cur.close()
        conn.close()


def _bounded_limit(limit: int) -> int:
    return max(1, min(int(limit), 500))


@router.post("/backups")
def create_backup(req: BackupCreateRequest):
    """Create a backup using the existing backup service."""
    try:
        result = backup_service.create_backup(
            req.database_name,
            created_by=req.created_by,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    if str(result.get("status", "")).upper() == "FAILED":
        raise HTTPException(
            status_code=500,
            detail=result.get("error", "Backup creation failed."),
        )
    return result


@router.get("/backups")
def list_backups(
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    return backup_repo.list_backups(
        _bounded_limit(limit), offset, date_from, date_to
    )


@router.get("/backups/history")
def backup_history(
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    return backup_repo.get_history(
        _bounded_limit(limit), offset, date_from, date_to
    )


@router.get("/backups/{backup_id}")
def backup_details(backup_id: int):
    row = backup_repo.get_backup_by_id(backup_id)
    if not row:
        raise HTTPException(status_code=404, detail="Backup not found.")
    return row


@router.post("/backups/{backup_id}/verify")
def verify_backup(backup_id: int):
    row = backup_repo.get_backup_by_id(backup_id)
    if not row:
        raise HTTPException(status_code=404, detail="Backup not found.")
    try:
        return verification_service.verify_backup(backup_id)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/backups/{backup_id}/verifications")
def verification_history(
    backup_id: int,
    limit: int = Query(default=20, ge=1, le=200),
):
    row = backup_repo.get_backup_by_id(backup_id)
    if not row:
        raise HTTPException(status_code=404, detail="Backup not found.")
    return backup_repo.get_verifications(backup_id, _bounded_limit(limit))


@router.post("/backups/{backup_id}/test")
def test_backup(backup_id: int):
    """Run the same automated restore test used by backup creation and the CLI."""
    row = backup_repo.get_backup_by_id(backup_id)
    if not row:
        raise HTTPException(status_code=404, detail="Backup not found.")
    try:
        return test_restore_auto(backup_id)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/restores")
def create_restore(req: RestoreRequest):
    """Restore a selected successful backup into an existing empty database."""
    if not req.confirm:
        raise HTTPException(
            status_code=400,
            detail="Restoration requires explicit confirmation.",
        )
    try:
        return restore_backup(
            req.file_name,
            req.target_database,
            confirm=True,
            restored_by="dashboard",
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/restore-tests")
def restore_test_history(
    backup_id: Optional[int] = Query(default=None, ge=1),
    limit: int = Query(default=100, ge=1, le=500),
):
    limit = _bounded_limit(limit)
    items = _fetch_rows(
        "get_restore_tests",
        (backup_id, backup_id, limit),
    )
    return {"items": items, "limit": limit}


@router.get("/restores")
def restore_history(
    backup_id: Optional[int] = Query(default=None, ge=1),
    limit: int = Query(default=100, ge=1, le=500),
):
    limit = _bounded_limit(limit)
    items = _fetch_rows(
        "get_restore_history",
        (backup_id, backup_id, limit),
    )
    return {"items": items, "limit": limit}


@router.get("/alerts")
def alert_history(limit: int = Query(default=100, ge=1, le=500)):
    limit = _bounded_limit(limit)
    items = _fetch_rows("get_alert_history", (limit,))
    return {"items": items, "limit": limit}


@router.get("/schedule")
def schedule_information(request: Request):
    """Return saved schedule settings and the live scheduler state."""
    conn = get_conn()
    cur = None
    try:
        cur = conn.cursor(dictionary=True)
        cur.execute(load_sql("get_schedule_config"))
        row = cur.fetchone() or {}
    finally:
        if cur:
            cur.close()
        conn.close()

    scheduler = getattr(request.app.state, "scheduler", None)
    scheduler_running = bool(scheduler and scheduler.running)
    scheduled_job = scheduler.get_job("scheduled_backup") if scheduler_running else None
    live_next_run = scheduled_job.next_run_time if scheduled_job else None

    return {
        "cron_expression": row.get("cron_expression") or config.CRON_EXPRESSION,
        "is_enabled": bool(row.get("is_enabled", True)),
        "scheduler_running": scheduler_running,
        "retention_days": row.get("retention_days", config.RETENTION_DAYS),
        "next_run_at": live_next_run or row.get("next_run_at"),
        "updated_at": row.get("updated_at"),
        "timezone": config.SCHEDULER_TIMEZONE,
        "alert_monitor_interval_minutes": config.ALERT_MONITOR_INTERVAL_MINUTES,
        "no_backup_alert_hours": config.NO_BACKUP_ALERT_HOURS,
        "storage_alert_threshold_percent": config.STORAGE_ALERT_THRESHOLD_PERCENT,
        "storage_alert_cooldown_hours": config.STORAGE_ALERT_COOLDOWN_HOURS,
    }


@router.get("/status")
def status_summary():
    return backup_repo.get_status_summary()
