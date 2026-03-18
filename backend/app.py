# SPDX-License-Identifier: Apache-2.0
"""
SprintHR API - Flask backend.
Run from project root: python backend/app.py or npm run server.
"""
import os
import re
import smtplib
import subprocess
import sys
import uuid
from datetime import datetime
from email.mime.text import MIMEText
from pathlib import Path
from urllib.parse import quote

import dotenv
import requests
from flask import Flask, jsonify, request, send_from_directory
from openai import OpenAI

try:
    import boto3
except ImportError:  # boto3 is optional; R2 integration only if installed and configured
    boto3 = None

from db import DB_CONFIG, ensure_database_exists, ensure_body_text_column, get_db
from pdf_contract import build_contract_pdf

# Load .env from project root (parent of backend/)
_ROOT = Path(__file__).resolve().parent.parent
dotenv.load_dotenv(_ROOT / ".env")

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 10 MB

# CORS
@app.after_request
def cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    return response


@app.route("/api/<path:path>", methods=["OPTIONS"])
def options_cors(path):
    return "", 204


def format_date_only(val):
    if val is None:
        return None
    if isinstance(val, datetime):
        d = val
    else:
        try:
            d = datetime.strptime(str(val)[:10], "%Y-%m-%d")
        except ValueError:
            return str(val)[:10]
    return d.strftime("%B %d, %Y")


def today_iso():
    d = datetime.now()
    return d.strftime("%Y-%m-%d")


def _get_r2_client():
    """Return (boto3_client, bucket_name) for Cloudflare R2, or (None, None) if not configured."""
    if boto3 is None:
        return None, None
    endpoint = os.environ.get("R2_ENDPOINT_URL")
    access_key = os.environ.get("R2_ACCESS_KEY_ID")
    secret_key = os.environ.get("R2_SECRET_ACCESS_KEY")
    bucket = os.environ.get("R2_BUCKET_NAME", "contracts")
    if not endpoint or not access_key or not secret_key or not bucket:
        return None, None
    session = boto3.session.Session()
    client = session.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name=os.environ.get("R2_REGION") or "auto",
    )
    return client, bucket


def _upload_pdf_to_r2(contract_id: str, version_number: int, pdf_bytes: bytes) -> None:
    """Upload a contract PDF to R2 (best-effort; log but don't break main flow on failure)."""
    try:
        client, bucket = _get_r2_client()
        if not client or not bucket:
            return
        key = f"{contract_id}/v{version_number}.pdf"
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=pdf_bytes,
            ContentType="application/pdf",
        )
    except Exception as e:
        # R2 is a secondary store; failures shouldn't block contract usage
        try:
            app.logger.exception(e)
        except Exception:
            pass


def add_years_iso(iso_date: str, years: int) -> str:
    d = datetime.strptime(iso_date + "T12:00:00", "%Y-%m-%dT%H:%M:%S")
    d = d.replace(year=d.year + years)
    return d.strftime("%Y-%m-%d")


def _escape_html(s):
    if s is None:
        return "—"
    t = str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return t if t else "—"


def _format_date_display(val):
    if val is None:
        return "—"
    s = format_date_only(val)
    return s if s else "—"


def _is_legacy_contract_body(html):
    """True if body should be replaced with latest format (legacy key-value, wrong Position section, or older new-format)."""
    t = (html or "").strip()
    if not t or len(t) < 20:
        return True
    # Old key-value format (Employee:/Position: list)
    if re.search(r"<p[^>]*>\s*Employee:\s*", t) and re.search(r"<p[^>]*>\s*Position:\s*", t):
        return True
    # Wrong 2. Position format: "As [role], the Employee" or single para "functions related to this role"
    if re.search(r"As\s+[^,]+,?\s+the\s+Employee\s+will\s+perform", t, re.IGNORECASE):
        return True
    if re.search(r"<p[^>]*>.*?Position:\s*[^<]*As\s+[^<,]+,", t, re.IGNORECASE | re.DOTALL):
        return True
    # Old format: dated intro, no name in intro ("Employer and the Employee"), or old wording
    if "This contract, dated" in t:
        return True
    if "between the Employer and the Employee" in t:
        return True
    if "shall be paid" in t and "per year" in t:
        return True
    if "Employment begins on" in t and "ends on" in t:
        return True
    # Previous new-format: still has "Employee Contract" title or WHEREAS without bold
    if "Employee Contract" in t:
        return True
    if "WHEREAS" in t and "<strong>WHEREAS</strong>" not in t:
        return True
    return False


def _build_new_contract_body(employee_name, position, start_date, end_date, salary_cents, currency="PHP"):
    """Build the new professional Employee Contract HTML (same structure as frontend)."""
    emp = _escape_html(employee_name or "—")
    pos = _escape_html(position or "—")
    start_fmt = _format_date_display(start_date)
    end_fmt = _format_date_display(end_date)
    if salary_cents is not None and isinstance(salary_cents, (int, float)) and salary_cents >= 0:
        salary_str = f"{currency or 'PHP'} {int(salary_cents) / 100:,.2f}"
        salary_esc = _escape_html(salary_str)
    else:
        salary_esc = "—"
    if start_fmt == "—":
        start_fmt = "[Start Date]"
    if end_fmt == "—":
        end_fmt = "[End Date]"
    return "".join([
        f"<p>This contract is made between the Employer and {emp}. This document constitutes an employment agreement between these two parties.</p>",
        "<p></p>",
        "<p><strong>WHEREAS</strong> the Employer desires to retain the services of the Employee, and the Employee desires to render such services, these terms and conditions are set forth.</p>",
        "<p></p>",
        "<p><strong>IN CONSIDERATION</strong> of this mutual understanding, the parties agree to the following terms and conditions:</p>",
        "<p></p>",
        "<p><strong>1. Employment</strong></p>",
        "<p>The Employee agrees to faithfully carry out the duties and responsibilities communicated by the Employer and comply with all company policies, rules, and procedures.</p>",
        "<p></p>",
        "<p><strong>2. Position</strong></p>",
        f"<p><strong>Position:</strong> {pos}</p>",
        "<p>The Employee will perform all essential job functions related to the role. The Employer may assign other duties within a reasonable scope.</p>",
        "<p></p>",
        "<p><strong>3. Compensation</strong></p>",
        f"<p><strong>Annual Salary (Philippine Pesos - PHP):</strong> {salary_esc}</p>",
        "<p>The Employee will receive compensation according to the company's payroll schedule and will be subject to standard employment deductions.</p>",
        "<p></p>",
        "<p><strong>4. Benefits</strong></p>",
        "<p>The Employee may participate in any benefits plans offered by the Employer, including health insurance, paid leave, and other company benefits.</p>",
        "<p></p>",
        "<p><strong>5. Term of Employment</strong></p>",
        f"<p><strong>Start Date:</strong> {start_fmt}</p>",
        f"<p><strong>End Date:</strong> {end_fmt}</p>",
        "<p>Employment will continue for the agreed period unless terminated earlier according to company policy.</p>",
    ])


def _migrate_all_contracts_to_new_format():
    """Update every contract whose body_text is empty or legacy to the new professional format. Returns (updated_count, error_message)."""
    ensure_body_text_column()
    updated = 0
    try:
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT c.id, c.body_text, c.start_date, c.end_date, c.salary_cents, c.currency,
                       u.full_name AS employee_name, u.position AS employee_position
                FROM contracts c
                JOIN users u ON u.id = c.employee_id
            """)
            rows = cur.fetchall()
        for row in rows:
            body = (row.get("body_text") or "").strip() if isinstance(row.get("body_text"), str) else ""
            if body and not _is_legacy_contract_body(body):
                continue
            new_body = _build_new_contract_body(
                employee_name=row.get("employee_name"),
                position=row.get("employee_position"),
                start_date=row.get("start_date"),
                end_date=row.get("end_date"),
                salary_cents=row.get("salary_cents"),
                currency=row.get("currency") or "PHP",
            )
            with get_db() as (conn, cur):
                cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (new_body, row["id"]))
                conn.commit()
            updated += 1
    except Exception as e:
        return updated, str(e)
    return updated, None


def _fix_positions_from_contract_bodies():
    """One-time: re-parse each contract's body_text and set users.position to the parsed role (fixes wrong role from old parser). Returns (fixed_count, error_message)."""
    ensure_body_text_column()
    fixed = 0
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT id, employee_id, body_text FROM contracts")
            rows = cur.fetchall()
        for row in rows:
            body = (row.get("body_text") or "").strip() if isinstance(row.get("body_text"), str) else ""
            if not body or not row.get("employee_id"):
                continue
            parsed = _parse_terms_from_body_html(body)
            position = (parsed.get("position") or "").strip()
            if not position or len(position) > 255:
                continue
            # Skip if it looks like the buggy parse (contains sentence fragment)
            if " the Employee" in position or ("As " in position and "," in position):
                continue
            with get_db() as (conn, cur):
                cur.execute("UPDATE users SET position = %s WHERE id = %s", (position[:255], row["employee_id"]))
                conn.commit()
            fixed += 1
    except Exception as e:
        return fixed, str(e)
    return fixed, None


def _strip_html_to_text(html: str) -> str:
    if not html:
        return ""
    text = re.sub(r"<[^>]+>", " ", html or "")
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
    return re.sub(r"\s+", " ", text).strip()


def _parse_terms_from_body_html(html: str):
    """Extract position, start_date, end_date, salary_cents from contract body HTML (Current Terms format). Returns dict with keys set only when found."""
    out = {}
    if not (html or "").strip():
        return out
    text = _strip_html_to_text(html)
    # Position: capture only the role — stop at " The Employee" (new) or " As " (old format) or "." or ","
    m = re.search(r"Position:\s*([^.,\n]{1,80}?)(?=\s+The\s+Employee|\s+As\s+|[,.]|$)", text, re.IGNORECASE)
    if m:
        pos = m.group(1).strip()
        if pos and pos != "—":
            out["position"] = pos[:255]

    def parse_date(s):
        s = (s or "").strip().rstrip(".,;")
        if not s or s == "—":
            return None
        if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
            return s
        try:
            d = datetime.strptime(s[:50], "%B %d, %Y")
            return d.strftime("%Y-%m-%d")
        except ValueError:
            try:
                d = datetime.strptime(s[:10], "%Y-%m-%d")
                return d.strftime("%Y-%m-%d")
            except ValueError:
                return None

    # Start Date: capture a single date (e.g. \"February 10, 2025\" or \"2025-02-10\") even if more text follows
    m = re.search(r"Start Date:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2})", text, re.IGNORECASE)
    if m:
        parsed = parse_date(m.group(1))
        if parsed:
            out["start_date"] = parsed

    # End Date: capture a single date (e.g. \"March 10, 2026\" or \"2026-03-10\") even if more text follows
    m = re.search(r"End Date:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2})", text, re.IGNORECASE)
    if m:
        parsed = parse_date(m.group(1))
        if parsed:
            out["end_date"] = parsed

    # Annual Salary: capture the currency + numeric amount (e.g. "PHP 120,666.63") even if more text follows.
    # Supports labels like "Annual Salary:" or "Annual Salary (Philippine Pesos - PHP):"
    m = re.search(r"Annual Salary[^:]*:\s*([A-Za-z₱$ ]*[\d][\d,\.]*)", text, re.IGNORECASE)
    if m:
        raw = m.group(1).strip()
        if raw and raw != "—":
            num_str = re.sub(r"[^\d.]", "", raw)
            try:
                amount = float(num_str)
                if amount >= 0:
                    out["salary_cents"] = int(round(amount * 100))
            except ValueError:
                pass
    return out


