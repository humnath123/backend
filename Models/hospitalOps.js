const { query } = require('../Database/pg.js');
const { withTransaction } = require('../Utils/transaction');
const { httpError } = require('../Utils/httpError');

/**
 * Hospital dashboard data access: branches, staff and permissions, inter-facility
 * transfers, operational alerts, par levels, analytics and report queries.
 *
 * Every function takes the hospital id resolved by Utils/tenant.js, so nothing
 * here re-checks ownership — the router does that once per request.
 */

// -------------------------------------------------------------- branches ---

async function listBranches(hospitalId) {
  const r = await query(
    `SELECT id, name, street, district, latitude, longitude, phone, opening_hours,
            is_primary, status, created_at
     FROM hospital_branches WHERE hospital_id = $1
     ORDER BY is_primary DESC, name`,
    [hospitalId]
  );
  return r.rows;
}

async function createBranch(hospitalId, data) {
  return withTransaction(async (client) => {
    if (data.isPrimary) {
      await client.query('UPDATE hospital_branches SET is_primary = FALSE WHERE hospital_id = $1', [hospitalId]);
    }
    const r = await client.query(
      `INSERT INTO hospital_branches
         (hospital_id, name, street, district, latitude, longitude, phone, opening_hours, is_primary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, name, street, district, latitude, longitude, phone, opening_hours, is_primary, status, created_at`,
      [
        hospitalId,
        data.name,
        data.street || null,
        data.district || null,
        data.latitude || null,
        data.longitude || null,
        data.phone || null,
        data.openingHours || null,
        Boolean(data.isPrimary),
      ]
    );
    return r.rows[0];
  });
}

async function updateBranch(hospitalId, branchId, patch) {
  const map = {
    name: 'name',
    street: 'street',
    district: 'district',
    latitude: 'latitude',
    longitude: 'longitude',
    phone: 'phone',
    openingHours: 'opening_hours',
    isPrimary: 'is_primary',
  };

  return withTransaction(async (client) => {
    if (patch.isPrimary) {
      await client.query('UPDATE hospital_branches SET is_primary = FALSE WHERE hospital_id = $1', [hospitalId]);
    }

    const fields = [];
    const params = [];
    Object.entries(map).forEach(([key, column]) => {
      if (patch[key] !== undefined) {
        params.push(patch[key]);
        fields.push(`${column} = $${params.length}`);
      }
    });
    if (!fields.length) throw httpError(400, 'Nothing to update.');
    fields.push('updated_at = CURRENT_TIMESTAMP');

    params.push(branchId, hospitalId);
    const r = await client.query(
      `UPDATE hospital_branches SET ${fields.join(', ')}
       WHERE id = $${params.length - 1} AND hospital_id = $${params.length}
       RETURNING id, name, street, district, latitude, longitude, phone, opening_hours, is_primary, status`,
      params
    );
    if (!r.rowCount) throw httpError(404, 'Branch not found.');
    return r.rows[0];
  });
}

async function deleteBranch(hospitalId, branchId) {
  const primary = await query(
    'SELECT is_primary FROM hospital_branches WHERE id = $1 AND hospital_id = $2',
    [branchId, hospitalId]
  );
  if (!primary.rows.length) throw httpError(404, 'Branch not found.');
  if (primary.rows[0].is_primary) {
    throw httpError(409, 'Set another branch as primary before deleting this one.');
  }

  await query('DELETE FROM hospital_branches WHERE id = $1 AND hospital_id = $2', [branchId, hospitalId]);
  return { branchId, removed: true };
}

// ----------------------------------------------------------------- staff ---

async function listStaff(hospitalId) {
  const r = await query(
    `SELECT s.id, s.user_id, s.branch_id, s.staff_role, s.permissions, s.is_active, s.created_at,
            u.full_name, u.email, u.mobile, b.name AS branch_name
     FROM hospital_staff s
     JOIN users u ON u.user_id = s.user_id
     LEFT JOIN hospital_branches b ON b.id = s.branch_id
     WHERE s.hospital_id = $1
     ORDER BY s.is_active DESC, u.full_name`,
    [hospitalId]
  );
  return r.rows;
}

