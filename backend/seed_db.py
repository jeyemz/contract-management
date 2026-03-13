"""Seed database with sample users, contracts, versions. Generates static PDFs under backend/files."""
import os
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import pymysql
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from db import DB_CONFIG, ensure_database_exists

# Path for seed script: resolve backend/files relative to this file
FILES_ROOT = Path(__file__).resolve().parent / "files"


def _today_iso() -> str:
    return datetime.utcnow().strftime("%Y-%m-%d")


def _add_days(iso_date: str, days: int) -> str:
    d = datetime.strptime(iso_date + "T12:00:00", "%Y-%m-%dT%H:%M:%S") + timedelta(days=days)
    return d.strftime("%Y-%m-%d")


def _add_years(iso_date: str, years: int) -> str:
    d = datetime.strptime(iso_date + "T12:00:00", "%Y-%m-%dT%H:%M:%S")
    d = d.replace(year=d.year + years)
    return d.strftime("%Y-%m-%d")


def _generate_seed_pdf(
    output_path: Path,
    contract_title: str,
    version_number: int,
    employee_name: str,
    contract_type: str,
    start_date: str,
    end_date: str,
    salary: float,
    summary: str,
    signatory1_name: str,
    signatory1_email: str,
    signatory2_name: str,
    signatory2_email: str,
) -> None:
    c = canvas.Canvas(str(output_path), pagesize=letter)
    c.setFont("Helvetica-Bold", 16)
    c.setFillColor(colors.HexColor("#2b88f0"))
    c.drawString(40, 812, "GLEENT INC")
    c.setFont("Helvetica", 10)
    c.setFillColor(colors.HexColor("#596073"))
    c.drawString(40, 794, "Employment Contract")
    c.setFillColor(colors.HexColor("#1e293b"))
    c.setFont("Helvetica-Bold", 18)
    c.drawString(40, 748, contract_title[:80])
    c.setFont("Helvetica", 11)
    c.drawString(40, 730, f"Version {version_number}")
    c.drawString(40, 700, f"Employee: {employee_name}")
    c.drawString(40, 684, f"Contract Type: {contract_type}")
    c.drawString(40, 668, f"Start Date: {start_date}")
    c.drawString(40, 652, f"End Date: {end_date}")
    c.drawString(40, 636, f"Annual Salary: USD {salary:,.2f}")
    c.setFont("Helvetica-Bold", 12)
    c.drawString(40, 600, "Summary")
    c.setFont("Helvetica", 10.5)
    c.setFillColor(colors.HexColor("#596073"))
    c.drawString(40, 582, summary[:500])
    c.setFont("Helvetica", 10)
    c.drawString(40, 540, "This contract document is generated for system testing and UI preview.")
    c.setStrokeColor(colors.HexColor("#ccd1d9"))
    c.line(40, 200, 240, 200)
    c.line(320, 200, 520, 200)
    c.line(40, 120, 240, 120)
    c.setFillColor(colors.HexColor("#596073"))
    c.setFont("Helvetica", 9)
    c.drawString(40, 186, "Signatory 1")
    c.drawString(320, 186, "Signatory 2")
    c.drawString(40, 106, "Employee")
    c.setFillColor(colors.HexColor("#1e293b"))
    c.drawString(40, 172, signatory1_name)
    c.drawString(320, 172, signatory2_name)
    c.drawString(40, 92, employee_name)
    if signatory1_email:
        c.setFillColor(colors.HexColor("#596073"))
        c.setFont("Helvetica", 8)
        c.drawString(40, 158, signatory1_email)
    if signatory2_email:
        c.drawString(320, 158, signatory2_email)
    c.save()


