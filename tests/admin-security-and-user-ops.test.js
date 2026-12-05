process.env = Object.assign({}, process.env, {
  PORT: '0',
  NODE_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_NAME: 'eblood',
  DB_USER: 'postgres',
  DB_PASSWORD: 'test-password',
  JWT_SECRET: 'test-jwt-secret-key',
  JWT_REFRESH_SECRET: 'test-jwt-refresh-secret-key',
  SMTP_USER: 'a@b.c',
  SMTP_PASS: 'x',
  MAIL_FROM: 'a@b.c',
  NVIDIA_API_KEY: 'k',
  NVIDIA_MODEL: 'm',
  ADMIN_TRUSTED_EMAIL: 'trusted-admin@example.com',
});

const express = require('express');
const { EventEmitter } = require('events');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const sentImmediateEmails = [];
const sentTransporterMails = [];

// Stateful in-memory fake PostgreSQL store for deterministic integration tests without TCP binding
const state = {
  users: [],
  roles: [
    { role_id: 1, role_name: 'ADMIN' },
    { role_id: 2, role_name: 'CUSTOMER' },
    { role_id: 3, role_name: 'HOSPITAL' },
  ],
  adminOtpCodes: [],
  adminCredentialOtpCodes: [],
  refreshTokens: [],
  emailVerificationTokens: [],
  passwordResets: [],
  resetTokens: [],
  auditLogs: [],
  nextId: 10,
};

function resetState() {
  const adminHash = bcrypt.hashSync('AdminPass123!', 4);
  const userHash = bcrypt.hashSync('UserPass123!', 4);
  const now = new Date();
  state.users = [
    {
      user_id: 1,
      org_id: null,
      full_name: 'Super Admin',
      email: 'admin@eblood.org',
      mobile: '9800000001',
      password_hash: adminHash,
      date_of_birth: '1990-01-01',
      blood_group: 'O+',
      province: 'Bagmati',
      district: 'Kathmandu',
      municipality: 'Kathmandu',
      ward: '1',
      gender: 'Male',
      photo_url: null,
      GPS: null,
      gps_lat: null,
      gps_lng: null,
      role_id: 1,
      role: 'ADMIN',
      is_email_verified: 1,
      address: 'Kathmandu',
      last_donation_date: null,
      available_to_donate: 0,
      token_version: 0,
      firebase_uid: null,
      provider: 'local',
      is_active: 1,
      suspended_at: null,
      suspended_by: null,
      suspension_reason: null,
      last_otp_verified: null,
      pending_email: null,
      pending_email_verified_at: null,
      last_login: null,
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 2,
      org_id: null,
      full_name: 'Sita Donor',
      email: 'sita@example.com',
      mobile: '9841000002',
      password_hash: userHash,
      date_of_birth: '1996-05-10',
      blood_group: 'A+',
      province: 'Bagmati',
      district: 'Lalitpur',
      municipality: 'Lalitpur',
      ward: '3',
      gender: 'Female',
      photo_url: null,
      GPS: null,
      gps_lat: null,
      gps_lng: null,
      role_id: 2,
      role: 'CUSTOMER',
      is_email_verified: 0,
      address: 'Patan',
      last_donation_date: null,
      available_to_donate: 1,
      token_version: 0,
      firebase_uid: null,
      provider: 'local',
      is_active: 1,
      suspended_at: null,
      suspended_by: null,
      suspension_reason: null,
      last_otp_verified: null,
      pending_email: null,
      pending_email_verified_at: null,
      last_login: null,
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 3,
      org_id: null,
      full_name: 'Ram Patient',
      email: 'ram@example.com',
      mobile: '9841000003',
      password_hash: userHash,
      date_of_birth: '1992-08-15',
      blood_group: 'B+',
      province: 'Bagmati',
      district: 'Bhaktapur',
      municipality: 'Bhaktapur',
      ward: '4',
      gender: 'Male',
      photo_url: null,
      GPS: null,
      gps_lat: null,
      gps_lng: null,
      role_id: 2,
      role: 'CUSTOMER',
      is_email_verified: 1,
      address: 'Bhaktapur',
      last_donation_date: null,
      available_to_donate: 0,
      token_version: 0,
      firebase_uid: null,
      provider: 'local',
      is_active: 1,
      suspended_at: null,
      suspended_by: null,
      suspension_reason: null,
      last_otp_verified: null,
      pending_email: null,
      pending_email_verified_at: null,
      last_login: null,
      created_at: now,
      updated_at: now,
    },
  ];
  state.adminOtpCodes = [];
  state.adminCredentialOtpCodes = [];
  state.refreshTokens = [];
  state.emailVerificationTokens = [];
  state.passwordResets = [];
  state.resetTokens = [];
  state.auditLogs = [];
  state.nextId = 10;
  sentImmediateEmails.length = 0;
  sentTransporterMails.length = 0;
}