async function addStaff(hospitalId, inviterId, data) {
  const user = await query('SELECT user_id, full_name FROM users WHERE user_id = $1', [data.userId]);
  if (!user.rows.length) throw httpError(404, 'User not found.');

  const r = await query(
    `INSERT INTO hospital_staff (hospital_id, branch_id, user_id, staff_role, permissions, invited_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (hospital_id, user_id) DO UPDATE
       SET staff_role = EXCLUDED.staff_role,
           branch_id = EXCLUDED.branch_id,
           permissions = EXCLUDED.permissions,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP
     RETURNING id, user_id, branch_id, staff_role, permissions, is_active, created_at`,
    [hospitalId, data.branchId || null, data.userId, data.staffRole, JSON.stringify(data.permissions || []), inviterId]
  );
  return { ...r.rows[0], fullName: user.rows[0].full_name };
}

async function updateStaff(hospitalId, staffId, patch) {
  const fields = [];
  const params = [];
  const map = { staffRole: 'staff_role', branchId: 'branch_id', isActive: 'is_active' };

  Object.entries(map).forEach(([key, column]) => {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      fields.push(`${column} = $${params.length}`);
    }
  });
  if (patch.permissions !== undefined) {
    params.push(JSON.stringify(patch.permissions));
    fields.push(`permissions = $${params.length}::jsonb`);
  }
  if (!fields.length) throw httpError(400, 'Nothing to update.');
  fields.push('updated_at = CURRENT_TIMESTAMP');

  params.push(staffId, hospitalId);
  const r = await query(
    `UPDATE hospital_staff SET ${fields.join(', ')}
     WHERE id = $${params.length - 1} AND hospital_id = $${params.length}
     RETURNING id, user_id, branch_id, staff_role, permissions, is_active`,
    params
  );
  if (!r.rowCount) throw httpError(404, 'Staff member not found.');
  return r.rows[0];
}

async function removeStaff(hospitalId, staffId) {
  const r = await query('DELETE FROM hospital_staff WHERE id = $1 AND hospital_id = $2', [staffId, hospitalId]);
  if (!r.rowCount) throw httpError(404, 'Staff member not found.');
  return { staffId, removed: true };
}

async function createInvite(hospitalId, inviterId, { email, staffRole, permissions }) {
  const token = require('crypto').randomBytes(24).toString('hex');
  const r = await query(
    `INSERT INTO staff_invites (hospital_id, email, staff_role, permissions, token, expires_at, invited_by)
     VALUES ($1, $2, $3, $4::jsonb, $5, CURRENT_TIMESTAMP + interval '7 days', $6)
     RETURNING id, email, staff_role, permissions, expires_at, created_at`,
    [hospitalId, email.toLowerCase(), staffRole, JSON.stringify(permissions || []), token, inviterId]
  );
  return { ...r.rows[0], token };
}

/**
 * Redeem an invite for the signed-in user, provided the e-mail matches.
 * @param {string} token
 * @param {{ userId: number, email: string }} user
 */
async function acceptInvite(token, user) {
  return withTransaction(async (client) => {
    const invite = await client.query(
      `SELECT * FROM staff_invites
       WHERE token = $1 AND accepted_at IS NULL AND expires_at > CURRENT_TIMESTAMP
       FOR UPDATE`,
      [token]
    );
    if (!invite.rows.length) throw httpError(400, 'This invitation is invalid or has expired.');

    const row = invite.rows[0];
    if (row.email.toLowerCase() !== String(user.email || '').toLowerCase()) {
      throw httpError(403, 'This invitation was sent to a different e-mail address.');
    }

    await client.query(
      `INSERT INTO hospital_staff (hospital_id, user_id, staff_role, permissions, invited_by)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (hospital_id, user_id) DO UPDATE
         SET staff_role = EXCLUDED.staff_role, permissions = EXCLUDED.permissions,
             is_active = TRUE, updated_at = CURRENT_TIMESTAMP`,
      [row.hospital_id, user.userId, row.staff_role, JSON.stringify(row.permissions || []), row.invited_by]
    );

    await client.query('UPDATE staff_invites SET accepted_at = CURRENT_TIMESTAMP WHERE id = $1', [row.id]);

    return { hospitalId: row.hospital_id, staffRole: row.staff_role };
  });
}

// ------------------------------------------------------------- transfers ---

const TRANSFER_SELECT = `
  SELECT t.*,
         COALESCE(fh.name, fb.name) AS from_name,
         COALESCE(th.name, tb.name) AS to_name
  FROM blood_transfers t
  LEFT JOIN hospitals fh ON t.from_type = 'HOSPITAL' AND fh.id = t.from_id
  LEFT JOIN blood_banks fb ON t.from_type = 'BLOOD_BANK' AND fb.id = t.from_id
  LEFT JOIN hospitals th ON t.to_type = 'HOSPITAL' AND th.id = t.to_id
  LEFT JOIN blood_banks tb ON t.to_type = 'BLOOD_BANK' AND tb.id = t.to_id
`;