def _update_body_text_with_terms(body_text: str, salary_cents, end_date, position, currency: str = "PHP") -> str:
    """Replace Salary, End Date, Position in body_text HTML (labels and narrative) with new values. Returns updated HTML."""
    if not (body_text or "").strip():
        return body_text or ""
    out = body_text
    parsed = _parse_terms_from_body_html(body_text) if body_text else {}

    formatted_salary = None
    if isinstance(salary_cents, (int, float)) and salary_cents >= 0:
        formatted_salary = f"{currency} {int(salary_cents) / 100:,.2f}"
        # Normalize the salary paragraph to have a bold label and updated amount, keeping the PHP wording.
        out = re.sub(
            r"(<p[^>]*>)\s*(?:<strong>)?\s*Annual Salary[^:]*:\s*(?:</strong>)?\s*[^<]*(</p>)",
            r"\1<strong>Annual Salary (Philippine Pesos - PHP):</strong> " + formatted_salary + r"\2",
            out,
            flags=re.IGNORECASE,
        )
        # Narrative: "shall be paid USD X,XXX.XX per year"
        out = re.sub(
            r"(shall be paid\s+)(?:USD\s+)?[\d,]+\.?\d*(?=\s+per year)",
            r"\1" + formatted_salary,
            out,
            flags=re.IGNORECASE,
        )

    fmt_end = None
    if end_date and re.match(r"^\d{4}-\d{2}-\d{2}$", str(end_date)):
        try:
            fmt_end = format_date_only(end_date)
        except Exception:
            fmt_end = str(end_date)[:10]
        if fmt_end:
            out = re.sub(
                r"(<p[^>]*>)\s*(?:<strong>)?\s*End Date:\s*(?:</strong>)?\s*[^<]*(</p>)",
                r"\1<strong>End Date:</strong> " + fmt_end + r"\2",
                out,
                flags=re.IGNORECASE,
            )
            # Narrative: "ends on March 12, 2028," or "and ends on March 12, 2028,"
            old_ed = parsed.get("end_date")
            old_ed_str = format_date_only(old_ed) if old_ed and re.match(r"^\d{4}-\d{2}-\d{2}$", str(old_ed)) else None
            if old_ed_str:
                out = out.replace("ends on " + old_ed_str + ",", "ends on " + fmt_end + ",")
                out = out.replace("and ends on " + old_ed_str + ",", "and ends on " + fmt_end + ",")

    if position is not None and isinstance(position, str) and position.strip():
        pos_esc = position.strip().replace("<", "&lt;").replace(">", "&gt;")[:255]
        out = re.sub(
            r"(<p[^>]*>)\s*(?:<strong>)?\s*Position:\s*(?:</strong>)?\s*[^<]*(</p>)",
            r"\1<strong>Position:</strong> " + pos_esc + r"\2",
            out,
            flags=re.IGNORECASE,
        )
    return out


# Static files
FILES_DIR = Path(__file__).resolve().parent / "files"


@app.route("/files/<path:path>")
def serve_files(path):
    return send_from_directory(FILES_DIR, path)


# ---------- Settings (external integration / employees API) ----------
@app.route("/api/settings", methods=["GET"])
def get_settings():
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT `key`, value FROM app_settings")
            rows = cur.fetchall()
        settings = {}
        for r in rows:
            settings[r["key"]] = r["value"] or ""
        return jsonify({
            "external_employees_api_url": settings.get("external_employees_api_url", ""),
        })
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


@app.route("/api/settings", methods=["PATCH"])
def patch_settings():
    try:
        data = request.get_json() or {}
        external_url = data.get("external_employees_api_url")
        if external_url is not None:
            url = (external_url if isinstance(external_url, str) else "").strip()
            with get_db() as (conn, cur):
                cur.execute(
                    "INSERT INTO app_settings (`key`, value) VALUES ('external_employees_api_url', %s) ON DUPLICATE KEY UPDATE value = %s",
                    (url, url),
                )
                conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


def _get_external_employees_url() -> str | None:
    """Return the configured external employees API URL from app_settings, or None if not set/empty."""
    try:
        with get_db() as (conn, cur):
            cur.execute(
                "SELECT value FROM app_settings WHERE `key` = 'external_employees_api_url' LIMIT 1"
            )
            row = cur.fetchone()
        if not row:
            return None
        url = (row.get("value") or "").strip()
        return url or None
    except Exception:
        # If reading fails, behave as if it's not configured.
        return None


@app.route("/api/external-employees-test", methods=["GET"])
def external_employees_test():
    """Test connectivity to the external employees API configured in settings.

    Calls the URL stored in external_employees_api_url and returns a small summary so
    the UI can show that SprintHR can reach the other system and read the employees list.
    """
    url = _get_external_employees_url()
    if not url:
        return jsonify({"ok": False, "message": "External employees API URL is not configured."}), 400
    try:
        resp = requests.get(url, timeout=5)
    except Exception as e:
        return jsonify(
            {
                "ok": False,
                "message": f"Failed to call external API at {url}: {e}",
            }
        ), 502
    if resp.status_code < 200 or resp.status_code >= 300:
        return jsonify(
            {
                "ok": False,
                "message": f"External API returned HTTP {resp.status_code}.",
            }
        ), 502
    try:
        data = resp.json()
    except ValueError:
        return jsonify({"ok": False, "message": "External API did not return valid JSON."}), 502
    if not isinstance(data, list):
        return jsonify({"ok": False, "message": "Expected external API to return a JSON array of employees."}), 502
    sample = data[:3] if data else []
    return jsonify(
        {
            "ok": True,
            "count": len(data),
            "sample": sample,
        }
    )


@app.route("/api/external-employees-import", methods=["POST"])
def external_employees_import():
    """Import employees and contracts from the configured external employees API into SprintHR.

    For each employee from the external system, we:
    - Ensure a corresponding users row exists (by email, role=employee).
    - If the employee already has a contract in SprintHR, we skip creating a new one to avoid duplicates.
    - Otherwise create a new draft contract, set body_text (using external body_text when available),
      and create an initial contract_versions row.
    """
    url = _get_external_employees_url()
    if not url:
        return jsonify({"ok": False, "message": "External employees API URL is not configured."}), 400
    try:
        resp = requests.get(url, timeout=10)
    except Exception as e:
        return jsonify(
            {
                "ok": False,
                "message": f"Failed to call external API at {url}: {e}",
            }
        ), 502
    if resp.status_code < 200 or resp.status_code >= 300:
        return jsonify(
            {
                "ok": False,
                "message": f"External API returned HTTP {resp.status_code}.",
            }
        ), 502
    try:
        data = resp.json()
    except ValueError:
        return jsonify({"ok": False, "message": "External API did not return valid JSON."}), 502
    if not isinstance(data, list):
        return jsonify({"ok": False, "message": "Expected external API to return a JSON array of employees."}), 502

    imported = 0
    skipped = 0
    errors = 0
    total = len(data)

    for item in data:
        try:
            full_name = (item.get("full_name") or "").strip()
            email = (item.get("email") or "").strip().lower()
            if not full_name or not email:
                skipped += 1
                continue
            position = (item.get("position") or "").strip()
            employee_code = (item.get("employee_code") or "").strip() or None
            contract_obj = item.get("contract") or {}
            start_date = (contract_obj.get("start_date") or "").strip()
            end_date = (contract_obj.get("end_date") or "").strip()
            salary_cents = contract_obj.get("salary_cents")
            currency = (contract_obj.get("currency") or "PHP").strip().upper()[:3]

            # Basic validation similar to create_employee_with_contract
            if not isinstance(salary_cents, (int, float)) or salary_cents < 0:
                skipped += 1
                continue
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", start_date):
                skipped += 1
                continue
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", end_date):
                skipped += 1
                continue
            salary_cents_int = int(salary_cents)

            # Ensure employee exists in users
            with get_db() as (conn, cur):
                cur.execute("SELECT id FROM users WHERE email = %s LIMIT 1", (email,))
                existing_user = cur.fetchone()
            if existing_user:
                employee_id = existing_user["id"]
                updates = []
                params = []
                if full_name:
                    updates.append("full_name = %s")
                    params.append(full_name)
                if position:
                    updates.append("position = %s")
                    params.append(position)
                if employee_code:
                    updates.append("employee_code = %s")
                    params.append(employee_code)
                if updates:
                    params.append(employee_id)
                    with get_db() as (conn, cur):
                        cur.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = %s", params)
                        conn.commit()
            else:
                employee_id = str(uuid.uuid4())
                with get_db() as (conn, cur):
                    cur.execute(
                        "INSERT INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'employee', %s, %s, 'active')",
                        (employee_id, email, full_name, employee_code, position or None),
                    )
                    conn.commit()

            # Skip if this employee already has at least one contract to avoid duplicates
            with get_db() as (conn, cur):
                cur.execute("SELECT id FROM contracts WHERE employee_id = %s LIMIT 1", (employee_id,))
                existing_contract = cur.fetchone()
            if existing_contract:
                skipped += 1
                continue

            # Create contract record
            contract_id = str(uuid.uuid4())
            title = f"Employment Contract - {full_name}"
            created_by = employee_id  # simple default; in real world this would be admin id
            with get_db() as (conn, cur):
                cur.execute(
                    """
                    INSERT INTO contracts (id, employee_id, title, contract_type, start_date, end_date, salary_cents, currency, status, current_version_number, created_by)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'draft', 1, %s)
                    """,
                    (contract_id, employee_id, title, "Full-Time", start_date, end_date, salary_cents_int, currency, created_by),
                )
                conn.commit()

            # Set body_text from external body_text when provided, otherwise use our standard template
            ensure_body_text_column()
            external_body = (contract_obj.get("body_text") or "").strip()
            if external_body:
                body_html = external_body
            else:
                body_html = _build_new_contract_body(
                    employee_name=full_name,
                    position=position,
                    start_date=start_date,
                    end_date=end_date,
                    salary_cents=salary_cents_int,
                    currency=currency,
                )
            with get_db() as (conn, cur):
                cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (body_html, contract_id))
                conn.commit()

            # Create initial contract version row
            version_id = f"ver_{contract_id}_v1"
            with get_db() as (conn, cur):
                cur.execute(
                    """
                    INSERT INTO contract_versions
                        (id, contract_id, version_number, pdf_path, summary, start_date, end_date, salary_cents, changes_json, created_by)
                    VALUES (%s, %s, 1, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        version_id,
                        contract_id,
                        f"contracts/{contract_id}/v1.pdf",
                        "Imported from external employees API.",
                        start_date,
                        end_date,
                        salary_cents_int,
                        '{"source":"external_import"}',
                        created_by,
                    ),
                )
                conn.commit()

            imported += 1
        except Exception as e:
            app.logger.exception(e)
            errors += 1
            continue

    return jsonify(
        {
            "ok": True,
            "total": total,
            "imported": imported,
            "skipped": skipped,
            "errors": errors,
        }
    )


# ---------- Health ----------
@app.route("/api/health", methods=["GET"])
def health():
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT 1")
        return jsonify({
            "ok": True,
            "database": {"host": DB_CONFIG["host"], "port": DB_CONFIG["port"], "name": DB_CONFIG["database"]},
        })
    except Exception as e:
        return jsonify({"ok": False, "message": str(e)}), 500


# ---------- Migrate all contracts to new format ----------
@app.route("/api/admin/migrate-contract-bodies", methods=["POST"])
def migrate_contract_bodies():
    """One-time: convert legacy contract bodies to new format and fix users.position from parsed body."""
    try:
        updated, err = _migrate_all_contracts_to_new_format()
        if err:
            return jsonify({"ok": False, "message": err, "updated": updated}), 500
        fixed, fix_err = _fix_positions_from_contract_bodies()
        if fix_err:
            return jsonify({"ok": True, "updated": updated, "positions_fixed": fixed, "warning": fix_err})
        return jsonify({"ok": True, "updated": updated, "positions_fixed": fixed})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": str(e)}), 500


# ---------- Contracts list ----------
@app.route("/api/contracts", methods=["GET"])
def list_contracts():
    try:
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT
                    c.id,
                    c.title,
                    c.contract_type,
                    c.start_date,
                    c.end_date,
                    c.salary_cents,
                    c.currency,
                    c.status,
                    c.current_version_number,
                    u.id AS employee_id,
                    u.full_name AS employee_name,
                    u.email AS employee_email,
                    CONCAT('/api/contracts/', c.id, '/pdf') AS pdf_path,
                    (SELECT COUNT(*) FROM signatories s WHERE s.contract_id = c.id) AS signatory_total,
                    (SELECT COUNT(*) FROM signatories s WHERE s.contract_id = c.id AND s.status = 'approved') AS signatory_approved
                FROM contracts c
                JOIN users u ON u.id = c.employee_id
                ORDER BY c.updated_at DESC
            """)
            rows = cur.fetchall()
        out = []
        for r in rows:
            row = dict(r)
            row["start_date"] = format_date_only(r["start_date"])
            row["end_date"] = format_date_only(r["end_date"])
            out.append(row)
        return jsonify(out)
    except Exception as e:
        app.logger.exception(e)
        body = {"ok": False, "message": "Internal server error"}
        if os.environ.get("FLASK_DEBUG") == "1":
            body["detail"] = str(e)
        return jsonify(body), 500