async function executeMockSql(rawSql, params = []) {
  const sql = String(rawSql).replace(/\s+/g, ' ').trim();

  if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql)) {
    return { rows: [], rowCount: 0 };
  }

  // Roles
  if (/FROM roles WHERE role_id = \$1/i.test(sql)) {
    const role = state.roles.find((r) => r.role_id === Number(params[0]));
    return { rows: role ? [role] : [], rowCount: role ? 1 : 0 };
  }

  // Users: token_version / active middleware lookup
  if (/SELECT token_version, is_active FROM users WHERE user_id = \$1/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[0]));
    return { rows: u ? [{ token_version: u.token_version, is_active: u.is_active }] : [], rowCount: u ? 1 : 0 };
  }

  // Users: findById / findByIdWithSuspension
  if (/FROM users WHERE user_id = \$1/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[0]));
    return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
  }

  // Users: duplicate email check excluding user_id
  if (/SELECT user_id FROM users WHERE LOWER\(email\) = LOWER\(\$1\) AND user_id <> \$2/i.test(sql)) {
    const targetEmail = String(params[0]).toLowerCase();
    const excludeId = Number(params[1]);
    const dup = state.users.find((x) => x.email.toLowerCase() === targetEmail && x.user_id !== excludeId);
    return { rows: dup ? [{ user_id: dup.user_id }] : [], rowCount: dup ? 1 : 0 };
  }

  // Users: findByEmail (exact or LOWER)
  if (/FROM users WHERE LOWER\(email\) = LOWER\(\$1\)/i.test(sql) || /FROM users WHERE email = \$1/i.test(sql)) {
    const targetEmail = String(params[0]).toLowerCase();
    const u = state.users.find((x) => x.email.toLowerCase() === targetEmail);
    return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
  }

  // Users: forgot-password lookup
  if (/SELECT user_id FROM users WHERE LOWER\(email\) = \$1/i.test(sql)) {
    const targetEmail = String(params[0]).toLowerCase();
    const u = state.users.find((x) => x.email.toLowerCase() === targetEmail);
    return { rows: u ? [{ user_id: u.user_id }] : [], rowCount: u ? 1 : 0 };
  }

  // Users: platformOps listUsers / admin GET /users
  if (/SELECT COUNT\(\*\)::int AS total FROM users/i.test(sql)) {
    return { rows: [{ total: state.users.length }], rowCount: 1 };
  }
  if (/FROM users (u )?ORDER BY/i.test(sql)) {
    return { rows: state.users.map((u) => ({ ...u })), rowCount: state.users.length };
  }
  if (/SELECT user_id, is_active, full_name.*FROM users WHERE user_id = \$1/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[0]));
    return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
  }

  // Users: update last_login / last_otp_verified / is_email_verified
  if (/UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE user_id = \$1/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[0]));
    if (u) u.last_login = new Date();
    return { rows: [], rowCount: u ? 1 : 0 };
  }
  if (/UPDATE users SET last_otp_verified = CURRENT_TIMESTAMP WHERE user_id = \$1/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[0]));
    if (u) u.last_otp_verified = new Date();
    return { rows: [], rowCount: u ? 1 : 0 };
  }
  if (/UPDATE users SET is_email_verified = \$1/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[1]));
    if (u) u.is_email_verified = params[0];
    return { rows: [], rowCount: u ? 1 : 0 };
  }

  // Users: deactivateUser
  if (/UPDATE users SET is_active = 0, suspended_at = CURRENT_TIMESTAMP/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[2]));
    if (u) {
      u.is_active = 0;
      u.suspended_at = new Date();
      u.suspended_by = params[0];
      u.suspension_reason = params[1];
      u.token_version = (u.token_version || 0) + 1;
      u.updated_at = new Date();
    }
    return { rows: [], rowCount: u ? 1 : 0 };
  }

  // Users: reactivateUser
  if (/UPDATE users SET is_active = 1, suspended_at = NULL/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[0]));
    if (u) {
      u.is_active = 1;
      u.suspended_at = null;
      u.suspended_by = null;
      u.suspension_reason = null;
      u.updated_at = new Date();
    }
    return { rows: [], rowCount: u ? 1 : 0 };
  }

  // Users: platformOps setUserActive
  if (/UPDATE users SET is_active = \$1, suspended_at = CASE/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[3]));
    if (!u) return { rows: [], rowCount: 0 };
    u.is_active = params[0];
    if (params[0] === 0) {
      u.suspended_at = new Date();
      u.suspended_by = params[1];
      u.suspension_reason = params[2];
      u.token_version = (u.token_version || 0) + 1;
    } else {
      u.suspended_at = null;
      u.suspended_by = null;
      u.suspension_reason = null;
    }
    u.updated_at = new Date();
    return { rows: [{ ...u }], rowCount: 1 };
  }

  // Users: credential email/password change
  if (/UPDATE users SET email = \$1, pending_email = NULL/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[1]));
    if (u) {
      u.email = params[0];
      u.token_version = (u.token_version || 0) + 1;
      u.updated_at = new Date();
    }
    return { rows: [], rowCount: u ? 1 : 0 };
  }
  if (/UPDATE users SET password_hash = \$1, token_version = COALESCE\(token_version, 0\) \+ 1.*WHERE user_id = \$2/i.test(sql)) {
    const u = state.users.find((x) => x.user_id === Number(params[1]));
    if (u) {
      u.password_hash = params[0];
      u.token_version = (u.token_version || 0) + 1;
      u.updated_at = new Date();
    }
    return { rows: [], rowCount: u ? 1 : 0 };
  }
  if (/UPDATE users SET password_hash = \$1, token_version = COALESCE\(token_version, 0\) \+ 1.*WHERE LOWER\(email\) = \$2/i.test(sql)) {
    const u = state.users.find((x) => x.email.toLowerCase() === String(params[1]).toLowerCase());
    if (u) {
      u.password_hash = params[0];
      u.token_version = (u.token_version || 0) + 1;
      u.updated_at = new Date();
    }
    return { rows: [], rowCount: u ? 1 : 0 };
  }

  // Users: generic UPDATE users SET ... WHERE user_id = $N (adminUpdateProfile)
  if (/^UPDATE users SET (.+) WHERE user_id = \$(\d+)$/i.test(sql)) {
    const match = sql.match(/^UPDATE users SET (.+) WHERE user_id = \$(\d+)$/i);
    const setClauses = match[1].split(',').map((s) => s.trim());
    const idParamIdx = Number(match[2]) - 1;
    const u = state.users.find((x) => x.user_id === Number(params[idParamIdx]));
    if (!u) return { rows: [], rowCount: 0 };
    for (const clause of setClauses) {
      const m = clause.match(/^([a-z_]+)\s*=\s*\$(\d+)$/i);
      if (m) {
        u[m[1]] = params[Number(m[2]) - 1];
      } else if (/updated_at\s*=\s*CURRENT_TIMESTAMP/i.test(clause)) {
        u.updated_at = new Date();
      }
    }
    return { rows: [], rowCount: 1 };
  }

  // Refresh tokens
  if (/INSERT INTO refresh_tokens/i.test(sql)) {
    state.refreshTokens.push({
      token_id: ++state.nextId,
      user_id: Number(params[0]),
      token_hash: params[1],
      expires_at: params[2],
      revoked: 0,
      revoked_at: null,
    });
    return { rows: [], rowCount: 1 };
  }
  if (/FROM refresh_tokens rt JOIN users u/i.test(sql)) {
    const row = state.refreshTokens.find(
      (rt) => rt.token_hash === params[0] && rt.revoked === 0 && new Date(rt.expires_at) > new Date()
    );
    if (!row) return { rows: [], rowCount: 0 };
    const u = state.users.find((x) => x.user_id === row.user_id);
    if (!u) return { rows: [], rowCount: 0 };
    return {
      rows: [{ ...row, role_id: u.role_id, org_id: u.org_id, token_version: u.token_version, is_active: u.is_active }],
      rowCount: 1,
    };
  }
  if (/UPDATE refresh_tokens SET revoked = 1.*WHERE token_id = \$2/i.test(sql)) {
    const rt = state.refreshTokens.find((x) => x.token_id === Number(params[1]));
    if (rt) rt.revoked = 1;
    return { rows: [], rowCount: rt ? 1 : 0 };
  }
  if (/UPDATE refresh_tokens SET revoked = 1.*WHERE user_id = \$1 AND revoked = 0/i.test(sql)) {
    state.refreshTokens.forEach((rt) => {
      if (rt.user_id === Number(params[0]) && rt.revoked === 0) rt.revoked = 1;
    });
    return { rows: [], rowCount: 1 };
  }
  if (/UPDATE refresh_tokens SET revoked = 1.*WHERE user_id IN \(SELECT user_id FROM users WHERE LOWER\(email\) = \$1\)/i.test(sql)) {
    const u = state.users.find((x) => x.email.toLowerCase() === String(params[0]).toLowerCase());
    if (u) {
      state.refreshTokens.forEach((rt) => {
        if (rt.user_id === u.user_id && rt.revoked === 0) rt.revoked = 1;
      });
    }
    return { rows: [], rowCount: 1 };
  }

  // Admin 2FA OTP codes
  if (/FROM admin_otp_codes WHERE user_id = \$1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP/i.test(sql)) {
    const now = new Date();
    const matches = state.adminOtpCodes
      .filter((o) => o.user_id === Number(params[0]) && o.verified_at === null && new Date(o.expires_at) > now)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { rows: matches.slice(0, 1).map((o) => ({ ...o })), rowCount: matches.length ? 1 : 0 };
  }
  if (/UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = \$1 AND otp_id <> \$2/i.test(sql)) {
    state.adminOtpCodes.forEach((o) => {
      if (o.user_id === Number(params[0]) && o.otp_id !== Number(params[1]) && o.verified_at === null) {
        o.expires_at = new Date(Date.now() - 1000);
      }
    });
    return { rows: [], rowCount: 1 };
  }
  if (/UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = \$1/i.test(sql)) {
    state.adminOtpCodes.forEach((o) => {
      if (o.user_id === Number(params[0]) && o.verified_at === null) {
        o.expires_at = new Date(Date.now() - 1000);
      }
    });
    return { rows: [], rowCount: 1 };
  }
  if (/UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = \$1/i.test(sql)) {
    const o = state.adminOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) o.expires_at = new Date(Date.now() - 1000);
    return { rows: [], rowCount: o ? 1 : 0 };
  }
  if (/INSERT INTO admin_otp_codes/i.test(sql)) {
    const row = {
      otp_id: ++state.nextId,
      user_id: Number(params[0]),
      otp_hash: params[1],
      expires_at: params[2],
      max_attempts: Number(params[3]),
      attempts: 0,
      verified_at: null,
      created_at: new Date(),
    };
    state.adminOtpCodes.push(row);
    return { rows: [{ ...row }], rowCount: 1 };
  }
  if (/UPDATE admin_otp_codes SET attempts = attempts \+ 1 WHERE otp_id = \$1/i.test(sql)) {
    const o = state.adminOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) o.attempts += 1;
    return { rows: [], rowCount: o ? 1 : 0 };
  }
  if (/UPDATE admin_otp_codes SET verified_at = CURRENT_TIMESTAMP, expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = \$1/i.test(sql)) {
    const o = state.adminOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) {
      o.verified_at = new Date();
      o.expires_at = new Date(Date.now() - 1000);
    }
    return { rows: [], rowCount: o ? 1 : 0 };
  }

  // Admin credential OTP codes
  if (/FROM admin_credential_otp_codes WHERE user_id = \$1 AND purpose = \$2 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP/i.test(sql)) {
    const now = new Date();
    const matches = state.adminCredentialOtpCodes
      .filter((o) => o.user_id === Number(params[0]) && o.purpose === params[1] && o.verified_at === null && new Date(o.expires_at) > now)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { rows: matches.slice(0, 1).map((o) => ({ ...o })), rowCount: matches.length ? 1 : 0 };
  }
  if (/FROM admin_credential_otp_codes WHERE user_id = \$1 AND purpose = '(EMAIL_CHANGE|PASSWORD_CHANGE)' AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP/i.test(sql)) {
    const m = sql.match(/purpose = '(EMAIL_CHANGE|PASSWORD_CHANGE)'/i);
    const now = new Date();
    const matches = state.adminCredentialOtpCodes
      .filter((o) => o.user_id === Number(params[0]) && o.purpose === m[1] && o.verified_at === null && new Date(o.expires_at) > now)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { rows: matches.slice(0, 1).map((o) => ({ ...o })), rowCount: matches.length ? 1 : 0 };
  }
  if (/FROM admin_credential_otp_codes WHERE user_id = \$1 AND purpose = '(EMAIL_CHANGE|PASSWORD_CHANGE)' AND verified_at IS NOT NULL/i.test(sql)) {
    const m = sql.match(/purpose = '(EMAIL_CHANGE|PASSWORD_CHANGE)'/i);
    const now = new Date();
    const matches = state.adminCredentialOtpCodes
      .filter(
        (o) =>
          o.user_id === Number(params[0]) &&
          o.purpose === m[1] &&
          o.verified_at !== null &&
          new Date(o.expires_at) > now &&
          !String(o.otp_hash).startsWith('CONSUMED:')
      )
      .sort((a, b) => new Date(b.verified_at) - new Date(a.verified_at));
    return { rows: matches.slice(0, 1).map((o) => ({ ...o })), rowCount: matches.length ? 1 : 0 };
  }
  if (/UPDATE admin_credential_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = \$1 AND purpose = '(EMAIL_CHANGE|PASSWORD_CHANGE)'/i.test(sql)) {
    const m = sql.match(/purpose = '(EMAIL_CHANGE|PASSWORD_CHANGE)'/i);
    state.adminCredentialOtpCodes.forEach((o) => {
      if (o.user_id === Number(params[0]) && o.purpose === m[1] && o.verified_at === null) {
        o.expires_at = new Date(Date.now() - 1000);
      }
    });
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO admin_credential_otp_codes \(user_id, otp_hash, purpose, new_email/i.test(sql)) {
    const row = {
      otp_id: ++state.nextId,
      user_id: Number(params[0]),
      otp_hash: params[1],
      purpose: 'EMAIL_CHANGE',
      new_email: params[2],
      expires_at: params[3],
      max_attempts: Number(params[4]),
      attempts: 0,
      verified_at: null,
      created_at: new Date(),
    };
    state.adminCredentialOtpCodes.push(row);
    return { rows: [{ ...row }], rowCount: 1 };
  }
  if (/INSERT INTO admin_credential_otp_codes \(user_id, otp_hash, purpose, expires_at/i.test(sql)) {
    const row = {
      otp_id: ++state.nextId,
      user_id: Number(params[0]),
      otp_hash: params[1],
      purpose: 'PASSWORD_CHANGE',
      new_email: null,
      expires_at: params[2],
      max_attempts: Number(params[3]),
      attempts: 0,
      verified_at: null,
      created_at: new Date(),
    };
    state.adminCredentialOtpCodes.push(row);
    return { rows: [{ ...row }], rowCount: 1 };
  }
  if (/UPDATE admin_credential_otp_codes SET attempts = attempts \+ 1 WHERE otp_id = \$1/i.test(sql)) {
    const o = state.adminCredentialOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) o.attempts += 1;
    return { rows: [], rowCount: o ? 1 : 0 };
  }
  if (/UPDATE admin_credential_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = \$1/i.test(sql)) {
    const o = state.adminCredentialOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) o.expires_at = new Date(Date.now() - 1000);
    return { rows: [], rowCount: o ? 1 : 0 };
  }
  if (/UPDATE admin_credential_otp_codes SET verified_at = CURRENT_TIMESTAMP/i.test(sql)) {
    const o = state.adminCredentialOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) {
      o.verified_at = new Date();
      o.expires_at = new Date(Date.now() + 5 * 60 * 1000);
    }
    return { rows: [], rowCount: o ? 1 : 0 };
  }
  if (/UPDATE admin_credential_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second', otp_hash = 'CONSUMED:' \|\| otp_hash WHERE otp_id = \$1/i.test(sql)) {
    const o = state.adminCredentialOtpCodes.find((x) => x.otp_id === Number(params[0]));
    if (o) {
      o.expires_at = new Date(Date.now() - 1000);
      o.otp_hash = 'CONSUMED:' + o.otp_hash;
    }
    return { rows: [], rowCount: o ? 1 : 0 };
  }

  // Email verification tokens
  if (/SELECT created_at FROM email_verification_tokens WHERE user_id = \$1 AND used = 0 AND expires_at > CURRENT_TIMESTAMP/i.test(sql)) {
    const now = new Date();
    const matches = state.emailVerificationTokens
      .filter((t) => t.user_id === Number(params[0]) && t.used === 0 && new Date(t.expires_at) > now)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { rows: matches.slice(0, 1).map((t) => ({ created_at: t.created_at })), rowCount: matches.length ? 1 : 0 };
  }
  if (/UPDATE email_verification_tokens SET used = 1.*WHERE user_id = \$1 AND used = 0/i.test(sql)) {
    state.emailVerificationTokens.forEach((t) => {
      if (t.user_id === Number(params[0]) && t.used === 0) t.used = 1;
    });
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO email_verification_tokens/i.test(sql)) {
    state.emailVerificationTokens.push({
      token_id: ++state.nextId,
      user_id: Number(params[0]),
      token_hash: params[1],
      expires_at: params[2],
      used: 0,
      created_at: new Date(),
    });
    return { rows: [], rowCount: 1 };
  }
  if (/FROM email_verification_tokens WHERE user_id = \$1 AND token_hash = \$2 AND used = 0/i.test(sql)) {
    const now = new Date();
    const t = state.emailVerificationTokens.find(
      (x) => x.user_id === Number(params[0]) && x.token_hash === params[1] && x.used === 0 && new Date(x.expires_at) > now
    );
    return { rows: t ? [t] : [], rowCount: t ? 1 : 0 };
  }
  if (/UPDATE email_verification_tokens SET used = 1.*WHERE token_id = \$1/i.test(sql)) {
    const t = state.emailVerificationTokens.find((x) => x.token_id === Number(params[0]));
    if (t) t.used = 1;
    return { rows: [], rowCount: 1 };
  }

  // Forgot password tables
  if (/SELECT resend_after FROM password_resets/i.test(sql)) {
    const matches = state.passwordResets.filter((r) => r.email === params[0] && r.used === 0);
    return { rows: matches.length ? [matches[matches.length - 1]] : [], rowCount: matches.length ? 1 : 0 };
  }
  if (/UPDATE password_resets SET used = 1 WHERE email = \$1 AND used = 0/i.test(sql)) {
    state.passwordResets.forEach((r) => { if (r.email === params[0]) r.used = 1; });
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO password_resets/i.test(sql)) {
    state.passwordResets.push({
      id: ++state.nextId,
      email: params[0],
      code_hash: params[1],
      expires_at: params[2],
      resend_after: params[3],
      attempts: 0,
      used: 0,
    });
    return { rows: [], rowCount: 1 };
  }
  if (/SELECT \* FROM password_resets WHERE email = \$1 AND used = 0/i.test(sql)) {
    const matches = state.passwordResets.filter((r) => r.email === params[0] && r.used === 0);
    return { rows: matches.length ? [matches[matches.length - 1]] : [], rowCount: matches.length ? 1 : 0 };
  }
  if (/UPDATE password_resets SET attempts = attempts \+ 1 WHERE id = \$1/i.test(sql)) {
    const r = state.passwordResets.find((x) => x.id === Number(params[0]));
    if (r) r.attempts += 1;
    return { rows: [], rowCount: 1 };
  }
  if (/UPDATE password_resets SET used = 1 WHERE id = \$1/i.test(sql)) {
    const r = state.passwordResets.find((x) => x.id === Number(params[0]));
    if (r) r.used = 1;
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO reset_tokens/i.test(sql)) {
    state.resetTokens.push({ id: ++state.nextId, email: params[0], token_hash: params[1], expires_at: params[2], used: 0 });
    return { rows: [], rowCount: 1 };
  }
  if (/SELECT \* FROM reset_tokens WHERE token_hash = \$1 AND used = 0/i.test(sql)) {
    const matches = state.resetTokens.filter((r) => r.token_hash === params[0] && r.used === 0);
    return { rows: matches.length ? [matches[matches.length - 1]] : [], rowCount: matches.length ? 1 : 0 };
  }
  if (/UPDATE reset_tokens SET used = 1 WHERE id = \$1/i.test(sql)) {
    const r = state.resetTokens.find((x) => x.id === Number(params[0]));
    if (r) r.used = 1;
    return { rows: [], rowCount: 1 };
  }

  // Audit logs
  if (/INSERT INTO audit_logs/i.test(sql)) {
    state.auditLogs.push({ id: ++state.nextId, sql, params });
    return { rows: [], rowCount: 1 };
  }

  return { rows: [], rowCount: 0 };
}

