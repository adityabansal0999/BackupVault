import argparse
import os
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

import mysql.connector
from dotenv import load_dotenv


def main():
    parser = argparse.ArgumentParser(description="Seed an empty customer_db with synthetic demonstration records.")
    parser.add_argument("--confirm-empty", action="store_true")
    args = parser.parse_args()
    if not args.confirm_empty:
        parser.error("Use --confirm-empty only on the empty demonstration schema with other writers stopped.")

    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    database = os.getenv("TARGET_DB_NAME", "customer_db")
    if database != "customer_db":
        raise SystemExit("Refusing to seed a database other than customer_db.")

    conn = mysql.connector.connect(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "3306")),
        user=os.getenv("DB_USER", ""),
        password=os.getenv("DB_PASSWORD", ""),
        database=database,
        autocommit=False,
    )
    cur = conn.cursor()
    lock_acquired = False
    try:
        cur.execute("SELECT GET_LOCK(%s, 0)", ("backupvault_demo_seed",))
        lock_acquired = cur.fetchone()[0] == 1
        if not lock_acquired:
            raise RuntimeError("Another seed process is running.")

        for table in ("customers", "orders"):
            cur.execute(f"SELECT 1 FROM `{table}` LIMIT 1")
            if cur.fetchone() is not None:
                raise RuntimeError(f"{table} is not empty. No rows were inserted. Existing data must be preserved.")

        base = datetime(2025, 1, 1)
        customer_sql = "INSERT INTO customers (first_name, last_name, email, country, created_at) VALUES (%s, %s, %s, %s, %s)"
        for start in range(1, 10001, 1000):
            rows = [
                (f"Demo{i}", "Customer", f"demo{i}@example.invalid", "India", base + timedelta(seconds=i))
                for i in range(start, start + 1000)
            ]
            cur.executemany(customer_sql, rows)

        cur.execute("SELECT customer_id FROM customers ORDER BY customer_id")
        customer_ids = [row[0] for row in cur.fetchall()]
        if len(customer_ids) != 10000:
            raise RuntimeError("Unexpected customer count. Stop other database writers before seeding.")

        order_sql = "INSERT INTO orders (customer_id, order_total, status, ordered_at) VALUES (%s, %s, %s, %s)"
        statuses = ("PENDING", "SHIPPED", "DELIVERED", "CANCELLED")
        for start in range(1, 50001, 1000):
            rows = [
                (
                    customer_ids[(i - 1) % 10000],
                    Decimal(10000 + i % 90000) / Decimal(100),
                    statuses[(i - 1) % 4],
                    base + timedelta(days=1, seconds=i),
                )
                for i in range(start, start + 1000)
            ]
            cur.executemany(order_sql, rows)

        for table, expected in (("customers", 10000), ("orders", 50000)):
            cur.execute(f"SELECT COUNT(*) FROM `{table}`")
            if cur.fetchone()[0] != expected:
                raise RuntimeError("Unexpected row count. Rolling back seed inserts.")
        conn.commit()
        print("Created 10,000 synthetic customers and 50,000 synthetic orders.")
        print("This dataset reproduces the scale, not the historical backup's exact contents or checksums.")
    except BaseException:
        conn.rollback()
        raise
    finally:
        try:
            if lock_acquired:
                cur.execute("SELECT RELEASE_LOCK(%s)", ("backupvault_demo_seed",))
                cur.fetchone()
        finally:
            cur.close()
            conn.close()


if __name__ == "__main__":
    main()