@app.route("/api/employees-with-contract", methods=["POST"])
def create_employee_with_contract():
    """Create a new employee and their initial employment contract in one step."""
    try:
        data = request.get_json() or {}
        full_name = (data.get("full_name") or "").strip()
        email = (data.get("email") or "").strip().lower()
        position = (data.get("position") or "").strip()
        employee_code = (data.get("employee_code") or "").strip() or None
        contract_type = (data.get("contract_type") or "").strip() or "Full-Time"
        start_date = (data.get("start_date") or "").strip()
        end_date = (data.get("end_date") or "").strip()
        salary_cents = data.get("salary_cents")
        currency = (data.get("currency") or "PHP").strip().upper()[:3]

        # Basic validation
        if not full_name or not email:
            return jsonify({"error": "full_name and email are required"}), 400
        if not isinstance(salary_cents, (int, float)) or salary_cents < 0:
            return jsonify({"error": "salary_cents must be a non-negative number (in cents)"}), 400
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", start_date):
            return jsonify({"error": "start_date must be in YYYY-MM-DD format"}), 400
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", end_date):
            return jsonify({"error": "end_date must be in YYYY-MM-DD format"}), 400

        # Create or reuse employee by email
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM users WHERE email = %s LIMIT 1", (email,))
            existing = cur.fetchone()
        if existing:
            employee_id = existing["id"]
            # Optionally update name/position/employee_code for existing employee
            updates = []
            params = []
            if full_name:
                updates.append("full_name = %s")
                params.append(full_name)
            if position:
                updates.append("position = %s")
                params.append(position)
            if employee_code:
                updates.append("employee_code = %s")
                params.append(employee_code)
            if updates:
                params.append(employee_id)
                with get_db() as (conn, cur):
                    cur.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = %s", params)
                    conn.commit()
        else:
            employee_id = str(uuid.uuid4())
            with get_db() as (conn, cur):
                cur.execute(
                    "INSERT INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'employee', %s, %s, 'active')",
                    (employee_id, email, full_name, employee_code, position or None),
                )
                conn.commit()

        # Create contract record
        contract_id = str(uuid.uuid4())
        title = f"Employment Contract - {full_name}"
        created_by = employee_id  # simple default; in real world this would be admin id
        with get_db() as (conn, cur):
            cur.execute(
                """
                INSERT INTO contracts (id, employee_id, title, contract_type, start_date, end_date, salary_cents, currency, status, current_version_number, created_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'draft', 1, %s)
                """,
                (contract_id, employee_id, title, contract_type, start_date, end_date, int(salary_cents), currency, created_by),
            )
            conn.commit()

        # Build initial professional contract body and save it
        ensure_body_text_column()
        body_html = _build_new_contract_body(
            employee_name=full_name,
            position=position,
            start_date=start_date,
            end_date=end_date,
            salary_cents=int(salary_cents),
            currency=currency,
        )
        with get_db() as (conn, cur):
            cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (body_html, contract_id))
            conn.commit()

        # Create initial contract version row (no PDF yet; generated on demand)
        version_id = f"ver_{contract_id}_v1"
        with get_db() as (conn, cur):
            cur.execute(
                """
                INSERT INTO contract_versions
                    (id, contract_id, version_number, pdf_path, summary, start_date, end_date, salary_cents, changes_json, created_by)
                VALUES (%s, %s, 1, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    version_id,
                    contract_id,
                    f"contracts/{contract_id}/v1.pdf",
                    "Initial employment contract created.",
                    start_date,
                    end_date,
                    int(salary_cents),
                    '{"source":"manual","changes":["create"]}',
                    created_by,
                ),
            )
            conn.commit()

        return jsonify(
            {
                "ok": True,
                "employee": {
                    "id": employee_id,
                    "full_name": full_name,
                    "email": email,
                    "position": position,
                    "employee_code": employee_code,
                },
                "contract": {
                    "id": contract_id,
                    "title": title,
                    "contract_type": contract_type,
                    "start_date": start_date,
                    "end_date": end_date,
                    "salary_cents": int(salary_cents),
                    "currency": currency,
                    "status": "draft",
                    "current_version_number": 1,
                },
            }
        )
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Contract PDF ----------
def _contract_pdf_path(contract_id: str, version_number: int) -> Path:
    """Path under FILES_DIR for a contract version PDF (uploaded or generated)."""
    return FILES_DIR / "contracts" / contract_id / f"v{version_number}.pdf"


@app.route("/api/contracts/<id>/pdf", methods=["GET"])
def contract_pdf(id):
    try:
        from flask import Response
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT c.id, c.title, c.current_version_number, c.end_date
                FROM contracts c
                WHERE c.id = %s LIMIT 1
            """, (id,))
            rows = cur.fetchall()
        if not rows:
            return "Contract not found", 404
        contract_row = rows[0]
        version_num = contract_row["current_version_number"] or 1
        # Always generate PDF from DB (signatures, terms, etc.) so updated signatory/employee data is reflected.
        viewer_email = (request.args.get("email") or "").strip().lower()
        with get_db() as (conn, cur):
            try:
                cur.execute("""
                    SELECT c.id, c.title, c.contract_type, c.start_date, c.end_date,
                        c.salary_cents, c.currency, c.status, c.current_version_number,
                        c.body_text,
                        u.full_name AS employee_name, u.position AS employee_position,
                        u.email AS employee_email,
                        c.employee_signature_data, c.employee_signed_at
                    FROM contracts c
                    JOIN users u ON u.id = c.employee_id
                    WHERE c.id = %s LIMIT 1
                """, (id,))
            except Exception as col_err:
                if getattr(col_err, "args", [None])[0] == 1054:
                    cur.execute("""
                        SELECT c.id, c.title, c.contract_type, c.start_date, c.end_date,
                            c.salary_cents, c.currency, c.status, c.current_version_number,
                            u.full_name AS employee_name, u.position AS employee_position,
                            u.email AS employee_email,
                            c.employee_signature_data, c.employee_signed_at
                        FROM contracts c
                        JOIN users u ON u.id = c.employee_id
                        WHERE c.id = %s LIMIT 1
                    """, (id,))
                else:
                    raise
            rows = cur.fetchall()
        contract = dict(rows[0])
        if "body_text" not in contract:
            contract["body_text"] = None
        # Ensure Signatory 1 & 2 (CEO/President) exist for this contract before building PDF, so the first view is already correct.
        signatories = []
        try:
            with get_db() as (conn, cur2):
                cur2.execute(
                    "SELECT id FROM contract_versions WHERE contract_id = %s AND version_number = %s LIMIT 1",
                    (id, version_num),
                )
                ver_rows = cur2.fetchall()
            version_id = ver_rows[0]["id"] if ver_rows else None
            # If no signatories yet, create the default CEO/President signatories for this contract
            with get_db() as (conn, cur2):
                cur2.execute("SELECT id FROM signatories WHERE contract_id = %s", (id,))
                existing = cur2.fetchall()
            if not existing:
                # Reuse the same default-creation logic as recipients/email-signatories
                with get_db() as (conn, cur2):
                    cur2.execute("SELECT id, full_name, email, position FROM users WHERE email IN (%s,%s)", ("suariojohnrodmhar52@gmail.com", "randomexg@gmail.com"))
                    rows = cur2.fetchall()
                defaults = {r["email"]: r for r in rows}
                signatory_users = [
                    defaults.get("suariojohnrodmhar52@gmail.com"),
                    defaults.get("randomexg@gmail.com"),
                ]
                with get_db() as (conn, cur2):
                    if signatory_users[0] is None:
                        cur2.execute(
                            "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                            (_DEFAULT_SIGNATORY_1_ID, "suariojohnrodmhar52@gmail.com", "John Suario", "CEO"),
                        )
                    if signatory_users[1] is None:
                        cur2.execute(
                            "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                            (_DEFAULT_SIGNATORY_2_ID, "randomexg@gmail.com", "Rod Mhar", "President"),
                        )
                    conn.commit()
                with get_db() as (conn, cur2):
                    cur2.execute("SELECT id, full_name, email, position FROM users WHERE email IN (%s,%s)", ("suariojohnrodmhar52@gmail.com", "randomexg@gmail.com"))
                    rows = cur2.fetchall()
                by_email = {r["email"]: r for r in rows}
                ordered_defaults = [
                    by_email.get("suariojohnrodmhar52@gmail.com"),
                    by_email.get("randomexg@gmail.com"),
                ]
                for i, su in enumerate([u for u in ordered_defaults if u is not None]):
                    signatory_id = str(uuid.uuid4())
                    with get_db() as (conn, cur2):
                        cur2.execute(
                            "INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, %s, %s)",
                            (signatory_id, id, su["id"], i + 1, "pending"),
                        )
                        if version_id:
                            slot_id = str(uuid.uuid4())
                            cur2.execute(
                                "INSERT INTO signature_slots (id, contract_version_id, signatory_id, page_number, x, y, width, height, label) VALUES (%s, %s, %s, 1, 100, 100, 200, 60, %s)",
                                (slot_id, version_id, signatory_id, f"Signatory {i + 1}"),
                            )
                        conn.commit()
            # Now read signatories for this contract/version. Avoid duplicate-slot rows by
            # fetching signatories once and signatures separately into a dict.
            if version_id:
                with get_db() as (conn, cur3):
                    cur3.execute(
                        """
                        SELECT s.id AS signatory_id, s.order_index, s.status AS signatory_status,
                            u.full_name AS signatory_name,
                            u.email AS signatory_email,
                            u.position AS signatory_position
                        FROM signatories s
                        JOIN users u ON u.id = s.user_id
                        WHERE s.contract_id = %s
                        ORDER BY s.order_index
                        """,
                        (id,),
                    )
                    sig_rows = cur3.fetchall()
                    signatories = [dict(r) for r in sig_rows]
                signatures_by_signatory = {}
                with get_db() as (conn, cur3):
                    cur3.execute(
                        """
                        SELECT ss.signatory_id, sig.signature_data, sig.signed_at
                        FROM signature_slots ss
                        LEFT JOIN signatures sig ON sig.signature_slot_id = ss.id
                        WHERE ss.contract_version_id = %s
                        """,
                        (version_id,),
                    )
                    rows = cur3.fetchall()
                for r in rows:
                    if not r.get("signature_data"):
                        continue
                    sid = r.get("signatory_id")
                    prev = signatures_by_signatory.get(sid)
                    if not prev or (r.get("signed_at") and prev.get("signed_at") and r["signed_at"] > prev["signed_at"]) or (r.get("signed_at") and not prev.get("signed_at")):
                        signatures_by_signatory[sid] = {"signature_data": r.get("signature_data"), "signed_at": r.get("signed_at")}
                for s in signatories:
                    s["signature_data"] = (signatures_by_signatory.get(s["signatory_id"]) or {}).get("signature_data")
        except Exception:
            signatories = []
        viewer_norm = viewer_email or None
        processed = []
        for row in signatories:
            email_norm = (row.get("signatory_email") or "").strip().lower()
            is_viewer = bool(viewer_norm and email_norm == viewer_norm)
            is_approved = row.get("signatory_status") == "approved"
            # Show signature to its owner immediately, and to everyone else only after approval
            visible_sig = row.get("signature_data") if (is_approved or is_viewer) else None
            processed.append({
                "order_index": row["order_index"],
                "signatory_name": row.get("signatory_name"),
                "signatory_email": row.get("signatory_email"),
                "signatory_position": row.get("signatory_position"),
                "signature_data": visible_sig,
            })
        end_val = contract.get("end_date")
        contract_year = end_val.year if hasattr(end_val, "year") else int(str(end_val or "")[:4] or datetime.now().year)
        pdf_bytes = build_contract_pdf(contract, processed)
        # Best-effort: archive generated PDF to R2
        _upload_pdf_to_r2(id, version_num, pdf_bytes)
        # Prevent browser/proxy caching so signatures/status always reflect latest DB state
        return Response(
            pdf_bytes,
            mimetype="application/pdf",
            headers={
                "Content-Disposition": f'inline; filename="{id}-{contract_year}.pdf"',
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
                "Expires": "0",
            },
        )
    except Exception as e:
        app.logger.exception(e)
        body = {"ok": False, "message": "Internal server error"}
        if os.environ.get("FLASK_DEBUG") == "1":
            body["detail"] = str(e)
        return jsonify(body), 500