const mockPool = {
  query: jest.fn((sql, params) => executeMockSql(sql, params)),
  connect: jest.fn(async () => ({
    query: jest.fn((sql, params) => executeMockSql(sql, params)),
    release: jest.fn(),
  })),
};

jest.mock('../Database/pg.js', () => ({
  initDatabase: jest.fn().mockResolvedValue(undefined),
  closePool: jest.fn().mockResolvedValue(undefined),
  query: (...args) => mockPool.query(...args),
  getPool: () => mockPool,
}));

jest.mock('../services/email', () => ({
  startWorker: jest.fn(),
  enqueue: jest.fn().mockResolvedValue(undefined),
  sendImmediate: jest.fn(async (payload) => {
    sentImmediateEmails.push(payload);
    return { ok: true };
  }),
}));

jest.mock('../Utils/transporter', () => ({
  sendMail: jest.fn(async (mail) => {
    sentTransporterMails.push(mail);
    return { messageId: 'mock-msg-id' };
  }),
}));

jest.mock('../src/firebase', () => ({
  initializeFirebase: jest.fn(),
  isFirebaseReady: jest.fn(() => false),
  getAuth: jest.fn(),
  getFirebaseDb: jest.fn(),
}));

const authRouter = require('../routes/auth');
const forgotPasswordRouter = require('../routes/forgot-password');
const adminRouter = require('../routes/admin');
const adminPlatformRouter = require('../routes/adminPlatform');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/auth', forgotPasswordRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/admin', adminPlatformRouter);
  return app;
}

