-- PostgreSQL Migration: Medical Reports
-- Converted from Oracle Database schema
-- Target: PostgreSQL 19, database 'eblood'

-- ============================================
-- Medical Reports table
-- ============================================

CREATE TABLE IF NOT EXISTS medical_reports (
  report_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  hospital_org_id INTEGER,
  report_type VARCHAR(50) DEFAULT 'LAB' CHECK (report_type IN ('LAB', 'PATHOLOGY', 'RADIOLOGY', 'OTHER')),
  pdf_url VARCHAR(500),
  test_name VARCHAR(200),
  test_value VARCHAR(100),
  test_unit VARCHAR(50),
  reference_range VARCHAR(200),
  flag_outside_range INTEGER DEFAULT 0,
  uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
  uploaded_by INTEGER,
  status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  ai_explanation TEXT,
  consent_given INTEGER DEFAULT 0,
  consent_at TIMESTAMP,
  CONSTRAINT fk_report_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_report_hospital FOREIGN KEY (hospital_org_id) REFERENCES organizations (org_id) ON DELETE SET NULL
);

-- Create indexes for faster lookup
CREATE INDEX IF NOT EXISTS idx_medical_reports_user ON medical_reports (user_id);
CREATE INDEX IF NOT EXISTS idx_medical_reports_hospital ON medical_reports (hospital_org_id);

COMMIT;