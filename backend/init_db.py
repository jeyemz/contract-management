"""Initialize MySQL schema. Run once or on every deploy."""
import os
import pymysql
from pymysql.cursors import DictCursor

from db import DB_CONFIG, ensure_database_exists

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(255) NOT NULL,
  role ENUM('admin', 'employee', 'signatory') NOT NULL,
  employee_code VARCHAR(64) UNIQUE,
  position VARCHAR(255) DEFAULT NULL,
  status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS contracts (
  id VARCHAR(64) PRIMARY KEY,
  employee_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  contract_type VARCHAR(100) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  salary_cents INT NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'PHP',
  status ENUM(
    'draft',
    'pending_employee',
    'employee_rejected',
    'pending_signatory',
    'approved',
    'rejected',
    'expired'
  ) NOT NULL,
  current_version_number INT NOT NULL DEFAULT 1,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_contracts_employee_id (employee_id),
  INDEX idx_contracts_status (status),
  CONSTRAINT fk_contracts_employee FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_contracts_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS contract_versions (
  id VARCHAR(64) PRIMARY KEY,
  contract_id VARCHAR(64) NOT NULL,
  version_number INT NOT NULL,
  pdf_path VARCHAR(500) NOT NULL,
  summary TEXT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  salary_cents INT NOT NULL,
  changes_json JSON,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_contract_version (contract_id, version_number),
  INDEX idx_contract_versions_contract_id (contract_id),
  CONSTRAINT fk_versions_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE,
  CONSTRAINT fk_versions_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS contract_change_requests (
  id VARCHAR(64) PRIMARY KEY,
  contract_id VARCHAR(64) NOT NULL,
  requested_by VARCHAR(64) NOT NULL,
  channel ENUM('ai', 'manual') NOT NULL,
  prompt TEXT NOT NULL,
  status ENUM('pending', 'applied', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_change_requests_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE,
  CONSTRAINT fk_change_requests_requested_by FOREIGN KEY (requested_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS employee_reviews (
  id VARCHAR(64) PRIMARY KEY,
  contract_version_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  decision ENUM('approve', 'reject') NOT NULL,
  comment TEXT,
  reviewed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_employee_reviews_version FOREIGN KEY (contract_version_id) REFERENCES contract_versions(id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_reviews_employee FOREIGN KEY (employee_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS signatories (
  id VARCHAR(64) PRIMARY KEY,
  contract_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  order_index INT NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  decided_at DATETIME NULL,
  comment TEXT,
  UNIQUE KEY uq_signatory_contract_user (contract_id, user_id),
  INDEX idx_signatories_contract_id (contract_id),
  CONSTRAINT fk_signatories_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE,
  CONSTRAINT fk_signatories_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS signature_slots (
  id VARCHAR(64) PRIMARY KEY,
  contract_version_id VARCHAR(64) NOT NULL,
  signatory_id VARCHAR(64) NOT NULL,
  page_number INT NOT NULL,
  x DECIMAL(10,2) NOT NULL,
  y DECIMAL(10,2) NOT NULL,
  width DECIMAL(10,2) NOT NULL,
  height DECIMAL(10,2) NOT NULL,
  label VARCHAR(100) NOT NULL,
  CONSTRAINT fk_signature_slots_version FOREIGN KEY (contract_version_id) REFERENCES contract_versions(id) ON DELETE CASCADE,
  CONSTRAINT fk_signature_slots_signatory FOREIGN KEY (signatory_id) REFERENCES signatories(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS signatures (
  id VARCHAR(64) PRIMARY KEY,
  signature_slot_id VARCHAR(64) NOT NULL,
  signed_by VARCHAR(64) NOT NULL,
  signature_data LONGTEXT NOT NULL,
  signed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_signatures_slot FOREIGN KEY (signature_slot_id) REFERENCES signature_slots(id) ON DELETE CASCADE,
  CONSTRAINT fk_signatures_signed_by FOREIGN KEY (signed_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS emails (
  id VARCHAR(64) PRIMARY KEY,
  contract_id VARCHAR(64) NOT NULL,
  contract_version_id VARCHAR(64) NULL,
  recipient_user_id VARCHAR(64) NULL,
  recipient_email VARCHAR(255) NOT NULL,
  email_type ENUM('employee_review', 'signatory_request', 'status_update') NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  status ENUM('queued', 'sent', 'failed') NOT NULL DEFAULT 'queued',
  sent_at DATETIME NULL,
  error_message TEXT NULL,
  INDEX idx_emails_contract_id (contract_id),
  CONSTRAINT fk_emails_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE,
  CONSTRAINT fk_emails_version FOREIGN KEY (contract_version_id) REFERENCES contract_versions(id) ON DELETE SET NULL,
  CONSTRAINT fk_emails_recipient_user FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  actor_user_id VARCHAR(64) NULL,
  contract_id VARCHAR(64) NULL,
  action VARCHAR(100) NOT NULL,
  metadata_json JSON,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_logs_contract_id (contract_id),
  CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_logs_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS app_settings (
  `key` VARCHAR(128) PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
"""


def main():
    ensure_database_exists()
    conn = pymysql.connect(
        host=DB_CONFIG["host"],
        port=DB_CONFIG["port"],
        user=DB_CONFIG["user"],
        password=os.environ.get("MYSQL_PASSWORD", ""),
        database=DB_CONFIG["database"],
        charset="utf8mb4",
    )
    try:
        with conn.cursor() as cur:
            for stmt in SCHEMA.strip().split(";"):
                stmt = stmt.strip()
                if stmt:
                    cur.execute(stmt)
        conn.commit()
        for alter in [
            "ALTER TABLE users ADD COLUMN position VARCHAR(255) DEFAULT NULL",
            "ALTER TABLE contracts ADD COLUMN employee_signature_data LONGTEXT NULL",
            "ALTER TABLE contracts ADD COLUMN employee_signed_at DATETIME NULL",
            "ALTER TABLE contracts ADD COLUMN body_text TEXT NULL",
            "ALTER TABLE signatories ADD COLUMN display_name VARCHAR(255) NULL",
            "ALTER TABLE signatories ADD COLUMN display_position VARCHAR(255) NULL",
            "ALTER TABLE signatories ADD COLUMN display_email VARCHAR(255) NULL",
            "ALTER TABLE contracts ALTER COLUMN currency SET DEFAULT 'PHP'",
        ]:
            try:
                with conn.cursor() as cur:
                    cur.execute(alter)
                conn.commit()
            except pymysql.Error as e:
                if e.args[0] != 1060:  # ER_DUP_FIELDNAME
                    raise
    finally:
        conn.close()
    print(f"MySQL schema initialized at {DB_CONFIG['host']}:{DB_CONFIG['port']}/{DB_CONFIG['database']}")


if __name__ == "__main__":
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    main()