function transferCode() {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const rand = Math.floor(Math.random() * 900 + 100);
  return `TR-${stamp}-${rand}`;
}

async function createTransfer(fromType, fromId, requestedBy, data) {
  if (data.toType === fromType && Number(data.toId) === Number(fromId)) {
    throw httpError(400, 'A facility cannot transfer stock to itself.');
  }

  const table = data.toType === 'HOSPITAL' ? 'hospitals' : 'blood_banks';
  const target = await query(`SELECT id, name FROM ${table} WHERE id = $1`, [data.toId]);
  if (!target.rows.length) throw httpError(404, 'Destination facility not found.');

  if (fromType === 'HOSPITAL') {
    const stock = await query(
      `SELECT COALESCE(available_quantity, 0)::int AS units
       FROM hospital_inventory
       WHERE hospital_id = $1 AND blood_group = $2 AND component = $3 AND status = 'AVAILABLE'`,
      [fromId, data.bloodGroup, data.component]
    );
    if (stock.rows[0].units < data.units) {
      throw httpError(409, `Only ${stock.rows[0].units} unit(s) of ${data.bloodGroup} ${data.component} are available.`);
    }
  }

  const r = await query(
    `INSERT INTO blood_transfers
       (transfer_code, from_type, from_id, to_type, to_id, blood_group, component, units, requested_by, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      transferCode(),
      fromType,
      fromId,
      data.toType,
      data.toId,
      data.bloodGroup,
      data.component,
      data.units,
      requestedBy,
      data.note || null,
    ]
  );

  const row = await query(`${TRANSFER_SELECT} WHERE t.id = $1`, [r.rows[0].id]);
  return row.rows[0];
}

async function listTransfers({ type, id, status, limit, offset }) {
  const params = [type, id];
  let where = `WHERE ((t.from_type = $1 AND t.from_id = $2) OR (t.to_type = $1 AND t.to_id = $2))`;
  if (status) {
    params.push(status);
    where += ` AND t.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM blood_transfers t ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `${TRANSFER_SELECT} ${where} ORDER BY t.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

/**
 * State machine for a transfer. Only the receiving facility may approve or
 * reject, only the sending facility may dispatch or cancel, and only the
 * receiver may mark it received.
 *
 * @param {{ type: string, id: number, userId: number }} actor
 */
async function decideTransfer(transferId, actor, { action, reason }) {
  return withTransaction(async (client) => {
    const current = await client.query('SELECT * FROM blood_transfers WHERE id = $1 FOR UPDATE', [transferId]);
    if (!current.rows.length) throw httpError(404, 'Transfer not found.');

    const transfer = current.rows[0];
    const isSender = transfer.from_type === actor.type && Number(transfer.from_id) === Number(actor.id);
    const isReceiver = transfer.to_type === actor.type && Number(transfer.to_id) === Number(actor.id);

    if (!isSender && !isReceiver) throw httpError(403, 'This transfer does not involve your facility.');

    const allow = {
      REQUESTED: { APPROVE: isReceiver, REJECT: isReceiver, CANCEL: isSender },
      APPROVED: { DISPATCH: isSender, CANCEL: isSender },
      DISPATCHED: { RECEIVE: isReceiver },
    };
    const allowed = allow[transfer.status] || {};
    if (!allowed[action]) {
      throw httpError(409, `Cannot ${action.toLowerCase()} a transfer that is ${transfer.status.toLowerCase()}.`);
    }

    const nextStatus = {
      APPROVE: 'APPROVED',
      REJECT: 'REJECTED',
      DISPATCH: 'DISPATCHED',
      RECEIVE: 'RECEIVED',
      CANCEL: 'CANCELLED',
    }[action];

    const stamps = {
      APPROVE: 'approved_at = CURRENT_TIMESTAMP, approved_by = $3',
      REJECT: 'approved_at = CURRENT_TIMESTAMP, approved_by = $3',
      DISPATCH: 'dispatched_at = CURRENT_TIMESTAMP',
      RECEIVE: 'received_at = CURRENT_TIMESTAMP',
      CANCEL: '',
    }[action];

    await client.query(
      `UPDATE blood_transfers
       SET status = $1, rejected_reason = COALESCE($4, rejected_reason),
           updated_at = CURRENT_TIMESTAMP${stamps ? `, ${stamps}` : ''}
       WHERE id = $2`,
      [nextStatus, transferId, actor.userId, reason || null]
    );

    // Stock leaves the sender on dispatch and arrives at the receiver on
    // receipt. Hospitals hold aggregate rows; blood banks hold individual units.
    if (action === 'DISPATCH') {
      if (transfer.from_type === 'HOSPITAL') {
        await client.query(
          `UPDATE hospital_inventory
           SET quantity = GREATEST(quantity - $1, 0),
               available_quantity = GREATEST(available_quantity - $1, 0),
               updated_at = CURRENT_TIMESTAMP
           WHERE hospital_id = $2 AND blood_group = $3 AND component = $4`,
          [transfer.units, transfer.from_id, transfer.blood_group, transfer.component]
        );
      } else {
        await client.query(
          `WITH picked AS (
             SELECT id FROM blood_units
             WHERE blood_bank_id = $1 AND blood_group = $2 AND component = $3 AND status = 'AVAILABLE'
             ORDER BY expiry_date
             LIMIT $4
           )
           UPDATE blood_units u
           SET status = 'TRANSFERRED', updated_at = CURRENT_TIMESTAMP
           FROM picked
           WHERE u.id = picked.id`,
          [transfer.from_id, transfer.blood_group, transfer.component, transfer.units]
        );
      }
    }

    if (action === 'RECEIVE') {
      if (transfer.to_type === 'HOSPITAL') {
        await client.query(
          `INSERT INTO hospital_inventory
             (hospital_id, blood_group, component, quantity, available_quantity, status)
           VALUES ($1, $2, $3, $4, $4, 'AVAILABLE')
           ON CONFLICT (hospital_id, blood_group, component)
           DO UPDATE SET quantity = hospital_inventory.quantity + EXCLUDED.quantity,
                         available_quantity = hospital_inventory.available_quantity + EXCLUDED.available_quantity,
                         updated_at = CURRENT_TIMESTAMP`,
          [transfer.to_id, transfer.blood_group, transfer.component, transfer.units]
        );
      } else {
        // Every unit gets its own code so it can be scanned and crossmatched.
        await client.query(
          `INSERT INTO blood_units
             (unit_code, barcode_value, blood_bank_id, blood_group, component,
              collection_date, expiry_date, storage_location, status)
           SELECT 'BU-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' ||
                    upper(substr(md5(random()::text || g::text || clock_timestamp()::text), 1, 6)),
                  'BC' || upper(substr(md5(random()::text || g::text || clock_timestamp()::text), 1, 10)),
                  $1, $2, $3, CURRENT_DATE, CURRENT_DATE + 35, 'INBOUND', 'AVAILABLE'
           FROM generate_series(1, $4) AS g`,
          [transfer.to_id, transfer.blood_group, transfer.component, transfer.units]
        );
      }
    }

    const row = await client.query(`${TRANSFER_SELECT} WHERE t.id = $1`, [transferId]);
    return row.rows[0];
  });
}

// ---------------------------------------------------------------- alerts ---

async function listAlerts(hospitalId, { limit = 50, unreadOnly = false }) {
  const r = await query(
    `SELECT id, kind, severity, title, payload, read_at, created_at
     FROM hospital_alerts
     WHERE hospital_id = $1 ${unreadOnly ? 'AND read_at IS NULL' : ''}
     ORDER BY created_at DESC
     LIMIT $2`,
    [hospitalId, limit]
  );
  return r.rows;
}

async function markAlertRead(hospitalId, alertId) {
  const r = await query(
    'UPDATE hospital_alerts SET read_at = CURRENT_TIMESTAMP WHERE id = $1 AND hospital_id = $2 RETURNING id, read_at',
    [alertId, hospitalId]
  );
  if (!r.rowCount) throw httpError(404, 'Alert not found.');
  return r.rows[0];
}

/**
 * Recompute EXPIRY and LOW_STOCK alerts from the current inventory and par
 * levels. Idempotent: an identical unread alert from the last day is not
 * duplicated.
 */
async function refreshAlerts(hospitalId) {
  const expiry = await query(
    `SELECT blood_group, component, available_quantity AS units,
            nearest_expiry_date AS first_expiry
     FROM hospital_inventory
     WHERE hospital_id = $1 AND status = 'AVAILABLE' AND available_quantity > 0
       AND nearest_expiry_date IS NOT NULL AND nearest_expiry_date <= CURRENT_DATE + 7`,
    [hospitalId]
  );

  const low = await query(
    `SELECT p.blood_group, p.component, p.min_units,
            COALESCE(MAX(i.available_quantity), 0)::int AS current_units
     FROM hospital_inventory_par p
     LEFT JOIN hospital_inventory i
       ON i.hospital_id = p.hospital_id AND i.blood_group = p.blood_group
      AND i.component = p.component AND i.status = 'AVAILABLE'
     WHERE p.hospital_id = $1
     GROUP BY p.blood_group, p.component, p.min_units
     HAVING COALESCE(MAX(i.available_quantity), 0) < p.min_units`,
    [hospitalId]
  );

  let created = 0;
  for (const row of expiry.rows) {
    created += await insertAlertIfNew(hospitalId, 'EXPIRY', 'WARNING',
      `${row.units} unit(s) of ${row.blood_group} ${row.component} expire by ${String(row.first_expiry).slice(0, 10)}`,
      { bloodGroup: row.blood_group, component: row.component, units: row.units });
  }
  for (const row of low.rows) {
    created += await insertAlertIfNew(hospitalId, 'LOW_STOCK', row.current_units === 0 ? 'CRITICAL' : 'WARNING',
      `${row.blood_group} ${row.component} is below par (${row.current_units}/${row.min_units})`,
      { bloodGroup: row.blood_group, component: row.component, current: row.current_units, par: row.min_units });
  }

  return { created };
}

async function insertAlertIfNew(hospitalId, kind, severity, title, payload) {
  const exists = await query(
    `SELECT 1 FROM hospital_alerts
     WHERE hospital_id = $1 AND kind = $2 AND title = $3 AND read_at IS NULL
       AND created_at > CURRENT_TIMESTAMP - interval '1 day'
     LIMIT 1`,
    [hospitalId, kind, title]
  );
  if (exists.rows.length) return 0;

  await query(
    `INSERT INTO hospital_alerts (hospital_id, kind, severity, title, payload)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [hospitalId, kind, severity, title, JSON.stringify(payload)]
  );
  return 1;
}