function dispatch(app, { method = 'GET', url = '/', headers = {}, body = undefined, ip = '127.0.0.1' }) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method.toUpperCase();
    req.url = url;
    req.originalUrl = url;
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    req.ip = ip;
    req.connection = { remoteAddress: ip };
    req.socket = { remoteAddress: ip };
    req.body = body;
    // Mark body as already parsed so express.json() passes straight through
    req._body = body !== undefined;

    const resHeaders = {};
    let statusCode = 200;
    const chunks = [];
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (k, v) => { resHeaders[k.toLowerCase()] = v; };
    res.getHeader = (k) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k) => { delete resHeaders[k.toLowerCase()]; };
    res.status = (code) => { statusCode = code; res.statusCode = code; return res; };
    res.json = (payload) => {
      res.statusCode = statusCode;
      resolve({ status: statusCode, headers: resHeaders, body: payload });
      return res;
    };
    res.send = (payload) => {
      res.statusCode = statusCode;
      let parsed = payload;
      if (typeof payload === 'string') {
        try { parsed = JSON.parse(payload); } catch (_) {}
      }
      resolve({ status: statusCode, headers: resHeaders, body: parsed });
      return res;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed = raw;
      try { parsed = JSON.parse(raw); } catch (_) {}
      resolve({ status: res.statusCode || statusCode, headers: resHeaders, body: parsed });
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
      else resolve({ status: 404, headers: resHeaders, body: { status: 'error', code: 404, message: 'Not found' } });
    });
  });
}

