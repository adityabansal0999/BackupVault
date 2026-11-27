
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import typer
from rich import print as rprint

app = typer.Typer(help="BackupVault CLI")


@app.command()
def backup(
    database: str = typer.Option(None, "--database")
):
    """Create a database backup."""
    from backend.app.services.backup_service import create_backup

    result = create_backup(database, created_by="cli")
    rprint(result)


@app.command()
def verify(backup_id: int):
    """Verify a stored backup."""
    from backend.app.services.verification_service import verify_backup

    rprint(verify_backup(backup_id))


@app.command()
def history(
    limit: int = typer.Option(20, "--limit"),
    date_from: str = typer.Option(None, "--date-from"),
    date_to: str = typer.Option(None, "--date-to"),
):
    """Display backup history."""
    from backend.app.repositories.backup_repo import get_history

    data = get_history(limit, 0, date_from, date_to)

    rprint(
        f"Total: {data['total']} backups | "
        f"Storage: {data['total_storage']} bytes"
    )

    for row in data["items"]:
        rprint(
            f"{row['backup_id']} | "
            f"{row['file_name']} | "
            f"{row['file_size_bytes']} | "
            f"{row['status']} | "
            f"{row['verification_status']} | "
            f"{row['created_at']} | "
            f"{row['created_by']} | "
            f"{row['file_path']}"
        )


@app.command("list")
def list_backups(
    limit: int = typer.Option(20, "--limit")
):
    """List available backups."""
    from backend.app.repositories.backup_repo import list_backups

    rows = list_backups(limit)

    for row in rows:
        rprint(
            f"{row['file_name']} | "
            f"{row['file_size_bytes']} | "
            f"{row['status']} | "
            f"{row['created_at']} | "
            f"{row['database_name']} | "
            f"{row['created_by']}"
        )

@app.command()
def restore(
    date: str = typer.Option(..., "--date"),
    target: str = typer.Option(
        "customer_db_restore_test",
        "--target",
    ),
):
    """Restore the latest successful backup for a date."""

    from datetime import datetime, timedelta

    from backend.app.repositories.backup_repo import (
        get_latest_successful_backup_for_date,
    )

    from backend.app.services.restore_service import (
        restore_backup,
    )

    try:
        try:
            selected_day = datetime.strptime(
                date,
                "%Y_%m_%d",
            )

        except ValueError:
            selected_day = datetime.strptime(
                date,
                "%Y-%m-%d",
            )

    except ValueError:
        raise typer.BadParameter(
            "Use YYYY_MM_DD or YYYY-MM-DD."
        )

    selected = get_latest_successful_backup_for_date(
        selected_day,
        selected_day + timedelta(days=1),
    )

    if not selected:
        rprint(
            f"[red]No successful backup found for {date}[/red]"
        )
        raise typer.Exit(code=1)

    file_name = selected["file_name"]

    rprint("\n[bold]Restore details[/bold]")
    rprint(f"Backup ID: {selected['backup_id']}")
    rprint(f"Backup: [cyan]{file_name}[/cyan]")
    rprint(f"Target database: [cyan]{target}[/cyan]")
    rprint("The target must already exist and be empty.")
    rprint("The source and metadata databases are protected.")

    if not typer.confirm(
        "Proceed with restoration?",
        default=False,
    ):
        rprint("[yellow]Restoration cancelled.[/yellow]")
        raise typer.Abort()

    try:
        result = restore_backup(
            file_name,
            target,
            confirm=True,
            restored_by="cli",
        )

    except Exception as exc:
        rprint(f"[red]Restore could not start: {exc}[/red]")
        raise typer.Exit(code=1)

    if result["status"] == "SUCCESS":
        rprint("[green]Restore completed successfully.[/green]")
        rprint(result)

    else:
        rprint("[red]Restore failed.[/red]")
        rprint(result)
        raise typer.Exit(code=1)
     

@app.command()
def test(
    backup: str = typer.Option(..., "--backup")
):
    """Test whether a backup can be restored."""

    from backend.app.repositories.backup_repo import (
        get_backup_by_filename,
    )
    from backend.app.services.restore_service import (
        test_restore_auto,
    )

    row = get_backup_by_filename(backup)

    if not row:
        rprint(f"[red]Backup not found: {backup}[/red]")
        raise typer.Exit(code=1)

    rprint("\n[bold]Backup Recovery Test[/bold]")
    rprint(f"Backup ID: {row['backup_id']}")
    rprint(f"Backup file: {backup}")
    rprint("A temporary database will be used for testing.")

    try:
        result = test_restore_auto(row["backup_id"])
    except Exception as exc:
        rprint(f"[red]Test could not complete: {exc}[/red]")
        raise typer.Exit(code=1)

    status = str(result.get("status", "")).upper()

    if status == "PASS":
        rprint("[green]Recovery test PASSED.[/green]")

    elif status == "UNVERIFIED":
        rprint(
            "[yellow]Legacy restore completed successfully.[/yellow]"
        )
        rprint(
            "The original manifest is unavailable, so "
            "full data integrity could not be verified."
        )
        rprint(
            "[yellow]Final status: UNVERIFIED[/yellow]"
        )

    elif status == "FAIL":
        rprint("[red]Recovery test FAILED.[/red]")
        rprint(result.get("error_message") or "See test details.")

    else:
        rprint(f"[yellow]Test status: {status}[/yellow]")

    rprint(result)

    if status == "FAIL":
        raise typer.Exit(code=1)
    elif status not in ("PASS", "UNVERIFIED"):
        raise typer.Exit(code=2)



@app.command()
def schedule():
    """Run the scheduler from the CLI."""
    import logging

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )

    from backend.app.scheduler import run_blocking

    run_blocking()


@app.command()
def status():
    """Display BackupVault status."""
    from backend.app.repositories.backup_repo import get_status_summary

    rprint(get_status_summary())


if __name__ == "__main__":
    app()