def main() -> None:
    ensure_database_exists()
    conn = pymysql.connect(
        host=DB_CONFIG["host"],
        port=DB_CONFIG["port"],
        user=DB_CONFIG["user"],
        password=os.environ.get("MYSQL_PASSWORD", ""),
        database=DB_CONFIG["database"],
        charset="utf8mb4",
    )
    cur = conn.cursor()

    today = _today_iso()
    end_expired_1 = _add_days(today, -30)
    end_expired_2 = _add_days(today, -60)
    end_expired_3 = _add_days(today, -90)
    end_expired_4 = _add_days(today, -120)
    end_expired_5 = _add_days(today, -150)
    start_1 = _add_years(end_expired_1, -1)
    start_2 = _add_years(end_expired_2, -1)
    start_3 = _add_years(end_expired_3, -1)
    start_4 = _add_years(end_expired_4, -1)
    start_5 = _add_years(end_expired_5, -1)

    users = [
        ("usr_admin_sample", "admin.sample@sprinthr.com", "Admin Sample", "admin", None, "System Administrator"),
        ("usr_emp_sample_1", "kevin.hart@gleentinc.com", "Kevin Hart", "employee", "GL-1001", "Senior Software Engineer"),
        ("usr_emp_sample_2", "sofia.reyes@gleentinc.com", "Sofia Reyes", "employee", "GL-1002", "HR Manager"),
        ("usr_emp_sample_3", "liam.chen@gleentinc.com", "Liam Chen", "employee", "GL-1003", "Product Designer"),
        ("usr_emp_sample_4", "emma.clark@gleentinc.com", "Emma Clark", "employee", "GL-1004", "Marketing Specialist"),
        ("usr_emp_sample_5", "noah.patel@gleentinc.com", "Noah Patel", "employee", "GL-1005", "Contractor - DevOps"),
        ("usr_sign_john", "suariojohnrodmhar52@gmail.com", "John Suario", "signatory", None, "Authorized Signatory"),
        ("usr_sign_rod", "randomexg@gmail.com", "Rod Mhar", "signatory", None, "Authorized Signatory"),
    ]
    contracts = [
        ("ctr_sample_1001", "usr_emp_sample_1", "Employment Contract - Kevin Hart", "Full-Time", start_1, end_expired_1, 7500000, "USD", "expired", 1, "usr_admin_sample"),
        ("ctr_sample_1002", "usr_emp_sample_2", "Employment Contract - Sofia Reyes", "Contractor", start_2, end_expired_2, 4200000, "USD", "expired", 1, "usr_admin_sample"),
        ("ctr_sample_1003", "usr_emp_sample_3", "Employment Contract - Liam Chen", "Full-Time", start_3, end_expired_3, 6800000, "USD", "expired", 1, "usr_admin_sample"),
        ("ctr_sample_1004", "usr_emp_sample_4", "Employment Contract - Emma Clark", "Part-Time", start_4, end_expired_4, 3900000, "USD", "expired", 1, "usr_admin_sample"),
        ("ctr_sample_1005", "usr_emp_sample_5", "Employment Contract - Noah Patel", "Contractor", start_5, end_expired_5, 5100000, "USD", "expired", 1, "usr_admin_sample"),
    ]
    versions = [
        ("ver_sample_1001_1", "ctr_sample_1001", 1, "contracts/ctr_sample_1001/v1.pdf", "Expired contract awaiting admin modification.", start_1, end_expired_1, 7500000, '{"source":"manual","changes":["salary","end_date"]}', "usr_admin_sample"),
        ("ver_sample_1002_1", "ctr_sample_1002", 1, "contracts/ctr_sample_1002/v1.pdf", "Draft contract ready for admin edits.", start_2, end_expired_2, 4200000, '{"source":"manual"}', "usr_admin_sample"),
        ("ver_sample_1003_1", "ctr_sample_1003", 1, "contracts/ctr_sample_1003/v1.pdf", "Approved contract sample.", start_3, end_expired_3, 6800000, '{"source":"manual"}', "usr_admin_sample"),
        ("ver_sample_1004_1", "ctr_sample_1004", 1, "contracts/ctr_sample_1004/v1.pdf", "Approved part-time contract sample.", start_4, end_expired_4, 3900000, '{"source":"manual"}', "usr_admin_sample"),
        ("ver_sample_1005_1", "ctr_sample_1005", 1, "contracts/ctr_sample_1005/v1.pdf", "Rejected contract sample for audit trail.", start_5, end_expired_5, 5100000, '{"source":"manual"}', "usr_admin_sample"),
    ]
    change_requests = [
        ("chg_sample_001", "ctr_sample_1001", "usr_admin_sample", "manual", "Expired contract flagged for modification workflow.", "applied"),
    ]
    emails = [
        ("mail_sample_001", "ctr_sample_1001", "ver_sample_1001_1", "usr_emp_sample_1", "kevin.hart@gleentinc.com", "employee_review", "Contract Expired: Please review updated draft", "Your contract has expired and is being prepared for modification.", "sent", f"{today} 08:00:00", None),
    ]
    audit_logs = [
        ("audit_sample_001", "usr_admin_sample", "ctr_sample_1001", "sample_seed_insert", '{"note":"first contract intentionally expired for modification"}'),
    ]

    users_by_id = {u[0]: u for u in users}
    contracts_by_id = {c[0]: c for c in contracts}
    john = users_by_id.get("usr_sign_john", ("", "", "Signatory 1", "", "", ""))
    rod = users_by_id.get("usr_sign_rod", ("", "", "Signatory 2", "", "", ""))

    try:
        cur.execute("DELETE FROM signatures")
        cur.execute("DELETE FROM signature_slots")
        cur.execute("DELETE FROM employee_reviews")
        cur.execute("DELETE FROM contract_change_requests")
        cur.execute("DELETE FROM emails")
        cur.execute("DELETE FROM audit_logs")
        cur.execute("DELETE FROM signatories")
        cur.execute("DELETE FROM contract_versions")
        cur.execute("DELETE FROM contracts")
        cur.execute("DELETE FROM users")

        for u in users:
            cur.execute(
                "INSERT IGNORE INTO users (id, email, full_name, role, employee_code, position) VALUES (%s, %s, %s, %s, %s, %s)",
                u,
            )
        for row in contracts:
            cur.execute(
                "INSERT IGNORE INTO contracts (id, employee_id, title, contract_type, start_date, end_date, salary_cents, currency, status, current_version_number, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                row,
            )
        for v in versions:
            cur.execute(
                "INSERT IGNORE INTO contract_versions (id, contract_id, version_number, pdf_path, summary, start_date, end_date, salary_cents, changes_json, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                v,
            )
        for r in change_requests:
            cur.execute(
                "INSERT IGNORE INTO contract_change_requests (id, contract_id, requested_by, channel, prompt, status) VALUES (%s, %s, %s, %s, %s, %s)",
                r,
            )
        for e in emails:
            cur.execute(
                "INSERT IGNORE INTO emails (id, contract_id, contract_version_id, recipient_user_id, recipient_email, email_type, subject, body, status, sent_at, error_message) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                e,
            )
        for a in audit_logs:
            cur.execute(
                "INSERT IGNORE INTO audit_logs (id, actor_user_id, contract_id, action, metadata_json) VALUES (%s, %s, %s, %s, %s)",
                a,
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()

    # Generate PDFs
    FILES_ROOT.mkdir(parents=True, exist_ok=True)
    for v in versions:
        ver_id, contract_id, version_number, pdf_path, summary, start_date, end_date, salary_cents, *_ = v
        contract = contracts_by_id.get(contract_id)
        if not contract:
            continue
        emp = users_by_id.get(contract[1])
        employee_name = emp[2] if emp else "Unknown"
        contract_title = contract[2]
        contract_type = contract[3]
        salary = int(salary_cents) / 100
        out_path = FILES_ROOT / pdf_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        _generate_seed_pdf(
            out_path,
            contract_title,
            version_number,
            employee_name,
            contract_type,
            start_date,
            end_date,
            salary,
            summary,
            john[2],
            john[1],
            rod[2],
            rod[1],
        )

    print(f"Fresh sample data seeded into MySQL at {DB_CONFIG['host']}:{DB_CONFIG['port']}/{DB_CONFIG['database']}")


if __name__ == "__main__":
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    main()