@app.route("/api/contracts/<id>/pdf", methods=["PUT"])
def replace_contract_pdf(id):
    """Upload a PDF to replace the current contract document (manual change by admin)."""
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT id, current_version_number FROM contracts WHERE id = %s LIMIT 1", (id,))
            rows = cur.fetchall()
        if not rows:
            return jsonify({"error": "Contract not found"}), 404
        version_num = rows[0]["current_version_number"] or 1
        file = request.files.get("file")
        if not file or file.filename == "":
            return jsonify({"error": "No file provided. Use form field 'file' with a PDF."}), 400
        if not (file.filename or "").lower().endswith(".pdf"):
            return jsonify({"error": "File must be a PDF."}), 400
        pdf_bytes = file.read()
        if len(pdf_bytes) < 100:
            return jsonify({"error": "File too small to be a valid PDF."}), 400
        if pdf_bytes[:4] != b"%PDF":
            return jsonify({"error": "File does not appear to be a PDF."}), 400
        # Persist to local disk for backwards compatibility
        pdf_file = _contract_pdf_path(id, version_num)
        pdf_file.parent.mkdir(parents=True, exist_ok=True)
        with open(pdf_file, "wb") as f:
            f.write(pdf_bytes)
        # Best-effort: also upload this uploaded PDF to R2
        _upload_pdf_to_r2(id, version_num, pdf_bytes)
        return jsonify({"ok": True, "message": "Contract document replaced."})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Timeline ----------
@app.route("/api/contracts/<id>/timeline", methods=["GET"])
def contract_timeline(id):
    try:
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT version_number, summary, start_date, end_date, salary_cents, changes_json, created_at
                FROM contract_versions WHERE contract_id = %s ORDER BY version_number ASC
            """, (id,))
            versions = cur.fetchall()
            cur.execute("""
                SELECT er.decision, er.comment, er.reviewed_at, u.full_name AS employee_name
                FROM employee_reviews er
                JOIN users u ON u.id = er.employee_id
                JOIN contract_versions cv ON cv.id = er.contract_version_id
                WHERE cv.contract_id = %s ORDER BY er.reviewed_at ASC
            """, (id,))
            reviews = cur.fetchall()
            cur.execute("""
                SELECT s.order_index, s.status, s.decided_at, s.comment, u.full_name AS signatory_name
                FROM signatories s JOIN users u ON u.id = s.user_id
                WHERE s.contract_id = %s ORDER BY s.order_index ASC
            """, (id,))
            signatory_progress = cur.fetchall()
        return jsonify({
            "contractId": id,
            "versions": [{**v, "start_date": format_date_only(v["start_date"]), "end_date": format_date_only(v["end_date"]), "created_at": format_date_only(v["created_at"])} for v in versions],
            "reviews": [{**r, "reviewed_at": format_date_only(r["reviewed_at"])} for r in reviews],
            "signatoryProgress": [{**s, "decided_at": format_date_only(s["decided_at"])} for s in signatory_progress],
        })
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Terms ----------
@app.route("/api/contracts/<id>/terms", methods=["GET"])
def contract_terms(id):
    try:
        with get_db() as (conn, cur):
            try:
                cur.execute("""
                    SELECT c.salary_cents, c.currency, c.start_date, c.end_date, c.body_text,
                        u.full_name AS employee_name, u.position AS employee_position
                    FROM contracts c JOIN users u ON u.id = c.employee_id
                    WHERE c.id = %s LIMIT 1
                """, (id,))
            except Exception as col_err:
                if getattr(col_err, "args", [None])[0] == 1054:  # Unknown column
                    cur.execute("""
                        SELECT c.salary_cents, c.currency, c.start_date, c.end_date,
                            u.full_name AS employee_name, u.position AS employee_position
                        FROM contracts c JOIN users u ON u.id = c.employee_id
                        WHERE c.id = %s LIMIT 1
                    """, (id,))
                else:
                    raise
            rows = cur.fetchall()
        if not rows:
            return jsonify({"error": "Contract not found"}), 404
        r = rows[0]
        salary_cents = r.get("salary_cents")
        salary_fmt = f"{r.get('currency') or 'PHP'} {int(salary_cents or 0) / 100:,.2f}"
        raw_body = r.get("body_text")
        body_text = raw_body or "" if isinstance(raw_body, (str, type(None))) else ""

        # On-demand migration: if this contract body is empty or legacy, rebuild it
        if not body_text or _is_legacy_contract_body(body_text):
            try:
                new_body = _build_new_contract_body(
                    employee_name=r.get("employee_name"),
                    position=r.get("employee_position"),
                    start_date=r.get("start_date"),
                    end_date=r.get("end_date"),
                    salary_cents=salary_cents,
                    currency=r.get("currency") or "PHP",
                )
                ensure_body_text_column()
                with get_db() as (conn, cur):
                    cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (new_body, id))
                    conn.commit()
                body_text = new_body
            except Exception:
                # If migration fails, fall back to whatever body_text we had
                body_text = body_text or ""

        return jsonify({
            "salary_cents": salary_cents,
            "currency": r.get("currency") or "PHP",
            "salary_formatted": salary_fmt,
            "start_date": format_date_only(r.get("start_date")) or "",
            "end_date": format_date_only(r.get("end_date")) or "",
            "employee_name": r.get("employee_name") or "",
            "role": (r.get("employee_position") or "").strip() or "—",
            "body_text": body_text,
        })
    except Exception as e:
        app.logger.exception(e)
        body = {"ok": False, "message": "Internal server error"}
        if os.environ.get("FLASK_DEBUG") == "1":
            body["detail"] = str(e)
        return jsonify(body), 500


# ---------- AI Chat ----------
@app.route("/api/contracts/<id>/ai-chat", methods=["POST"])
def ai_chat(id):
    try:
        api_key = os.environ.get("OPENAI_API_KEY")
        if not api_key:
            return jsonify({"error": "OPENAI_API_KEY not set. Add it to .env and restart the server."}), 503
        data = request.get_json() or {}
        message = data.get("message")
        history = data.get("history", [])
        if not message or not isinstance(message, str):
            return jsonify({"error": "message required"}), 400
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT
                    c.salary_cents,
                    c.currency,
                    c.start_date,
                    c.end_date,
                    c.body_text,
                    u.position,
                    u.full_name AS employee_name
                FROM contracts c
                JOIN users u ON u.id = c.employee_id
                WHERE c.id = %s
                LIMIT 1
            """, (id,))
            rows = cur.fetchall()
        if not rows:
            return jsonify({"error": "Contract not found"}), 404
        cur_row = rows[0]
        salary_cents_val = cur_row.get("salary_cents")
        salary_fmt = f"{cur_row.get('currency') or 'PHP'} {int(salary_cents_val or 0) / 100:,.2f}"
        today = today_iso()
        one_year_from_today = add_years_iso(today, 1)
        end_date_val = cur_row.get("end_date")
        end_date_str = str(end_date_val)[:10] if end_date_val and str(end_date_val) != "None" else ""
        body_text = (cur_row.get("body_text") or "").strip()
        employee_name = (cur_row.get("employee_name") or "").strip() or "the employee"
        system_content = f"""You are an assistant that helps modify and explain employment contracts.

Current structured terms:
- Salary: {salary_fmt}
- End date: {end_date_str}
- Role/Position: {cur_row.get('position') or 'Not set'}

Current contract HTML content for {employee_name} is between the markers below.
You may read and rewrite it as needed when the user asks to change the contract text (add clauses, add WHEREAS statements, adjust paragraphs, etc.), but keep it as valid HTML and preserve the overall professional format (intro, WHEREAS, numbered sections, signatures).

IMPORTANT:
- NEVER paste or echo the full contract back in your reply.
- In your visible reply, only describe the changes in natural language (what will be added, removed, or modified).
- If you reference text, quote at most one short sentence per clause, not the whole document.

<<<CONTRACT_HTML_START>>>
{body_text}
<<<CONTRACT_HTML_END>>>

Today's date is {today}. When the user asks to extend the end date by N year(s) (\"add a year\", \"extend by 3 years\", \"increase the end date by 5 years\"), use the CURRENT end date as the base if it exists; otherwise use today's date. For example, if the current end date is {end_date_str} and the user says \"extend by 1 year\", the new end date should be exactly one year after {end_date_str}.

When the user asks for changes, reply in a short, professional way and in your reply include a JSON block (on a single line, no markdown code fence) with the suggested changes. Use this exact format only when you are suggesting updates to the numeric/date/role fields and/or the full contract body:
{{"salary_cents": number or null, "end_date": "YYYY-MM-DD" or null, "position": "string" or null, "body_text": "string" or null}}
- salary_cents: new annual salary in cents (e.g. 13000000 for $130,000), or null to keep current.
- end_date: new end date YYYY-MM-DD. For "extend by one year" use {one_year_from_today}. Otherwise, or null, to keep current.
- position: new role/position title, or null to keep current.
- body_text: the full, updated contract HTML (not just a diff), or null to keep current.
Only include the JSON line when you are actually suggesting one or more of these four changes; otherwise omit it."""
        client = OpenAI(api_key=api_key)
        messages = [{"role": "system", "content": system_content}] + [{"role": h.get("role"), "content": h.get("content", "")} for h in history[-10:]] + [{"role": "user", "content": message}]
        completion = client.chat.completions.create(model="gpt-4o-mini", messages=messages, max_tokens=500)
        reply = (completion.choices[0].message.content or "").strip()

        # Try to find a JSON object with salary_cents/end_date/position anywhere in the reply,
        # even if it's indented or wrapped in extra text/markdown.
        import json
        suggested_changes = None
        for raw_line in reply.split("\n"):
            line = raw_line.strip()
            if not line:
                continue
            # Strip common markdown wrappers like ```json and ``` as well as bullets.
            if line.startswith("```"):
                line = line.lstrip("`").strip()
            if line.startswith(("-", "*")):
                line = line[1:].strip()
            # Find the first '{' and last '}' to extract a JSON object substring.
            start = line.find("{")
            end = line.rfind("}")
            if start == -1 or end == -1 or end <= start:
                continue
            candidate = line[start : end + 1]
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, dict) and (
                    "salary_cents" in parsed
                    or "end_date" in parsed
                    or "position" in parsed
                    or "body_text" in parsed
                ):
                    suggested_changes = parsed
                    break
            except Exception:
                continue

        # Remove any line that contains that JSON object so the user doesn't see raw JSON.
        reply_lines = [ln for ln in reply.split("\n") if ln.strip()]
        cleaned_lines = []
        for ln in reply_lines:
            s = ln.strip()
            remove = False
            # Same extraction logic as above to see if this line is just the JSON block.
            start = s.find("{")
            end = s.rfind("}")
            if start != -1 and end != -1 and end > start:
                candidate = s[start : end + 1]
                try:
                    j = json.loads(candidate)
                    if isinstance(j, dict) and (
                        "salary_cents" in j
                        or "end_date" in j
                        or "position" in j
                        or "body_text" in j
                    ):
                        remove = True
                except Exception:
                    pass
            if not remove:
                cleaned_lines.append(ln)
        reply = "\n".join(cleaned_lines).strip()
        msg_lower = message.lower()
        years_to_add = None
        # Look for "extend ... 5 year(s)" or "5 year(s) ... extend"
        m = re.search(
            r"\b(extend|add|increase)\b.*\b(\d+)\s*years?\b|\b(\d+)\s*years?\b.*\b(extend|add|increase)\b",
            msg_lower,
        )
        if m:
            n = m.group(2) or m.group(3)
            try:
                years_to_add = max(1, int(n))
            except ValueError:
                years_to_add = 1
        # Fallback: "extend by a year" / "extend end date by one year"
        elif re.search(r"\b(extend|add|increase)\b.*\byear\b|\byear\b.*\b(extend|add|increase)\b", msg_lower):
            years_to_add = 1
        if years_to_add:
            # Use current end date as the base when available; otherwise fall back to today
            base_iso = end_date_str or today
            new_end = add_years_iso(base_iso, years_to_add)
            # If the model didn't produce JSON, still provide a minimal suggestedChanges payload
            if suggested_changes is None:
                suggested_changes = {"salary_cents": None, "end_date": new_end, "position": None}
            else:
                suggested_changes = {**suggested_changes, "end_date": new_end}

        # When we have suggested changes, append a clean "Current → New" summary to the reply
        if suggested_changes:
            current_position = (cur_row.get("position") or "").strip() or "—"
            end_date_display = format_date_only(end_date_str) if end_date_str else "—"
            parts = []
            if suggested_changes.get("salary_cents") is not None and isinstance(suggested_changes["salary_cents"], (int, float)):
                new_sal = int(suggested_changes["salary_cents"]) / 100
                new_sal_fmt = f"{cur_row.get('currency') or 'PHP'} {new_sal:,.2f}"
                parts.append(f"Salary: {salary_fmt} → {new_sal_fmt}")
            if suggested_changes.get("end_date"):
                new_ed = str(suggested_changes["end_date"])[:10]
                new_ed_fmt = format_date_only(new_ed) if re.match(r"^\d{4}-\d{2}-\d{2}$", new_ed) else new_ed
                parts.append(f"End date: {end_date_display} → {new_ed_fmt}")
            if suggested_changes.get("position") is not None and str(suggested_changes.get("position", "")).strip():
                parts.append(f"Position: {current_position} → {suggested_changes['position'].strip()}")
            if parts:
                reply = (reply + "\n\n**Changes:**\n" + "\n".join("- " + p for p in parts)).strip()

        return jsonify({"reply": reply, "suggestedChanges": suggested_changes})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Apply terms ----------