/**
 * Add units to hospital stock (collection received, transfer in, manual entry).
 *
 * `mode = 'SET'` records the shelf count after a physical stock take instead of
 * adding to it, which is what a hospital actually does with a clipboard.
 *
 * @param {number} hospitalId
 * @param {{ bloodGroup: string, component: string, units: number, expiryDate?: string, mode?: 'ADD'|'SET' }} data
 */
async function intakeStock(hospitalId, { bloodGroup, component, units, expiryDate, mode = 'ADD' }) {
  if (mode === 'SET') {
    const r = await query(
      `INSERT INTO hospital_inventory
         (hospital_id, blood_group, component, quantity, available_quantity, nearest_expiry_date, status)
       VALUES ($1, $2, $3, $4, $4, $5, 'AVAILABLE')
       ON CONFLICT (hospital_id, blood_group, component)
       DO UPDATE SET quantity = EXCLUDED.quantity,
                     available_quantity = EXCLUDED.available_quantity,
                     nearest_expiry_date = EXCLUDED.nearest_expiry_date,
                     updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [hospitalId, bloodGroup, component, units, expiryDate || null]
    );
    return r.rows[0];
  }

  const r = await query(
    `INSERT INTO hospital_inventory
       (hospital_id, blood_group, component, quantity, available_quantity, nearest_expiry_date, status)
     VALUES ($1, $2, $3, $4, $4, $5, 'AVAILABLE')
     ON CONFLICT (hospital_id, blood_group, component)
     DO UPDATE SET quantity = hospital_inventory.quantity + EXCLUDED.quantity,
                   available_quantity = hospital_inventory.available_quantity + EXCLUDED.available_quantity,
                   nearest_expiry_date = LEAST(
                     COALESCE(hospital_inventory.nearest_expiry_date, EXCLUDED.nearest_expiry_date),
                     COALESCE(EXCLUDED.nearest_expiry_date, hospital_inventory.nearest_expiry_date)
                   ),
                   updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [hospitalId, bloodGroup, component, units, expiryDate || null]
  );
  return r.rows[0];
}

// ------------------------------------------------------------- par levels ---

async function listPar(hospitalId) {
  const r = await query(
    `SELECT p.id, p.blood_group, p.component, p.min_units, p.target_units,
            COALESCE(MAX(i.available_quantity), 0)::int AS current_units
     FROM hospital_inventory_par p
     LEFT JOIN hospital_inventory i
       ON i.hospital_id = p.hospital_id AND i.blood_group = p.blood_group
      AND i.component = p.component AND i.status = 'AVAILABLE'
     WHERE p.hospital_id = $1
     GROUP BY p.id, p.blood_group, p.component, p.min_units, p.target_units
     ORDER BY p.blood_group, p.component`,
    [hospitalId]
  );
  return r.rows;
}

async function setPar(hospitalId, { bloodGroup, component, minUnits, targetUnits = 0 }) {
  const r = await query(
    `INSERT INTO hospital_inventory_par
       (hospital_id, blood_group, component, min_units, target_units)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (hospital_id, blood_group, component)
     DO UPDATE SET min_units = EXCLUDED.min_units,
                   target_units = EXCLUDED.target_units,
                   updated_at = CURRENT_TIMESTAMP
     RETURNING id, blood_group, component, min_units, target_units`,
    [hospitalId, bloodGroup, component, minUnits, targetUnits]
  );
  return r.rows[0];
}

// ------------------------------------------------------------- analytics ---

/**
 * Headline numbers for the hospital dashboard.
 */
async function analytics(hospitalId, days = 30) {
  const [requests, donations, inventory, transfers, responseTime] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('FULFILLED', 'COMPLETED', 'DONATION_COMPLETED'))::int AS fulfilled,
              COUNT(*) FILTER (WHERE priority = 'EMERGENCY')::int AS emergency
       FROM blood_requests
       WHERE hospital_id = $1 AND created_at >= CURRENT_TIMESTAMP - ($2 || ' days')::interval`,
      [hospitalId, days]
    ),
    query(
      `SELECT COUNT(*)::int AS total, COALESCE(SUM(units), 0)::int AS units
       FROM donation_records
       WHERE hospital_org_id = (SELECT org_id FROM hospitals WHERE id = $1)
         AND donation_date >= CURRENT_TIMESTAMP - ($2 || ' days')::interval`,
      [hospitalId, days]
    ).catch(() => ({ rows: [{ total: 0, units: 0 }] })),
    query(
      `SELECT blood_group, component, available_quantity::int AS units,
              reserved_quantity::int AS reserved, nearest_expiry_date
       FROM hospital_inventory
       WHERE hospital_id = $1 AND status = 'AVAILABLE'
       ORDER BY blood_group, component`,
      [hospitalId]
    ),
    query(
      `SELECT status, COUNT(*)::int AS total FROM blood_transfers
       WHERE (from_type = 'HOSPITAL' AND from_id = $1) OR (to_type = 'HOSPITAL' AND to_id = $1)
       GROUP BY status`,
      [hospitalId]
    ),
    query(
      `SELECT ROUND(AVG(EXTRACT(EPOCH FROM (h.change_date - b.created_at)) / 60)::numeric, 1) AS avg_minutes
       FROM blood_requests b
       JOIN blood_request_status_history h ON h.request_id = b.request_id
       WHERE b.hospital_id = $1
         AND h.to_status IN ('DONOR_FOUND', 'APPROVED', 'SEARCHING_DONORS')
         AND b.created_at >= CURRENT_TIMESTAMP - ($2 || ' days')::interval`,
      [hospitalId, days]
    ).catch(() => ({ rows: [{ avg_minutes: null }] })),
  ]);

  const totalRequests = requests.rows[0].total;
  const fulfilled = requests.rows[0].fulfilled;

  return {
    windowDays: days,
    requests: {
      total: totalRequests,
      fulfilled,
      emergency: requests.rows[0].emergency,
      fillRate: totalRequests ? Number(((fulfilled / totalRequests) * 100).toFixed(1)) : 0,
    },
    donations: donations.rows[0],
    inventory: inventory.rows,
    transfers: transfers.rows,
    averageResponseMinutes: responseTime.rows[0].avg_minutes,
  };
}

// ------------------------------------------------------ requests & flow ----

async function listRequests(hospitalId, { limit, offset, status, priority }) {
  const params = [hospitalId];
  const where = ['br.hospital_id = $1'];
  if (status) {
    params.push(status);
    where.push(`br.status = $${params.length}`);
  }
  if (priority) {
    params.push(priority);
    where.push(`br.priority = $${params.length}`);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = await query(`SELECT COUNT(*)::int AS total FROM blood_requests br ${whereSql}`, params);

  params.push(limit, offset);
  const rows = await query(
    `SELECT br.*, u.full_name AS requester_name, u.mobile AS requester_mobile
     FROM blood_requests br
     LEFT JOIN users u ON u.user_id = br.created_by
     ${whereSql}
     ORDER BY CASE br.priority WHEN 'EMERGENCY' THEN 0 ELSE 1 END, br.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function updateRequestStatus(hospitalId, requestId, actorId, actorRole, { status, note }) {
  return withTransaction(async (client) => {
    const cur = await client.query(
      'SELECT request_id, status FROM blood_requests WHERE request_id = $1 AND hospital_id = $2 FOR UPDATE',
      [requestId, hospitalId]
    );
    if (!cur.rows.length) throw httpError(404, 'Blood request not found for this hospital.');

    const prevStatus = cur.rows[0].status;
    if (['CANCELLED', 'REJECTED', 'COMPLETED', 'EXPIRED'].includes(prevStatus)) {
      throw httpError(409, `Request is already ${prevStatus.toLowerCase()}.`);
    }

    const r = await client.query(
      `UPDATE blood_requests SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE request_id = $2 RETURNING *`,
      [status, requestId]
    );

    await client.query(
      `INSERT INTO blood_request_status_history (request_id, from_status, to_status, actor_id, actor_role, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [requestId, prevStatus, status, actorId, actorRole || 'HOSPITAL', note || null]
    ).catch(() => {});

    return r.rows[0];
  });
}

// ------------------------------------------------- collections & donations -

async function listDonations(hospitalId, { limit, offset, status }) {
  const params = [hospitalId];
  const where = [
    `(dr.hospital_org_id = $1 OR dr.hospital_org_id = (SELECT org_id FROM hospitals WHERE id = $1))`,
  ];
  if (status) {
    params.push(status);
    where.push(`dr.status = $${params.length}`);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = await query(`SELECT COUNT(*)::int AS total FROM donation_records dr ${whereSql}`, params);

  params.push(limit, offset);
  const rows = await query(
    `SELECT dr.*, u.full_name AS donor_name, u.mobile AS donor_mobile, u.email AS donor_email
     FROM donation_records dr
     LEFT JOIN users u ON u.user_id = dr.donor_user_id
     ${whereSql}
     ORDER BY dr.donation_date DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function recordCollection(hospitalId, actorId, data) {
  return withTransaction(async (client) => {
    const hosp = await client.query('SELECT id, org_id FROM hospitals WHERE id = $1', [hospitalId]);
    if (!hosp.rows.length) throw httpError(404, 'Hospital not found.');

    const hospitalOrgRef = hosp.rows[0].org_id || hospitalId;
    const record = await client.query(
      `INSERT INTO donation_records
         (request_id, donor_user_id, hospital_org_id, blood_group, component, units,
          donation_date, status, verified_by, verified_at, notes)
       VALUES (NULL, $1, $2, $3, $4, $5, CURRENT_TIMESTAMP, 'COMPLETED', $6, CURRENT_TIMESTAMP, $7)
       RETURNING *`,
      [
        data.donorUserId || null,
        hospitalOrgRef,
        data.bloodGroup,
        data.component,
        data.units,
        actorId,
        data.notes || null,
      ]
    );

    if (data.donorUserId) {
      await client.query(
        `UPDATE users SET last_donation_date = CURRENT_DATE, available_to_donate = 0, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1`,
        [data.donorUserId]
      );
      await client.query(
        `UPDATE donor_profiles
         SET total_donations = COALESCE(total_donations, 0) + 1,
             last_donation_date = CURRENT_DATE,
             next_eligible_date = CURRENT_DATE + 90,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1`,
        [data.donorUserId]
      ).catch(() => {});
    }

    if (data.addToInventory !== false) {
      await client.query(
        `INSERT INTO hospital_inventory
           (hospital_id, blood_group, component, quantity, available_quantity, nearest_expiry_date, status)
         VALUES ($1, $2, $3, $4, $4, $5, 'AVAILABLE')
         ON CONFLICT (hospital_id, blood_group, component)
         DO UPDATE SET quantity = hospital_inventory.quantity + EXCLUDED.quantity,
                       available_quantity = hospital_inventory.available_quantity + EXCLUDED.available_quantity,
                       nearest_expiry_date = LEAST(
                         COALESCE(hospital_inventory.nearest_expiry_date, EXCLUDED.nearest_expiry_date),
                         COALESCE(EXCLUDED.nearest_expiry_date, hospital_inventory.nearest_expiry_date)
                       ),
                       updated_at = CURRENT_TIMESTAMP`,
        [hospitalId, data.bloodGroup, data.component, data.units, data.expiryDate || null]
      );
    }

    return record.rows[0];
  });
}

// ------------------------------------------------- blood issue/distribution -

async function issueBlood(hospitalId, actorId, data) {
  return withTransaction(async (client) => {
    const stock = await client.query(
      `SELECT id, available_quantity FROM hospital_inventory
       WHERE hospital_id = $1 AND blood_group = $2 AND component = $3 AND status = 'AVAILABLE'
       FOR UPDATE`,
      [hospitalId, data.bloodGroup, data.component]
    );

    const available = stock.rows.length ? Number(stock.rows[0].available_quantity) : 0;
    if (available < data.units) {
      throw httpError(409, `Only ${available} unit(s) of ${data.bloodGroup} ${data.component} available to issue.`);
    }

    await client.query(
      `UPDATE hospital_inventory
       SET quantity = GREATEST(quantity - $1, 0),
           available_quantity = available_quantity - $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [data.units, stock.rows[0].id]
    );

    const issue = await client.query(
      `INSERT INTO hospital_blood_issues
         (hospital_id, request_id, blood_group, component, units, patient_name, ward, issued_to, crossmatch_ref, notes, issued_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        hospitalId,
        data.requestId || null,
        data.bloodGroup,
        data.component,
        data.units,
        data.patientName,
        data.ward || null,
        data.issuedTo || null,
        data.crossmatchRef || null,
        data.notes || null,
        actorId,
      ]
    );

    await client.query(
      `INSERT INTO audit_logs (entity_type, entity_id, action, changed_by, actor_id, change_date, new_values)
       VALUES ('HOSPITAL_ISSUE', $1, 'BLOOD_ISSUED', $2, $2, CURRENT_TIMESTAMP, $3::jsonb)`,
      [issue.rows[0].id, actorId, JSON.stringify({ bloodGroup: data.bloodGroup, component: data.component, units: data.units })]
    ).catch(() => {});

    return issue.rows[0];
  });
}

async function listIssues(hospitalId, { limit, offset }) {
  const total = await query('SELECT COUNT(*)::int AS total FROM hospital_blood_issues WHERE hospital_id = $1', [hospitalId]);
  const rows = await query(
    `SELECT i.*, u.full_name AS issued_by_name
     FROM hospital_blood_issues i
     LEFT JOIN users u ON u.user_id = i.issued_by
     WHERE i.hospital_id = $1
     ORDER BY i.issued_at DESC
     LIMIT $2 OFFSET $3`,
    [hospitalId, limit, offset]
  );
  return { rows: rows.rows, total: total.rows[0].total };
}

async function listCamps(hospitalId, { limit, offset }) {
  const hosp = await query('SELECT user_id FROM hospitals WHERE id = $1', [hospitalId]);
  const ownerUserId = hosp.rows[0]?.user_id || -1;
  const total = await query(
    `SELECT COUNT(*)::int AS total FROM donation_camps
     WHERE participating_hospital_id = $1 OR (organizer_type = 'HOSPITAL' AND organizer_id = $2)`,
    [hospitalId, ownerUserId]
  );
  const rows = await query(
    `SELECT dc.*,
            (SELECT COUNT(*)::int FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id) AS registrations
     FROM donation_camps dc
     WHERE dc.participating_hospital_id = $1 OR (dc.organizer_type = 'HOSPITAL' AND dc.organizer_id = $2)
     ORDER BY dc.camp_date DESC
     LIMIT $3 OFFSET $4`,
    [hospitalId, ownerUserId, limit, offset]
  );
  return { rows: rows.rows, total: total.rows[0].total };
}

module.exports = {
  listBranches,
  createBranch,
  updateBranch,
  deleteBranch,
  listStaff,
  addStaff,
  updateStaff,
  removeStaff,
  createInvite,
  acceptInvite,
  createTransfer,
  listTransfers,
  decideTransfer,
  listAlerts,
  markAlertRead,
  refreshAlerts,
  intakeStock,
  listPar,
  setPar,
  analytics,
  listRequests,
  updateRequestStatus,
  listDonations,
  recordCollection,
  issueBlood,
  listIssues,
  listCamps,
};
