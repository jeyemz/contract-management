"""Database connection and helpers."""
import os
import re
from contextlib import contextmanager
from typing import Generator, Tuple

import pymysql
from pymysql.cursors import DictCursor

DB_HOST = os.environ.get("MYSQL_HOST", "127.0.0.1")
DB_PORT = int(os.environ.get("MYSQL_PORT", "3306"))
DB_USER = os.environ.get("MYSQL_USER", "root")
DB_PASSWORD = os.environ.get("MYSQL_PASSWORD", "")
DB_NAME = os.environ.get("MYSQL_DATABASE", "sprinthr")


def _assert_safe_database_name(name: str) -> None:
    if not re.match(r"^[a-zA-Z0-9_]+$", name):
        raise ValueError(f'Invalid MYSQL_DATABASE value: "{name}"')


def ensure_database_exists() -> None:
    _assert_safe_database_name(DB_NAME)
    conn = pymysql.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=DB_USER,
        password=DB_PASSWORD,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"CREATE DATABASE IF NOT EXISTS `{DB_NAME}` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
        conn.commit()
    finally:
        conn.close()


def ensure_body_text_column() -> None:
    """Add body_text to contracts if missing; use LONGTEXT so full documents fit (safe to call on every startup)."""
    try:
        conn = _connect()
        try:
            with conn.cursor() as cur:
                cur.execute("ALTER TABLE contracts ADD COLUMN body_text TEXT NULL")
            conn.commit()
        except pymysql.Error as e:
            if e.args[0] != 1060:  # ER_DUP_FIELDNAME = column already exists
                raise
        try:
            with conn.cursor() as cur:
                cur.execute("ALTER TABLE contracts MODIFY COLUMN body_text LONGTEXT NULL")
            conn.commit()
        except pymysql.Error as e:
            if e.args[0] not in (1060, 1054):
                raise
        finally:
            conn.close()
    except Exception:
        pass  # table may not exist yet


def _connect():
    _assert_safe_database_name(DB_NAME)
    return pymysql.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=DB_USER,
        password=DB_PASSWORD,
        database=DB_NAME,
        cursorclass=DictCursor,
        autocommit=False,
        charset="utf8mb4",
    )


@contextmanager
def get_db() -> Generator[Tuple[pymysql.Connection, "pymysql.cursors.DictCursor"], None, None]:
    """Yield (connection, cursor) and close on exit. Use for each request."""
    conn = _connect()
    try:
        cur = conn.cursor()
        try:
            yield conn, cur
        finally:
            cur.close()
    finally:
        conn.close()


DB_CONFIG = {
    "host": DB_HOST,
    "port": DB_PORT,
    "user": DB_USER,
    "database": DB_NAME,
}