@app.route("/api/contracts/<id>/terms", methods=["PATCH"])
def apply_terms(id):
    try:
        data = request.get_json() or {}
        salary_cents = data.get("salary_cents")
        end_date = data.get("end_date")
        position = data.get("position")
        body_text = data.get("body_text")
        with get_db() as (conn, cur):
            cur.execute(
                "SELECT employee_id, current_version_number, title, start_date, end_date, salary_cents, created_by FROM contracts WHERE id = %s LIMIT 1",
                (id,),
            )
            rows = cur.fetchall()
        if not rows:
            return jsonify({"error": "Contract not found"}), 404
        contract = rows[0]
        employee_id = contract["employee_id"]
        updates = []
        params = []
        if isinstance(salary_cents, (int, float)) and salary_cents >= 0:
            updates.append("salary_cents = %s")
            params.append(int(salary_cents))
        if end_date and re.match(r"^\d{4}-\d{2}-\d{2}$", str(end_date)):
            updates.append("end_date = %s")
            params.append(str(end_date)[:10])
        if updates:
            params.append(id)
            with get_db() as (conn, cur):
                cur.execute(f"UPDATE contracts SET {', '.join(updates)} WHERE id = %s", params)
                conn.commit()
        if isinstance(position, str) and position.strip():
            with get_db() as (conn, cur):
                cur.execute("UPDATE users SET position = %s WHERE id = %s", (position.strip(), employee_id))
                conn.commit()
        if body_text is not None and isinstance(body_text, str):
            ensure_body_text_column()
            try:
                with get_db() as (conn, cur):
                    cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (body_text or None, id))
                    conn.commit()
            except Exception as update_err:
                err_code = getattr(update_err, "args", [None])[0] if getattr(update_err, "args", None) else None
                err_msg = str(update_err).lower()
                if err_code == 1054 or "unknown column" in err_msg:
                    ensure_body_text_column()
                    with get_db() as (conn, cur):
                        cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (body_text or None, id))
                        conn.commit()
                elif "data too long" in err_msg or err_code == 1406:
                    with get_db() as (conn, cur):
                        cur.execute("ALTER TABLE contracts MODIFY COLUMN body_text LONGTEXT NULL")
                        conn.commit()
                    with get_db() as (conn, cur):
                        cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (body_text or None, id))
                        conn.commit()
                else:
                    raise
            # Remove uploaded PDF so the generated PDF (with new body) is shown
            pdf_file = _contract_pdf_path(id, contract["current_version_number"] or 1)
            if pdf_file.is_file():
                try:
                    pdf_file.unlink()
                except OSError:
                    pass

            # Parse edited document and update structured Current Terms (salary, position, start/end date)
            parsed = _parse_terms_from_body_html(body_text)
            if parsed:
                with get_db() as (conn, cur):
                    if "start_date" in parsed and re.match(r"^\d{4}-\d{2}-\d{2}$", parsed["start_date"]):
                        cur.execute("UPDATE contracts SET start_date = %s WHERE id = %s", (parsed["start_date"], id))
                    if "end_date" in parsed and re.match(r"^\d{4}-\d{2}-\d{2}$", parsed["end_date"]):
                        cur.execute("UPDATE contracts SET end_date = %s WHERE id = %s", (parsed["end_date"], id))
                    if "salary_cents" in parsed and isinstance(parsed["salary_cents"], int) and parsed["salary_cents"] >= 0:
                        cur.execute("UPDATE contracts SET salary_cents = %s WHERE id = %s", (parsed["salary_cents"], id))
                    if "position" in parsed and parsed["position"]:
                        cur.execute("UPDATE users SET position = %s WHERE id = %s", (parsed["position"][:255], contract["employee_id"]))
                    conn.commit()

        has_changes = bool(updates) or (isinstance(position, str) and position.strip())

        # When body_text was saved, we will return updated terms so frontend can refresh Current Terms
        updated_terms = None
        if body_text is not None and isinstance(body_text, str):
            try:
                with get_db() as (conn, cur):
                    cur.execute("""
                        SELECT c.salary_cents, c.currency, c.start_date, c.end_date, c.body_text,
                            u.full_name AS employee_name, u.position AS employee_position
                        FROM contracts c JOIN users u ON u.id = c.employee_id WHERE c.id = %s LIMIT 1
                    """, (id,))
                    row = cur.fetchone()
                if row:
                    salary_fmt = f"{row.get('currency') or 'USD'} {int(row.get('salary_cents') or 0) / 100:,.2f}"
                    updated_terms = {
                        "salary_formatted": salary_fmt,
                        "start_date": format_date_only(row.get("start_date")) or "",
                        "end_date": format_date_only(row.get("end_date")) or "",
                        "role": (row.get("employee_position") or "").strip() or "—",
                        "employee_name": row.get("employee_name") or "",
                        "body_text": (row.get("body_text") or "").strip() or body_text,
                    }
            except Exception:
                pass
        # When applying only structured terms (no body_text sent), regenerate the stored document
        # from the canonical DB fields so the preview and Edit document stay in sync, regardless
        # of how the visible contract format evolves.
        if has_changes and body_text is None:
            ensure_body_text_column()
            # Fetch latest structured terms and employee info to build the document
            with get_db() as (conn, cur):
                cur.execute("""
                    SELECT c.salary_cents, c.currency, c.start_date, c.end_date,
                           u.full_name AS employee_name, u.position AS employee_position
                    FROM contracts c JOIN users u ON u.id = c.employee_id
                    WHERE c.id = %s LIMIT 1
                """, (id,))
                row = cur.fetchone()
            if row:
                new_body = _build_new_contract_body(
                    employee_name=row.get("employee_name"),
                    position=row.get("employee_position"),
                    start_date=row.get("start_date"),
                    end_date=row.get("end_date"),
                    salary_cents=row.get("salary_cents"),
                    currency=row.get("currency") or "PHP",
                )
                with get_db() as (conn, cur):
                    cur.execute("UPDATE contracts SET body_text = %s WHERE id = %s", (new_body, id))
                    conn.commit()
                # Remove uploaded PDF so preview uses generated PDF from body_text
                pdf_file = _contract_pdf_path(id, contract["current_version_number"] or 1)
                if pdf_file.is_file():
                    try:
                        pdf_file.unlink()
                    except OSError:
                        pass
        if has_changes:
            new_ver = (contract["current_version_number"] or 1) + 1
            old_ver = contract["current_version_number"] or 1
            with get_db() as (conn, cur):
                cur.execute("SELECT start_date, end_date, salary_cents FROM contracts WHERE id = %s LIMIT 1", (id,))
                updated = cur.fetchall()
            c = updated[0] if updated else contract
            version_id = f"ver_{id}_v{new_ver}"
            summary = "Applied changes: " + ("terms updated " if updates else "") + ("role updated" if position else "")
            with get_db() as (conn, cur):
                cur.execute("""
                    INSERT INTO contract_versions (id, contract_id, version_number, pdf_path, summary, start_date, end_date, salary_cents, changes_json, created_by)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """, (version_id, id, new_ver, f"contracts/{id}/v{new_ver}.pdf", summary.strip(), c["start_date"], c["end_date"], c["salary_cents"], '{"source":"ai"}', contract["created_by"]))
                # Carry forward signature slots + signatures from previous version so signatures don't "disappear" after AI edits.
                prev_version_id = f"ver_{id}_v{old_ver}"
                # If the new version already has slots (e.g., signatory added after version creation),
                # do not duplicate. We'll only create missing slots per signatory_id.
                cur.execute("SELECT signatory_id FROM signature_slots WHERE contract_version_id = %s", (version_id,))
                existing_new = {r["signatory_id"] for r in cur.fetchall()}
                cur.execute(
                    "SELECT id, signatory_id, page_number, x, y, width, height, label FROM signature_slots WHERE contract_version_id = %s",
                    (prev_version_id,),
                )
                prev_slots = cur.fetchall()
                old_to_new_slot = {}
                for ss in prev_slots:
                    if ss["signatory_id"] in existing_new:
                        continue
                    new_slot_id = str(uuid.uuid4())
                    old_to_new_slot[ss["id"]] = new_slot_id
                    cur.execute(
                        """
                        INSERT INTO signature_slots
                          (id, contract_version_id, signatory_id, page_number, x, y, width, height, label)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            new_slot_id,
                            version_id,
                            ss["signatory_id"],
                            ss["page_number"],
                            ss["x"],
                            ss["y"],
                            ss["width"],
                            ss["height"],
                            ss["label"],
                        ),
                    )
                if old_to_new_slot:
                    placeholders = ",".join(["%s"] * len(old_to_new_slot))
                    cur.execute(
                        f"SELECT id, signature_slot_id, signed_by, signature_data, signed_at FROM signatures WHERE signature_slot_id IN ({placeholders})",
                        list(old_to_new_slot.keys()),
                    )
                    prev_sigs = cur.fetchall()
                    for sig in prev_sigs:
                        new_sig_id = str(uuid.uuid4())
                        new_slot_id = old_to_new_slot.get(sig["signature_slot_id"])
                        if not new_slot_id:
                            continue
                        cur.execute(
                            """
                            INSERT INTO signatures (id, signature_slot_id, signed_by, signature_data, signed_at)
                            VALUES (%s, %s, %s, %s, %s)
                            """,
                            (
                                new_sig_id,
                                new_slot_id,
                                sig["signed_by"],
                                sig["signature_data"],
                                sig["signed_at"],
                            ),
                        )
                cur.execute("UPDATE contracts SET current_version_number = %s WHERE id = %s", (new_ver, id))
                conn.commit()
        out = {"ok": True}
        if updated_terms is not None:
            out["terms"] = updated_terms
        return jsonify(out)
    except Exception as e:
        app.logger.exception(e)
        body = {"ok": False, "message": "Internal server error"}
        if os.environ.get("FLASK_DEBUG") == "1":
            body["detail"] = str(e)
        return jsonify(body), 500


# Default signatory user IDs used when no signatory users exist (so Recipient List always has Signatory 1 & 2)
_DEFAULT_SIGNATORY_1_ID = "usr_default_signatory_1"
_DEFAULT_SIGNATORY_2_ID = "usr_default_signatory_2"


# ---------- Recipients ----------
@app.route("/api/contracts/<id>/recipients", methods=["GET"])
def recipients(id):
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT employee_id, current_version_number FROM contracts WHERE id = %s LIMIT 1", (id,))
            contract_rows = cur.fetchall()
        if not contract_rows:
            return jsonify({"error": "Contract not found"}), 404
        contract_row = contract_rows[0]
        version_num = contract_row.get("current_version_number")
        if version_num is None:
            version_num = 1
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM contract_versions WHERE contract_id = %s AND version_number = %s LIMIT 1", (id, version_num))
            ver_rows = cur.fetchall()
        version_id = ver_rows[0]["id"] if ver_rows else None
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM signatories WHERE contract_id = %s", (id,))
            existing = cur.fetchall()
        # Always ensure default Signatory 1 & 2 exist when none exist (even if no version yet)
        if not existing:
            # Only use the global default CEO/President signatories for slots 1 and 2
            with get_db() as (conn, cur):
                cur.execute("SELECT id, full_name, email, position FROM users WHERE email IN (%s,%s)", ("suariojohnrodmhar52@gmail.com", "randomexg@gmail.com"))
                rows = cur.fetchall()
            # Map by email to ensure correct ordering
            defaults = {}
            for r in rows:
                defaults[r["email"]] = r
            signatory_users = [
                defaults.get("suariojohnrodmhar52@gmail.com"),
                defaults.get("randomexg@gmail.com"),
            ]
            # Create missing default users if necessary
            with get_db() as (conn, cur):
                if signatory_users[0] is None:
                    cur.execute(
                        "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                        (_DEFAULT_SIGNATORY_1_ID, "suariojohnrodmhar52@gmail.com", "John Suario", "CEO"),
                    )
                if signatory_users[1] is None:
                    cur.execute(
                        "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                        (_DEFAULT_SIGNATORY_2_ID, "randomexg@gmail.com", "Rod Mhar", "President"),
                    )
                conn.commit()
            with get_db() as (conn, cur):
                cur.execute("SELECT id, full_name, email, position FROM users WHERE email IN (%s,%s)", ("suariojohnrodmhar52@gmail.com", "randomexg@gmail.com"))
                rows = cur.fetchall()
            rows_by_email = {r["email"]: r for r in rows}
            signatory_users = [
                rows_by_email.get("suariojohnrodmhar52@gmail.com"),
                rows_by_email.get("randomexg@gmail.com"),
            ]
            for i, su in enumerate([u for u in signatory_users if u is not None]):
                signatory_id = str(uuid.uuid4())
                with get_db() as (conn, cur):
                    cur.execute(
                        "INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, %s, %s)",
                        (signatory_id, id, su["id"], i + 1, "pending"),
                    )
                    conn.commit()
                if version_id:
                    slot_id = str(uuid.uuid4())
                    with get_db() as (conn, cur):
                        cur.execute(
                            "INSERT INTO signature_slots (id, contract_version_id, signatory_id, page_number, x, y, width, height, label) VALUES (%s, %s, %s, 1, 100, 100, 200, 60, %s)",
                            (slot_id, version_id, signatory_id, f"Signatory {i + 1}"),
                        )
                        conn.commit()
        with get_db() as (conn, cur):
            employee_id = contract_row.get("employee_id")
            if employee_id is not None:
                employee_id = str(employee_id).strip()
            emp_rows = []
            if employee_id:
                cur.execute("SELECT id AS user_id, full_name, email, position FROM users WHERE id = %s LIMIT 1", (employee_id,))
                emp_rows = cur.fetchall()
            cur.execute("""
                SELECT s.id AS signatory_id, s.user_id, s.order_index,
                    u.full_name AS full_name,
                    u.email AS email,
                    u.position AS position
                FROM signatories s JOIN users u ON u.id = s.user_id
                WHERE s.contract_id = %s ORDER BY s.order_index
            """, (id,))
            sig_rows = cur.fetchall()
        employee = {"user_id": emp_rows[0]["user_id"], "full_name": emp_rows[0]["full_name"], "email": emp_rows[0]["email"], "position": emp_rows[0].get("position")} if emp_rows else None
        signatories = [{"signatory_id": r["signatory_id"], "user_id": r["user_id"], "order_index": r["order_index"], "full_name": r["full_name"], "email": r["email"], "position": r.get("position")} for r in sig_rows]
        return jsonify({"employee": employee, "signatories": signatories})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Update user ----------
@app.route("/api/users/<id>", methods=["PATCH"])
def update_user(id):
    try:
        data = request.get_json() or {}
        full_name = data.get("full_name")
        email = data.get("email")
        position = data.get("position")
        updates = []
        params = []
        if isinstance(full_name, str) and full_name.strip():
            updates.append("full_name = %s")
            params.append(full_name.strip())
        if isinstance(email, str) and email.strip():
            updates.append("email = %s")
            params.append(email.strip())
        if isinstance(position, str) and position.strip():
            updates.append("position = %s")
            params.append(position.strip())
        if not updates:
            return jsonify({"error": "Provide full_name and/or email"}), 400
        params.append(id)
        with get_db() as (conn, cur):
            cur.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = %s", params)
            conn.commit()
            if cur.rowcount == 0:
                return jsonify({"error": "User not found"}), 404
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


@app.route("/api/users/<id>", methods=["DELETE"])
def delete_user(id):
    """Delete a user and all related records for that employee.

    Because several tables reference users without ON DELETE CASCADE, we
    explicitly clean up dependent rows before deleting the user.
    """
    try:
        with get_db() as (conn, cur):
            # Remove signatures drawn by this user (employee or signatory)
            cur.execute("DELETE FROM signatures WHERE signed_by = %s", (id,))
            # Remove employee review records
            cur.execute("DELETE FROM employee_reviews WHERE employee_id = %s", (id,))
            # Remove signatory rows for this user; this also cascades to signature_slots
            cur.execute("DELETE FROM signatories WHERE user_id = %s", (id,))
            # Null out references in emails and audit logs
            cur.execute("UPDATE emails SET recipient_user_id = NULL WHERE recipient_user_id = %s", (id,))
            cur.execute("UPDATE audit_logs SET actor_user_id = NULL WHERE actor_user_id = %s", (id,))
            # Delete any contracts that this user owns as employee or originally created
            # (cascades to contract_versions, signatories, signature_slots, emails, etc.)
            cur.execute("DELETE FROM contracts WHERE employee_id = %s OR created_by = %s", (id, id))
            # Finally delete the user record itself
            cur.execute("DELETE FROM users WHERE id = %s", (id,))
            conn.commit()
            if cur.rowcount == 0:
                return jsonify({"error": "User not found"}), 404
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500

# ---------- Add signatory ----------
@app.route("/api/contracts/<contract_id>/signatories", methods=["POST"])
def add_signatory(contract_id):
    try:
        data = request.get_json() or {}
        email = data.get("email")
        full_name = data.get("full_name")
        position = data.get("position")
        if not email or not str(email).strip():
            return jsonify({"error": "email required"}), 400
        name = full_name.strip() if isinstance(full_name, str) and full_name.strip() else "Signatory"
        position_clean = position.strip() if isinstance(position, str) and position.strip() else None
        with get_db() as (conn, cur):
            cur.execute("SELECT id, current_version_number FROM contracts WHERE id = %s LIMIT 1", (contract_id,))
            c_rows = cur.fetchall()
        if not c_rows:
            return jsonify({"error": "Contract not found"}), 404
        version_num = c_rows[0]["current_version_number"]
        # Enforce a maximum of 5 signatories per contract
        with get_db() as (conn, cur):
            cur.execute("SELECT COUNT(*) AS n FROM signatories WHERE contract_id = %s", (contract_id,))
            count_row = cur.fetchone()
        if (count_row.get("n") or 0) >= 5:
            return jsonify({"ok": False, "error": "A maximum of 5 signatories is allowed for this contract."}), 400
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM contract_versions WHERE contract_id = %s AND version_number = %s LIMIT 1", (contract_id, version_num))
            ver_rows = cur.fetchall()
        version_id = ver_rows[0]["id"] if ver_rows else None
        email_trim = str(email).strip().lower()
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM users WHERE email = %s LIMIT 1", (email_trim,))
            existing_user = cur.fetchall()
        if existing_user:
            user_id = existing_user[0]["id"]
            with get_db() as (conn, cur):
                if position_clean:
                    cur.execute(
                        "UPDATE users SET full_name = %s, role = 'signatory', position = %s WHERE id = %s",
                        (name, position_clean, user_id),
                    )
                else:
                    cur.execute(
                        "UPDATE users SET full_name = %s, role = 'signatory' WHERE id = %s",
                        (name, user_id),
                    )
                conn.commit()
        else:
            user_id = str(uuid.uuid4())
            with get_db() as (conn, cur):
                cur.execute(
                    "INSERT INTO users (id, email, full_name, role, position, status) VALUES (%s, %s, %s, 'signatory', %s, 'active')",
                    (user_id, email_trim, name, position_clean),
                )
                conn.commit()
        with get_db() as (conn, cur):
            cur.execute("SELECT COALESCE(MAX(order_index), 0) AS n FROM signatories WHERE contract_id = %s", (contract_id,))
            max_order = cur.fetchone()
        order_index = (max_order["n"] or 0) + 1
        signatory_id = str(uuid.uuid4())
        with get_db() as (conn, cur):
            cur.execute("INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, %s, %s)", (signatory_id, contract_id, user_id, order_index, "pending"))
            if version_id:
                slot_id = str(uuid.uuid4())
                cur.execute(
                    "INSERT INTO signature_slots (id, contract_version_id, signatory_id, page_number, x, y, width, height, label) VALUES (%s, %s, %s, 1, 100, 100, 200, 60, %s)",
                    (slot_id, version_id, signatory_id, f"Signatory {order_index}"),
                )
            conn.commit()
        return jsonify({"ok": True, "signatory": {"signatory_id": signatory_id, "user_id": user_id, "order_index": order_index, "full_name": name, "email": email_trim}})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Delete signatory ----------
@app.route("/api/contracts/<contract_id>/signatories/<signatory_id>", methods=["DELETE"])
def delete_signatory(contract_id, signatory_id):
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT order_index FROM signatories WHERE id = %s AND contract_id = %s LIMIT 1", (signatory_id, contract_id))
            row = cur.fetchone()
            if not row:
                return jsonify({"error": "Signatory not found"}), 404
            if row["order_index"] in (1, 2):
                return jsonify({"error": "Signatory 1 and Signatory 2 cannot be deleted; you can only edit them."}), 400
            cur.execute("DELETE FROM signature_slots WHERE signatory_id = %s", (signatory_id,))
            cur.execute("DELETE FROM signatories WHERE id = %s AND contract_id = %s", (signatory_id, contract_id))
            conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Email signatories (return link) ----------
@app.route("/api/contracts/<contract_id>/email-signatories", methods=["POST"])
def email_signatories(contract_id):
    try:
        base_url = os.environ.get("APP_URL") or os.environ.get("VITE_APP_URL") or "http://localhost:3000"
        with get_db() as (conn, cur):
            cur.execute("SELECT id, current_version_number FROM contracts WHERE id = %s LIMIT 1", (contract_id,))
            c_rows = cur.fetchall()
        if not c_rows:
            return jsonify({"error": "Contract not found"}), 404
        version_num = c_rows[0]["current_version_number"]
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM contract_versions WHERE contract_id = %s AND version_number = %s LIMIT 1", (contract_id, version_num))
            ver_rows = cur.fetchall()
        version_id = ver_rows[0]["id"] if ver_rows else None
        # Use only the global default CEO/President signatories when auto-creating signatories
        with get_db() as (conn, cur):
            cur.execute("SELECT id, full_name, email FROM users WHERE email IN (%s,%s)", ("suariojohnrodmhar52@gmail.com", "randomexg@gmail.com"))
            rows = cur.fetchall()
        defaults = {r["email"]: r for r in rows}
        signatory_users = [
            defaults.get("suariojohnrodmhar52@gmail.com"),
            defaults.get("randomexg@gmail.com"),
        ]
        with get_db() as (conn, cur):
            if signatory_users[0] is None:
                cur.execute(
                    "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                    (_DEFAULT_SIGNATORY_1_ID, "suariojohnrodmhar52@gmail.com", "John Suario", "CEO"),
                )
            if signatory_users[1] is None:
                cur.execute(
                    "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                    (_DEFAULT_SIGNATORY_2_ID, "randomexg@gmail.com", "Rod Mhar", "President"),
                )
            conn.commit()
        with get_db() as (conn, cur):
            cur.execute("SELECT id, full_name, email FROM users WHERE email IN (%s,%s)", ("suariojohnrodmhar52@gmail.com", "randomexg@gmail.com"))
            rows = cur.fetchall()
        defaults = {r["email"]: r for r in rows}
        signatory_users = [
            defaults.get("suariojohnrodmhar52@gmail.com"),
            defaults.get("randomexg@gmail.com"),
        ]
        signatory_users = [u for u in signatory_users if u is not None]
        if not signatory_users:
            return jsonify({"error": "No default signatory users available."}), 400
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM signatories WHERE contract_id = %s", (contract_id,))
            existing = cur.fetchall()
        if not existing and version_id:
            for i, su in enumerate(signatory_users):
                signatory_id = str(uuid.uuid4())
                with get_db() as (conn, cur):
                    cur.execute("INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, %s, %s)", (signatory_id, contract_id, su["id"], i + 1, "pending"))
                    slot_id = str(uuid.uuid4())
                    cur.execute("INSERT INTO signature_slots (id, contract_version_id, signatory_id, page_number, x, y, width, height, label) VALUES (%s, %s, %s, 1, 100, 100, 200, 60, %s)", (slot_id, version_id, signatory_id, f"Signatory {i + 1}"))
                    conn.commit()
        link = f"{base_url}?view=signatoryApproval&contract={contract_id}"
        return jsonify({"ok": True, "link": link, "signatoryCount": len(signatory_users)})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


def _send_mail(to: str, subject: str, body: str) -> None:
    host = os.environ.get("SMTP_HOST")
    port = int(os.environ.get("SMTP_PORT", "587"))
    user = os.environ.get("SMTP_USER")
    password = os.environ.get("SMTP_PASSWORD")
    if not host or not user or not password:
        raise RuntimeError("SMTP not configured")
    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = user
    msg["To"] = to
    with smtplib.SMTP(host, port) as smtp:
        if port != 465:
            smtp.starttls()
        smtp.login(user, password)
        smtp.sendmail(user, [to], msg.as_string())


# ---------- Send signatory emails ----------
@app.route("/api/contracts/<contract_id>/send-signatory-emails", methods=["POST"])
def send_signatory_emails(contract_id):
    try:
        data = request.get_json() or {}
        subject = (data.get("subject") or "").strip() or "Action Required: Sign Employment Contract - SprintHR"
        body = (data.get("body") or "").strip() or "You have been designated as an authorized signatory for an employment contract. Please review and sign via the secure link below."
        base_url = os.environ.get("APP_URL") or os.environ.get("VITE_APP_URL") or "http://localhost:3000"
        with get_db() as (conn, cur):
            cur.execute("SELECT id, current_version_number FROM contracts WHERE id = %s LIMIT 1", (contract_id,))
            c_rows = cur.fetchall()
        if not c_rows:
            return jsonify({"error": "Contract not found"}), 404
        version_num = c_rows[0]["current_version_number"]
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM contract_versions WHERE contract_id = %s AND version_number = %s LIMIT 1", (contract_id, version_num))
            ver_rows = cur.fetchall()
        version_id = ver_rows[0]["id"] if ver_rows else None
        with get_db() as (conn, cur):
            cur.execute("SELECT id, full_name, email FROM users WHERE role = 'signatory' ORDER BY id LIMIT 3")
            signatory_users = cur.fetchall()
        if not signatory_users:
            return jsonify({"error": "No signatory users in database."}), 400
        with get_db() as (conn, cur):
            cur.execute("SELECT id FROM signatories WHERE contract_id = %s", (contract_id,))
            existing = cur.fetchall()
        if not existing and version_id:
            for i, su in enumerate(signatory_users):
                signatory_id = str(uuid.uuid4())
                with get_db() as (conn, cur):
                    cur.execute("INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, %s, %s)", (signatory_id, contract_id, su["id"], i + 1, "pending"))
                    slot_id = str(uuid.uuid4())
                    cur.execute("INSERT INTO signature_slots (id, contract_version_id, signatory_id, page_number, x, y, width, height, label) VALUES (%s, %s, %s, 1, 100, 100, 200, 60, %s)", (slot_id, version_id, signatory_id, f"Signatory {i + 1}"))
                    conn.commit()
        with get_db() as (conn, cur):
            cur.execute("SELECT u.email, u.full_name FROM signatories s JOIN users u ON u.id = s.user_id WHERE s.contract_id = %s ORDER BY s.order_index", (contract_id,))
            signatories = cur.fetchall()
        if not signatories:
            return jsonify({"error": "No signatories found for this contract."}), 400
        with get_db() as (conn, cur):
            cur.execute("UPDATE contracts SET status = 'pending_signatory' WHERE id = %s", (contract_id,))
            conn.commit()
        sent = 0
        for row in signatories:
            link = f"{base_url}?view=signatoryApproval&contract={contract_id}&email={quote(row['email'])}"
            full_body = f"{body}\n\nSign here: {link}\n\nBest regards,\nSprintHR Team"
            _send_mail(row["email"], subject, full_body)
            sent += 1
        return jsonify({"ok": True, "sent": sent})
    except RuntimeError as e:
        return jsonify({"error": str(e)}), 503
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Signatory view ----------
@app.route("/api/contracts/<id>/signatory-view", methods=["GET"])
def signatory_view(id):
    try:
        viewer_email = (request.args.get("email") or "").strip().lower()
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT c.id, c.title, c.salary_cents, c.currency, c.start_date, c.end_date, c.status,
                    u.full_name AS employee_name, u.position AS employee_position, c.employee_signed_at
                FROM contracts c JOIN users u ON u.id = c.employee_id WHERE c.id = %s LIMIT 1
            """, (id,))
            contract_rows = cur.fetchall()
        if not contract_rows:
            return jsonify({"error": "Contract not found"}), 404
        c = contract_rows[0]
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT s.id AS signatory_id, s.order_index, s.status AS signatory_status, s.decided_at,
                    u.full_name AS signatory_name,
                    u.email AS signatory_email,
                    u.position AS signatory_position
                FROM signatories s JOIN users u ON u.id = s.user_id WHERE s.contract_id = %s ORDER BY s.order_index
            """, (id,))
            signatory_rows = cur.fetchall()
        signatory_ids = [r["signatory_id"] for r in signatory_rows]
        signatures_by_slot = {}
        if signatory_ids:
            placeholders = ",".join(["%s"] * len(signatory_ids))
            with get_db() as (conn, cur):
                cur.execute(f"""
                    SELECT ss.signatory_id, sig.signature_data, sig.signed_at, u.full_name AS signed_by_name
                    FROM signature_slots ss
                    LEFT JOIN signatures sig ON sig.signature_slot_id = ss.id
                    LEFT JOIN users u ON u.id = sig.signed_by
                    WHERE ss.signatory_id IN ({placeholders})
                """, signatory_ids)
                sig_rows = cur.fetchall()
            for row in sig_rows:
                if row.get("signature_data") is not None:
                    signatures_by_slot[row["signatory_id"]] = {"signature_data": row["signature_data"], "signed_at": row["signed_at"], "signed_by_name": row["signed_by_name"]}
        viewer_signatory_id = None
        if viewer_email:
            for r in signatory_rows:
                if (r.get("signatory_email") or "").strip().lower() == viewer_email:
                    viewer_signatory_id = r["signatory_id"]
                    break
        signatories_out = []
        for r in signatory_rows:
            base_sig = signatures_by_slot.get(r["signatory_id"])
            is_approved = r["signatory_status"] == "approved"
            is_viewer = viewer_signatory_id and viewer_signatory_id == r["signatory_id"]
            visible_sig = base_sig if (is_approved or is_viewer) else None
            signatories_out.append({
                "signatory_id": r["signatory_id"],
                "order_index": r["order_index"],
                "signatory_name": r["signatory_name"],
                "signatory_email": r.get("signatory_email"),
                "signatory_position": r.get("signatory_position"),
                "status": r["signatory_status"],
                "decided_at": r["decided_at"],
                "signature": visible_sig,
            })
        all_signed = all(s["status"] == "approved" and s.get("signature") for s in signatories_out)
        for s in signatories_out:
            s["decided_at"] = format_date_only(s["decided_at"]) if s["decided_at"] else None
            if s.get("signature"):
                s["signature"] = {**s["signature"], "signed_at": format_date_only(s["signature"].get("signed_at")) if s["signature"].get("signed_at") else None}
        salary_fmt = f"{c['currency']} {int(c['salary_cents']) / 100:,.2f}"
        return jsonify({
            "contract": {
                "id": c["id"],
                "title": c["title"],
                "employee_name": c["employee_name"],
                "position": c.get("employee_position"),
                "salary_formatted": salary_fmt,
                "start_date": format_date_only(c["start_date"]),
                "end_date": format_date_only(c["end_date"]),
                "status": c["status"],
                "has_employee_signature": bool(c.get("employee_signed_at")),
            },
            "signatories": signatories_out,
            "allSigned": all_signed,
        })
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Submit signature ----------
@app.route("/api/contracts/<contract_id>/signatures", methods=["POST"])
def submit_signature(contract_id):
    try:
        data = request.get_json() or {}
        signatory_id = data.get("signatory_id")
        signature_data = data.get("signature_data")
        if not signatory_id or not signature_data:
            return jsonify({"error": "signatory_id and signature_data required"}), 400
        # Always attach signatures to the CURRENT contract version's slot.
        with get_db() as (conn, cur):
            cur.execute(
                """
                SELECT c.current_version_number AS vnum, cv.id AS version_id
                FROM contracts c
                JOIN contract_versions cv ON cv.contract_id = c.id AND cv.version_number = c.current_version_number
                WHERE c.id = %s
                LIMIT 1
                """,
                (contract_id,),
            )
            v = cur.fetchone()
        if not v or not v.get("version_id"):
            return jsonify({"error": "Contract version not found"}), 404
        version_id = v["version_id"]
        with get_db() as (conn, cur):
            cur.execute(
                """
                SELECT ss.id AS slot_id, s.user_id
                FROM signature_slots ss
                JOIN signatories s ON s.id = ss.signatory_id
                WHERE ss.contract_version_id = %s AND ss.signatory_id = %s
                LIMIT 1
                """,
                (version_id, signatory_id),
            )
            slot_row = cur.fetchone()
        slot_id = slot_row["slot_id"] if slot_row else None
        user_id = slot_row["user_id"] if slot_row else None
        if not slot_id:
            # Create a slot on-demand if missing for this version/signatory
            slot_id = str(uuid.uuid4())
            with get_db() as (conn, cur):
                cur.execute(
                    """
                    INSERT INTO signature_slots (id, contract_version_id, signatory_id, page_number, x, y, width, height, label)
                    VALUES (%s, %s, %s, 1, 100, 100, 200, 60, %s)
                    """,
                    (slot_id, version_id, signatory_id, "Signatory"),
                )
                cur.execute("SELECT user_id FROM signatories WHERE id = %s AND contract_id = %s LIMIT 1", (signatory_id, contract_id))
                srow = cur.fetchone()
                conn.commit()
            user_id = srow["user_id"] if srow else None
        if not user_id:
            return jsonify({"error": "Signatory not found"}), 404
        sig_id = str(uuid.uuid4())
        data_str = (str(signature_data))[:500000]
        with get_db() as (conn, cur):
            # Replace any previous signature for this slot (latest wins)
            cur.execute("DELETE FROM signatures WHERE signature_slot_id = %s", (slot_id,))
            cur.execute("INSERT INTO signatures (id, signature_slot_id, signed_by, signature_data) VALUES (%s, %s, %s, %s)", (sig_id, slot_id, user_id, data_str))
            conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Signatory decision ----------
@app.route("/api/contracts/<contract_id>/signatories/<signatory_id>/decision", methods=["POST"])
def signatory_decision(contract_id, signatory_id):
    try:
        data = request.get_json() or {}
        decision = data.get("decision")
        comment = data.get("comment")
        if decision not in ("approved", "rejected"):
            return jsonify({"error": 'decision must be "approved" or "rejected"'}), 400
        with get_db() as (conn, cur):
            cur.execute(
                "UPDATE signatories SET status = %s, decided_at = NOW(), comment = %s WHERE id = %s AND contract_id = %s",
                (decision, comment, signatory_id, contract_id),
            )
            if cur.rowcount == 0:
                conn.rollback()
                return jsonify({"error": "Signatory not found for this contract"}), 404
            # If a signatory rejects, mark the whole contract as rejected so it appears in the Rejected view.
            if decision == "rejected":
                # Snapshot signatory display fields (only if DB has those columns)
                try:
                    cur.execute(
                        """
                        UPDATE signatories s
                        JOIN users u ON u.id = s.user_id
                        SET s.display_name = u.full_name,
                            s.display_position = u.position,
                            s.display_email = u.email
                        WHERE s.contract_id = %s
                        """,
                        (contract_id,),
                    )
                except Exception as col_err:
                    if getattr(col_err, "args", [None])[0] != 1054:
                        raise
                # Mark contract rejected when any signatory rejects
                cur.execute("UPDATE contracts SET status = 'rejected' WHERE id = %s", (contract_id,))
            conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Send to employee ----------
@app.route("/api/contracts/<id>/send-to-employee", methods=["POST"])
def send_to_employee(id):
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT c.employee_id, c.title, u.email, u.full_name FROM contracts c JOIN users u ON u.id = c.employee_id WHERE c.id = %s", (id,))
            rows = cur.fetchall()
        if not rows:
            return jsonify({"error": "Contract not found"}), 404
        with get_db() as (conn, cur):
            cur.execute("""
                SELECT COUNT(*) AS n FROM signatories s
                JOIN signature_slots ss ON ss.signatory_id = s.id
                JOIN signatures sig ON sig.signature_slot_id = ss.id
                WHERE s.contract_id = %s
            """, (id,))
            sig_count = cur.fetchone()
            cur.execute("SELECT COUNT(*) AS n FROM signatories WHERE contract_id = %s", (id,))
            signatory_count = cur.fetchone()
        need = signatory_count["n"] or 0
        have = sig_count["n"] or 0
        if need == 0 or have < need:
            return jsonify({"error": "All signatories must sign before sending to employee."}), 400
        with get_db() as (conn, cur):
            cur.execute("UPDATE contracts SET status = 'pending_employee' WHERE id = %s", (id,))
            conn.commit()
        base_url = os.environ.get("APP_URL") or os.environ.get("VITE_APP_URL") or "http://localhost:3000"
        link = f"{base_url}?view=employeeApproval&contract={id}"
        body = f"""Dear {rows[0]['full_name'] or 'Employee'},