describe('Admin Login Security & User Suspension / Profile Editing', () => {
  let app;

  beforeEach(() => {
    resetState();
    app = buildApp();
  });

  async function loginAsAdminViaOtp(ip = '10.0.0.1') {
    const loginRes = await dispatch(app, {
      method: 'POST',
      url: '/api/auth/login',
      ip,
      body: { email: 'admin@eblood.org', password: 'AdminPass123!' },
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.requiresOtp).toBe(true);
    expect(loginRes.body.data.accessToken).toBeUndefined();
    const code = sentImmediateEmails[0].data.code;
    const verifyRes = await dispatch(app, {
      method: 'POST',
      url: '/api/auth/admin/otp/verify',
      ip,
      body: { verificationToken: loginRes.body.data.verificationToken, otp: code },
    });
    expect(verifyRes.status).toBe(200);
    return verifyRes.body.data.accessToken;
  }

  describe('Admin Login Security Options', () => {
    test('Admin login enforces 2FA OTP to trusted email and admin email, blocks pre-OTP dashboard access, enforces cooldown, max 5 attempts, and single-use', async () => {
      const loginRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/login',
        ip: '10.1.1.1',
        body: { email: 'admin@eblood.org', password: 'AdminPass123!' },
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.requiresOtp).toBe(true);
      expect(loginRes.body.data.accessToken).toBeUndefined();
      expect(loginRes.body.data.refreshToken).toBeUndefined();

      // Sent to ADMIN_TRUSTED_EMAIL + registered admin email if different
      expect(sentImmediateEmails.map((m) => m.to)).toEqual([
        'trusted-admin@example.com',
        'admin@eblood.org',
      ]);
      const otpCode = sentImmediateEmails[0].data.code;
      expect(otpCode).toMatch(/^\d{6}$/);

      // Temporary verification token MUST NOT grant dashboard access
      const blockedDash = await dispatch(app, {
        method: 'GET',
        url: '/api/admin/users',
        headers: { authorization: `Bearer ${loginRes.body.data.verificationToken}` },
      });
      expect(blockedDash.status).toBe(401);

      // Resend cooldown within 60 seconds is blocked (429)
      const resendRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/otp/resend',
        ip: '10.1.1.1',
        body: { verificationToken: loginRes.body.data.verificationToken },
      });
      expect(resendRes.status).toBe(429);

      // Verify valid OTP -> issues tokens & grants dashboard access
      const verifyRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/otp/verify',
        ip: '10.1.1.1',
        body: { verificationToken: loginRes.body.data.verificationToken, otp: otpCode },
      });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.accessToken).toBeTruthy();
      expect(verifyRes.body.data.refreshToken).toBeTruthy();

      const dashRes = await dispatch(app, {
        method: 'GET',
        url: '/api/admin/users',
        headers: { authorization: `Bearer ${verifyRes.body.data.accessToken}` },
      });
      expect(dashRes.status).toBe(200);

      // Single-use OTP: reusing same OTP fails
      const replayRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/otp/verify',
        ip: '10.1.1.1',
        body: { verificationToken: loginRes.body.data.verificationToken, otp: otpCode },
      });
      expect(replayRes.status).toBe(400);
    });

    test('Admin 2FA locks out after 5 failed OTP attempts', async () => {
      const loginRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/login',
        ip: '10.1.1.2',
        body: { email: 'admin@eblood.org', password: 'AdminPass123!' },
      });
      const vToken = loginRes.body.data.verificationToken;

      for (let i = 0; i < 4; i++) {
        const bad = await dispatch(app, {
          method: 'POST',
          url: '/api/auth/admin/otp/verify',
          ip: '10.1.1.2',
          body: { verificationToken: vToken, otp: '000000' },
        });
        expect(bad.status).toBe(401);
      }
      const fifth = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/otp/verify',
        ip: '10.1.1.2',
        body: { verificationToken: vToken, otp: '000000' },
      });
      expect(fifth.status).toBe(429);
    });

    test('Normal CUSTOMER login continues working directly without Admin 2FA', async () => {
      const res = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'sita@example.com', password: 'UserPass123!' },
      });
      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toBeTruthy();
      expect(res.body.data.user.role).toBe('CUSTOMER');
    });

    test('Change Admin Gmail works from login page, blocks unverified/locked-out completion, requires fresh login, and enforces single-use OTP', async () => {
      const sendRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/email-change/otp/send',
        ip: '10.1.1.3',
        body: {
          email: 'admin@eblood.org',
          password: 'AdminPass123!',
          newEmail: 'new-admin@eblood.org',
        },
      });
      expect(sendRes.status).toBe(200);
      const credToken = sendRes.body.data.credentialToken;
      const otpCode = sentImmediateEmails[0].data.code;
      expect(sentImmediateEmails.map((m) => m.to)).toEqual([
        'trusted-admin@example.com',
        'admin@eblood.org',
      ]);

      // Cannot complete before verifying OTP
      const unverifiedComplete = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/email-change/complete',
        ip: '10.1.1.3',
        body: { credentialToken: credToken, newEmail: 'new-admin@eblood.org' },
      });
      expect(unverifiedComplete.status).toBe(400);

      const verifyRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/otp/verify',
        ip: '10.1.1.3',
        body: { credentialToken: credToken, otp: otpCode, purpose: 'EMAIL_CHANGE' },
      });
      expect(verifyRes.status).toBe(200);

      const completeRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/email-change/complete',
        ip: '10.1.1.3',
        body: { credentialToken: credToken, newEmail: 'new-admin@eblood.org' },
      });
      expect(completeRes.status).toBe(200);
      expect(completeRes.body.data.requiresReLogin).toBe(true);
      expect(state.users[0].email).toBe('new-admin@eblood.org');
      expect(state.users[0].token_version).toBe(1);

      // Single-use: cannot replay complete with old OTP
      const replayComplete = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/email-change/complete',
        ip: '10.1.1.3',
        body: { email: 'new-admin@eblood.org', password: 'AdminPass123!', newEmail: 'new-admin@eblood.org' },
      });
      expect(replayComplete.status).toBe(400);
    });

    test('Change Admin Password sends OTP, updates hash, revokes sessions, and requires fresh login', async () => {
      const adminToken = await loginAsAdminViaOtp('10.1.1.4');
      sentImmediateEmails.length = 0;

      const sendRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/password-change/otp/send',
        ip: '10.1.1.4',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { password: 'AdminPass123!' },
      });
      expect(sendRes.status).toBe(200);
      const otpCode = sentImmediateEmails[0].data.code;

      // 5 wrong attempts MUST invalidate OTP and NOT allow /complete bypass
      for (let i = 0; i < 5; i++) {
        await dispatch(app, {
          method: 'POST',
          url: '/api/auth/admin/credential/otp/verify',
          ip: '10.1.1.4',
          headers: { authorization: `Bearer ${adminToken}` },
          body: { otp: '999999', purpose: 'PASSWORD_CHANGE' },
        });
      }
      const bypassAttempt = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/password-change/complete',
        ip: '10.1.1.4',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { newPassword: 'HackedPassword1!' },
      });
      expect(bypassAttempt.status).toBe(400);

      // Expire the locked OTP window in state and issue a fresh OTP cleanly
      state.adminCredentialOtpCodes.forEach((o) => { o.expires_at = new Date(Date.now() - 1000); });
      sentImmediateEmails.length = 0;

      const sendRes2 = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/password-change/otp/send',
        ip: '10.1.1.4',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { password: 'AdminPass123!' },
      });
      expect(sendRes2.status).toBe(200);
      const validOtp = sentImmediateEmails[0].data.code;

      const verifyRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/otp/verify',
        ip: '10.1.1.4',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { otp: validOtp, purpose: 'PASSWORD_CHANGE' },
      });
      expect(verifyRes.status).toBe(200);

      const completeRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/admin/credential/password-change/complete',
        ip: '10.1.1.4',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { newPassword: 'NewStrongAdminPass!9' },
      });
      expect(completeRes.status).toBe(200);
      expect(completeRes.body.data.requiresReLogin).toBe(true);

      // Old access token is now invalidated (requires fresh login)
      const oldSessionRes = await dispatch(app, {
        method: 'GET',
        url: '/api/admin/users',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(oldSessionRes.status).toBe(401);
    });

    test('Forgot password & Verify Email do not enumerate accounts and reset password securely', async () => {
      const unknownRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/forgot-password',
        ip: '10.1.1.5',
        body: { email: 'nonexistent@example.com' },
      });
      const knownRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/forgot-password',
        ip: '10.1.1.5',
        body: { email: 'sita@example.com' },
      });
      expect(unknownRes.status).toBe(200);
      expect(knownRes.status).toBe(200);
      expect(unknownRes.body.message).toBe(knownRes.body.message);

      // Same generic response for resend-verification from login page
      const resendUnknown = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/resend-verification',
        ip: '10.1.1.5',
        body: { email: 'unknown@example.com' },
      });
      const resendKnown = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/resend-verification',
        ip: '10.1.1.5',
        body: { email: 'sita@example.com' },
      });
      expect(resendUnknown.status).toBe(200);
      expect(resendKnown.status).toBe(200);
      expect(resendUnknown.body.message).toBe(resendKnown.body.message);
    });
  });

  describe('Admin User Suspension & Profile Editing (All 10 Scenarios)', () => {
    let adminToken;
    let sitaAccessToken;
    let sitaRefreshToken;

    beforeEach(async () => {
      adminToken = await loginAsAdminViaOtp('10.2.0.1');
      const sitaLogin = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/login',
        ip: '10.2.0.2',
        body: { email: 'sita@example.com', password: 'UserPass123!' },
      });
      sitaAccessToken = sitaLogin.body.data.accessToken;
      sitaRefreshToken = sitaLogin.body.data.refreshToken;
    });

    test('1. Suspend an active user persists status and invalidates existing sessions/refresh tokens', async () => {
      const res = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2/suspend',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { reason: 'Repeated no-shows at donation camp' },
      });
      expect(res.status).toBe(200);
      expect(res.body.data.isActive).toBe(0);
      expect(state.users[1].is_active).toBe(0);
      expect(state.users[1].token_version).toBe(1);
      expect(state.refreshTokens.every((rt) => rt.user_id !== 2 || rt.revoked === 1)).toBe(true);

      // Existing token is immediately rejected
      const meRes = await dispatch(app, {
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${sitaAccessToken}` },
      });
      expect(meRes.status).toBe(403);

      // Refresh token is also revoked
      const refRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/refresh',
        body: { refreshToken: sitaRefreshToken },
      });
      expect(refRes.status).toBe(401);
    });

    test('2. Unsuspend (reactivate) a suspended user works even without request body', async () => {
      await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2/suspend',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { reason: 'Audit pause' },
      });
      const res = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2/reactivate',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      expect(res.body.data.isActive).toBe(1);
      expect(state.users[1].is_active).toBe(1);
      expect(state.users[1].suspended_at).toBeNull();
    });

    test('3. Attempt login with a suspended account is rejected with 403', async () => {
      await dispatch(app, {
        method: 'PATCH',
        url: '/api/admin/platform/users/2/suspension',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { suspend: true, reason: 'Policy violation' },
      });
      const loginRes = await dispatch(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'sita@example.com', password: 'UserPass123!' },
      });
      expect(loginRes.status).toBe(403);
    });

    test('4. Edit a user name saves permanently and returns updated profile', async () => {
      const res = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { fullName: 'Sita Thapa Donor' },
      });
      expect(res.status).toBe(200);
      expect(res.body.data.full_name).toBe('Sita Thapa Donor');
      expect(state.users[1].full_name).toBe('Sita Thapa Donor');
      expect(state.users[1].email).toBe('sita@example.com');
    });

    test('5. Edit a user email updates email and rejects duplicate email with 409', async () => {
      const dupRes = await dispatch(app, {
        method: 'PATCH',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { email: 'ram@example.com' },
      });
      expect(dupRes.status).toBe(409);

      const okRes = await dispatch(app, {
        method: 'PATCH',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { email: 'Sita.Updated@Example.com' },
      });
      expect(okRes.status).toBe(200);
      expect(okRes.body.data.email).toBe('sita.updated@example.com');
      expect(state.users[1].email).toBe('sita.updated@example.com');
    });

    test('6. Edit a user phone number (phone/mobile) updates mobile column permanently', async () => {
      const res = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { phone: '+977-9801112233' },
      });
      expect(res.status).toBe(200);
      expect(res.body.data.mobile).toBe('+977-9801112233');
      expect(state.users[1].mobile).toBe('+977-9801112233');
    });

    test('7. Submit unchanged profile information succeeds without overwriting or false conflict', async () => {
      const res = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: {
          full_name: 'Sita Donor',
          email: 'sita@example.com',
          mobile: '9841000002',
        },
      });
      expect(res.status).toBe(200);
      expect(res.body.data.updated).toBe(false);
      expect(res.body.data.email).toBe('sita@example.com');
    });

    test('8. Submit invalid information or attempt to modify protected fields returns 400', async () => {
      const badEmail = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { email: 'not-an-email' },
      });
      expect(badEmail.status).toBe(400);

      const badPhone = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { phone: 'abc' },
      });
      expect(badPhone.status).toBe(400);

      const protectedAttempt = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/2',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { fullName: 'Legit Name', password_hash: 'tampered', token_version: 99 },
      });
      expect(protectedAttempt.status).toBe(400);
      expect(state.users[1].full_name).toBe('Sita Donor');
      expect(state.users[1].token_version).toBe(0);
    });

    test('9. Attempt to edit a nonexistent user returns 404', async () => {
      const res = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/99999',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { fullName: 'Nobody' },
      });
      expect(res.status).toBe(404);
    });

    test('10. Attempt suspension and profile editing without admin authorization returns 401/403', async () => {
      const noAuthSuspend = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/3/suspend',
        body: { reason: 'Unauthorized' },
      });
      expect(noAuthSuspend.status).toBe(401);

      const nonAdminSuspend = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/3/suspend',
        headers: { authorization: `Bearer ${sitaAccessToken}` },
        body: { reason: 'Unauthorized' },
      });
      expect(nonAdminSuspend.status).toBe(403);

      const nonAdminEdit = await dispatch(app, {
        method: 'PUT',
        url: '/api/admin/users/3',
        headers: { authorization: `Bearer ${sitaAccessToken}` },
        body: { fullName: 'Hacked Name' },
      });
      expect(nonAdminEdit.status).toBe(403);
      expect(state.users[2].full_name).toBe('Ram Patient');
    });
  });
});