You have a contract ready for your review and digital signature.

Please open the secure link below to review and sign your employment contract:

{link}

Best regards,
SprintHR Team"""
        _send_mail(rows[0]["email"], "Action Required: Review and Sign Your Employment Contract - SprintHR", body)
        return jsonify({"ok": True, "link": link})
    except RuntimeError as e:
        return jsonify({"error": str(e)}), 503
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Employee signature ----------
@app.route("/api/contracts/<contract_id>/employee-signature", methods=["POST"])
def employee_signature(contract_id):
    try:
        data = request.get_json() or {}
        signature_data = data.get("signature_data")
        if not signature_data:
            return jsonify({"error": "signature_data required"}), 400
        with get_db() as (conn, cur):
            cur.execute(
                "UPDATE contracts SET employee_signature_data = %s, employee_signed_at = NOW() WHERE id = %s AND status = 'pending_employee'",
                (str(signature_data)[:500000], contract_id),
            )
            conn.commit()
            if cur.rowcount == 0:
                return jsonify({"error": "Contract not found or not pending employee approval"}), 404
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


# ---------- Employee approve / reject ----------
@app.route("/api/contracts/<id>/employee-approve", methods=["PATCH"])
def employee_approve(id):
    try:
        with get_db() as (conn, cur):
            # Snapshot signatory display name/position/email (only if DB has those columns)
            try:
                cur.execute("""
                    UPDATE signatories s
                    JOIN users u ON u.id = s.user_id
                    SET s.display_name = u.full_name, s.display_position = u.position, s.display_email = u.email
                    WHERE s.contract_id = %s
                """, (id,))
            except Exception as col_err:
                if getattr(col_err, "args", [None])[0] != 1054:  # Unknown column
                    raise
            cur.execute("UPDATE contracts SET status = 'approved' WHERE id = %s", (id,))
            conn.commit()
            if cur.rowcount == 0:
                return jsonify({"error": "Contract not found"}), 404
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


@app.route("/api/contracts/<id>/employee-reject", methods=["PATCH"])
def employee_reject(id):
    try:
        with get_db() as (conn, cur):
            # Snapshot signatory display fields (only if DB has those columns)
            try:
                cur.execute(
                    """
                    UPDATE signatories s
                    JOIN users u ON u.id = s.user_id
                    SET s.display_name = u.full_name,
                        s.display_position = u.position,
                        s.display_email = u.email
                    WHERE s.contract_id = %s
                    """,
                    (id,),
                )
            except Exception as col_err:
                if getattr(col_err, "args", [None])[0] != 1054:  # Unknown column
                    raise
            cur.execute("UPDATE contracts SET status = 'employee_rejected' WHERE id = %s", (id,))
            conn.commit()
            if cur.rowcount == 0:
                return jsonify({"error": "Contract not found"}), 404
        return jsonify({"ok": True})
    except Exception as e:
        app.logger.exception(e)
        return jsonify({"ok": False, "message": "Internal server error"}), 500


@app.errorhandler(500)
def handle_500(e):
    return jsonify({"ok": False, "message": "Internal server error"}), 500


def _database_is_empty():
    """Return True if the database has no users (never seeded or empty)."""
    try:
        with get_db() as (conn, cur):
            cur.execute("SELECT COUNT(*) AS n FROM users")
            row = cur.fetchone()
            return (row.get("n") or 0) == 0
    except Exception:
        return True


def _ensure_global_default_signatories():
    """Ensure Signatory 1 (CEO, John Suario) and Signatory 2 (President, Rod Mhar) users exist and update all contracts to use them."""
    try:
        with get_db() as (conn, cur):
            # Upsert / ensure Signatory 1 user
            cur.execute("SELECT id FROM users WHERE email = %s LIMIT 1", ("suariojohnrodmhar52@gmail.com",))
            row1 = cur.fetchone()
            if row1:
                s1_id = row1["id"]
                cur.execute(
                    "UPDATE users SET full_name = %s, role = 'signatory', position = %s WHERE id = %s",
                    ("John Suario", "CEO", s1_id),
                )
            else:
                s1_id = _DEFAULT_SIGNATORY_1_ID
                cur.execute(
                    "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                    (s1_id, "suariojohnrodmhar52@gmail.com", "John Suario", "CEO"),
                )
            # Upsert / ensure Signatory 2 user
            cur.execute("SELECT id FROM users WHERE email = %s LIMIT 1", ("randomexg@gmail.com",))
            row2 = cur.fetchone()
            if row2:
                s2_id = row2["id"]
                cur.execute(
                    "UPDATE users SET full_name = %s, role = 'signatory', position = %s WHERE id = %s",
                    ("Rod Mhar", "President", s2_id),
                )
            else:
                s2_id = _DEFAULT_SIGNATORY_2_ID
                cur.execute(
                    "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position, status) VALUES (%s, %s, %s, 'signatory', NULL, %s, 'active')",
                    (s2_id, "randomexg@gmail.com", "Rod Mhar", "President"),
                )
            # Normalize all contracts so Signatory 1 is CEO and Signatory 2 is President
            cur.execute("SELECT id FROM contracts")
            contract_ids = [r["id"] for r in cur.fetchall()]
            for cid in contract_ids:
                # Signatory 1
                cur.execute("SELECT id FROM signatories WHERE contract_id = %s AND order_index = 1 LIMIT 1", (cid,))
                row1 = cur.fetchone()
                if row1:
                    cur.execute("UPDATE signatories SET user_id = %s WHERE id = %s", (s1_id, row1["id"]))
                else:
                    cur.execute(
                        "INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, 1, 'pending')",
                        (str(uuid.uuid4()), cid, s1_id),
                    )
                # Signatory 2
                cur.execute("SELECT id FROM signatories WHERE contract_id = %s AND order_index = 2 LIMIT 1", (cid,))
                row2s = cur.fetchone()
                if row2s:
                    cur.execute("UPDATE signatories SET user_id = %s WHERE id = %s", (s2_id, row2s["id"]))
                else:
                    cur.execute(
                        "INSERT INTO signatories (id, contract_id, user_id, order_index, status) VALUES (%s, %s, %s, 2, 'pending')",
                        (str(uuid.uuid4()), cid, s2_id),
                    )
            # Also refresh display_* snapshots (for approved/rejected contracts) so they show the new info
            try:
                cur.execute(
                    """
                    UPDATE signatories s
                    JOIN users u ON u.id = s.user_id
                    SET s.display_name = u.full_name,
                        s.display_position = u.position,
                        s.display_email = u.email
                    """
                )
            except Exception as col_err:
                # Older databases may not have display_* columns yet; ignore 1054 in that case.
                if getattr(col_err, "args", [None])[0] != 1054:
                    raise
            conn.commit()
    except Exception:
        # Don't block startup if this fails; better to run with existing data
        app.logger.exception("Failed to ensure global default signatories")


def run_init_and_seed():
    if os.environ.get("SKIP_AUTO_SEED") == "1":
        print("SKIP_AUTO_SEED=1: skipping auto init/seed.")
        return
    ensure_database_exists()
    backend_dir = Path(__file__).resolve().parent
    root = backend_dir.parent
    # Always run schema (safe: CREATE TABLE IF NOT EXISTS, ALTER TABLE if missing columns)
    r = subprocess.run([sys.executable, str(backend_dir / "init_db.py")], cwd=str(root), capture_output=False)
    if r.returncode != 0:
        print("DB init had issues (tables may already exist). Continuing.")
    ensure_body_text_column()
    # Migrate all contracts with legacy or empty body to the new Employee Contract format
    try:
        migrated, _ = _migrate_all_contracts_to_new_format()
        if migrated:
            print(f"Migrated {migrated} contract(s) to new format.")
    except Exception as e:
        print(f"Contract body migration skipped: {e}")
    # Fix users.position from contract body (corrects role when old parser saved too much text)
    try:
        fixed, _ = _fix_positions_from_contract_bodies()
        if fixed:
            print(f"Fixed position for {fixed} employee(s) from contract body.")
    except Exception as e:
        print(f"Position fix skipped: {e}")
    # Seed only when database is empty so we never wipe existing data on restart
    if _database_is_empty():
        print("Database empty: running seed once.")
        r = subprocess.run([sys.executable, str(backend_dir / "seed_db.py")], cwd=str(root), capture_output=False)
        if r.returncode != 0:
            print("Seed failed. Start without auto-seed by setting SKIP_AUTO_SEED=1")
            sys.exit(1)
    else:
        print("Database has data: skipping seed (your changes are preserved).")
    # After schema/migrations/seed, normalize default signatories across all contracts
    _ensure_global_default_signatories()


if __name__ == "__main__":
    port = int(os.environ.get("API_PORT", "4000"))
    run_init_and_seed()
    debug = os.environ.get("FLASK_DEBUG") == "1"
    app.run(host="0.0.0.0", port=port, debug=debug, use_reloader=debug)
