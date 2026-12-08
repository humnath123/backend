const { query } = require('../Database/pg.js');
const { withTransaction } = require('../Utils/transaction');
const { httpError } = require('../Utils/httpError');

/**
 * Blood bank operations: individual blood units (barcode / QR), status
 * transitions with an audit trail, crossmatch records, cold-chain temperature
 * logs and reservations.
 *
 * blood_units is the source of truth for a blood bank. The older aggregate
 * table blood_inventory uses different column names and value sets, so a small
 * synchroniser keeps one 'AGGREGATE' row per group and component up to date for
 * the endpoints that still read it.
 */

const COMPONENT_TO_LEGACY = {
  WHOLE_BLOOD: 'Whole Blood',
  RBC: 'PRBC',
  PLATELETS: 'Platelets',
  PLASMA: 'FFP',
};

/**
 * Allowed status transitions. A unit can never go back from ISSUED, and only a
 * tested unit may reach AVAILABLE.
 */
const TRANSITIONS = {
  QUARANTINED: ['TESTING', 'DISCARDED'],
  TESTING: ['AVAILABLE', 'DISCARDED'],
  AVAILABLE: ['RESERVED', 'CROSSMATCHED', 'ISSUED', 'TRANSFERRED', 'EXPIRED', 'DISCARDED'],
  RESERVED: ['AVAILABLE', 'CROSSMATCHED', 'ISSUED', 'EXPIRED', 'DISCARDED'],
  CROSSMATCHED: ['ISSUED', 'AVAILABLE', 'DISCARDED'],
  ISSUED: [],
  TRANSFERRED: [],
  EXPIRED: ['DISCARDED'],
  DISCARDED: [],
};

const UNIT_SELECT = `
  SELECT u.*, d.full_name AS donor_name, d.mobile AS donor_mobile
  FROM blood_units u
  LEFT JOIN users d ON d.user_id = u.donor_user_id
`;

function randomToken(length = 6) {
  return require('crypto').randomBytes(16).toString('hex').slice(0, length).toUpperCase();
}

function buildUnitCodes() {
  const day = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const suffix = randomToken(6);
  return {
    unitCode: `BU-${day}-${suffix}`,
    barcode: `BC${Date.now().toString().slice(-8)}${randomToken(4)}`,
  };
}

async function syncAggregate(client, bloodBankId, bloodGroup, component) {
  const legacyComponent = COMPONENT_TO_LEGACY[component] || 'Whole Blood';

  const counts = await client.query(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0)::int AS available,
       COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END), 0)::int AS reserved,
       COALESCE(SUM(CASE WHEN status = 'QUARANTINED' THEN 1 ELSE 0 END), 0)::int AS quarantined,
       COALESCE(COUNT(*), 0)::int AS total,
       MIN(CASE WHEN status = 'AVAILABLE' THEN expiry_date END) AS nearest_expiry
     FROM blood_units
     WHERE blood_bank_id = $1 AND blood_group = $2 AND component = $3
       AND status <> 'DISCARDED'`,
    [bloodBankId, bloodGroup, component]
  );

  const c = counts.rows[0];
  const updated = await client.query(
    `UPDATE blood_inventory
     SET quantity = $3, available_quantity = $4, reserved_quantity = $5,
         quarantined_quantity = $6, expiry_date = COALESCE($7::date, expiry_date),
         last_updated = CURRENT_TIMESTAMP
     WHERE blood_bank_id = $1 AND group_name = $2 AND component_type = $8
       AND batch_reference = 'AGGREGATE'`,
    [bloodBankId, bloodGroup, c.total, c.available, c.reserved, c.quarantined, c.nearest_expiry, legacyComponent]
  );

  if (!updated.rowCount) {
    await client.query(
      `INSERT INTO blood_inventory
         (blood_bank_id, batch_reference, group_name, component_type, quantity,
          available_quantity, reserved_quantity, quarantined_quantity, damaged_quantity,
          collected_date, expiry_date, status, last_updated)
       VALUES ($1, 'AGGREGATE', $2, $3, $4, $5, $6, $7, 0,
               CURRENT_DATE, COALESCE($8::date, CURRENT_DATE + 35), 'AVAILABLE', CURRENT_TIMESTAMP)`,
      [bloodBankId, bloodGroup, legacyComponent, c.total, c.available, c.reserved, c.quarantined, c.nearest_expiry]
    );
  }
}

// ------------------------------------------------------------------ units ---

async function listUnits(bloodBankId, { limit, offset, status, bloodGroup, component, expiringDays }) {
  const params = [bloodBankId];
  const conditions = ['u.blood_bank_id = $1'];

  if (status) {
    params.push(status);
    conditions.push(`u.status = $${params.length}`);
  }
  if (bloodGroup) {
    params.push(bloodGroup);
    conditions.push(`u.blood_group = $${params.length}`);
  }
  if (component) {
    params.push(component);
    conditions.push(`u.component = $${params.length}`);
  }
  if (expiringDays) {
    params.push(expiringDays);
    conditions.push(`u.expiry_date <= CURRENT_DATE + $${params.length}`);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const total = await query(`SELECT COUNT(*)::int AS total FROM blood_units u ${where}`, params);

  params.push(limit, offset);
  const rows = await query(
    `${UNIT_SELECT} ${where} ORDER BY u.expiry_date, u.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function findUnitByBarcode(bloodBankId, barcode) {
  const r = await query(`${UNIT_SELECT} WHERE u.blood_bank_id = $1 AND u.barcode_value = $2`, [bloodBankId, barcode]);
  if (!r.rows.length) throw httpError(404, 'No unit matches that barcode.');

  const events = await query(
    `SELECT from_status, to_status, reason, actor_id, created_at
     FROM unit_status_events WHERE unit_id = $1 ORDER BY created_at DESC`,
    [r.rows[0].id]
  );

  return { ...r.rows[0], events: events.rows };
}

async function createUnit(bloodBankId, userId, data) {
  return withTransaction(async (client) => {
    const codes = buildUnitCodes();
    const collectionDate = data.collectionDate || new Date().toISOString().slice(0, 10);
    const expiryDate = data.expiryDate || (
      data.component === 'PLATELETS'
        ? new Date(new Date(collectionDate).getTime() + 5 * 864e5).toISOString().slice(0, 10)
        : data.component === 'RBC'
          ? new Date(new Date(collectionDate).getTime() + 42 * 864e5).toISOString().slice(0, 10)
          : new Date(new Date(collectionDate).getTime() + 35 * 864e5).toISOString().slice(0, 10)
    );

    const qr = JSON.stringify({
      type: 'BLOOD_UNIT',
      unit: codes.unitCode,
      barcode: codes.barcode,
      bloodGroup: data.bloodGroup,
      component: data.component,
      expiry: expiryDate,
    });

    const r = await client.query(
      `INSERT INTO blood_units
         (unit_code, barcode_value, qr_payload, blood_bank_id, donor_user_id, blood_group,
          component, volume_ml, collection_date, expiry_date, storage_location, status, screening, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'QUARANTINED', $12::jsonb, $13)
       RETURNING *`,
      [
        codes.unitCode,
        codes.barcode,
        qr,
        bloodBankId,
        data.donorUserId || null,
        data.bloodGroup,
        data.component,
        data.volumeMl || 450,
        collectionDate,
        expiryDate,
        data.storageLocation || null,
        JSON.stringify(data.screening || {}),
        userId,
      ]
    );

    await client.query(
      `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
       VALUES ($1, NULL, 'QUARANTINED', 'Unit collected', $2)`,
      [r.rows[0].id, userId]
    );

    if (data.donorUserId) {
      await client.query(
        `INSERT INTO donation_records
           (request_id, donor_user_id, blood_group, component, units, donation_date,
            hospital_org_id, status)
         SELECT NULL, $1, $2, $3, 1, $4::date,
                (SELECT org_id FROM blood_banks WHERE id = $5), 'COMPLETED'`,
        [data.donorUserId, data.bloodGroup, data.component, collectionDate, bloodBankId]
      ).catch((e) => console.error('Donation record for unit failed:', e.message));
    }

    await syncAggregate(client, bloodBankId, data.bloodGroup, data.component);
    return r.rows[0];
  });
}

async function updateUnitStatus(bloodBankId, unitId, userId, { status, reason, requestId }) {
  return withTransaction(async (client) => {
    const current = await client.query(
      'SELECT * FROM blood_units WHERE id = $1 AND blood_bank_id = $2 FOR UPDATE',
      [unitId, bloodBankId]
    );
    if (!current.rows.length) throw httpError(404, 'Blood unit not found.');

    const unit = current.rows[0];
    const allowed = TRANSITIONS[unit.status] || [];
    if (!allowed.includes(status)) {
      throw httpError(409, `A unit that is ${unit.status.toLowerCase()} cannot become ${status.toLowerCase()}.`, {
        allowedTransitions: allowed,
      });
    }
    if (status === 'RESERVED' && !requestId && !unit.reserved_for_request_id) {
      throw httpError(400, 'Provide the request the unit is being reserved for.');
    }

    const updated = await client.query(
      `UPDATE blood_units
       SET status = $1,
           reserved_for_request_id = CASE
             WHEN $1 = 'AVAILABLE' THEN NULL
             WHEN $2::int IS NOT NULL THEN $2
             ELSE reserved_for_request_id
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND blood_bank_id = $4
       RETURNING *`,
      [status, requestId || null, unitId, bloodBankId]
    );

    await client.query(
      `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [unitId, unit.status, status, reason || null, userId]
    );

    // Mirror the change into stock_movements so the inventory audit trail shows
    // unit level activity next to the aggregate movements.
    await client.query(
      `INSERT INTO stock_movements (movement_type, quantity, previous_quantity, new_quantity, moved_by, notes)
       VALUES ($1, 1, 1, 1, $2, $3)`,
      [`UNIT_${status}`, userId, `Unit ${unit.unit_code}: ${unit.status} -> ${status}`]
    ).catch(() => {});

    await syncAggregate(client, bloodBankId, unit.blood_group, unit.component);
    return updated.rows[0];
  });
}

async function expiringUnits(bloodBankId, days = 7) {
  const r = await query(
    `${UNIT_SELECT}
     WHERE u.blood_bank_id = $1 AND u.status = 'AVAILABLE'
       AND u.expiry_date <= CURRENT_DATE + $2::int
     ORDER BY u.expiry_date`,
    [bloodBankId, days]
  );
  return r.rows;
}

async function componentSummary(bloodBankId) {
  const r = await query(
    `SELECT blood_group, component,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'AVAILABLE')::int AS available,
            COUNT(*) FILTER (WHERE status = 'RESERVED')::int AS reserved,
            COUNT(*) FILTER (WHERE status = 'QUARANTINED')::int AS quarantined,
            COUNT(*) FILTER (WHERE status = 'EXPIRED')::int AS expired,
            MIN(CASE WHEN status = 'AVAILABLE' THEN expiry_date END) AS nearest_expiry
     FROM blood_units
     WHERE blood_bank_id = $1
     GROUP BY blood_group, component
     ORDER BY blood_group, component`,
    [bloodBankId]
  );
  return r.rows;
}

async function auditTrail(bloodBankId, { limit, offset }) {
  const total = await query(
    `SELECT COUNT(*)::int AS total
     FROM unit_status_events e JOIN blood_units u ON u.id = e.unit_id
     WHERE u.blood_bank_id = $1`,
    [bloodBankId]
  );

  const rows = await query(
    `SELECT e.id, u.unit_code, u.blood_group, e.from_status, e.to_status, e.reason,
            e.created_at, actor.full_name AS actor_name
     FROM unit_status_events e
     JOIN blood_units u ON u.id = e.unit_id
     LEFT JOIN users actor ON actor.user_id = e.actor_id
     WHERE u.blood_bank_id = $1
     ORDER BY e.created_at DESC
     LIMIT $2 OFFSET $3`,
    [bloodBankId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

// ------------------------------------------------------------ crossmatch ---

async function createCrossmatch(bloodBankId, userId, data) {
  return withTransaction(async (client) => {
    const unit = await client.query(
      'SELECT id, status, blood_group, component FROM blood_units WHERE id = $1 AND blood_bank_id = $2 FOR UPDATE',
      [data.unitId, bloodBankId]
    );
    if (!unit.rows.length) throw httpError(404, 'Blood unit not found.');

    if (['ISSUED', 'DISCARDED', 'EXPIRED', 'TRANSFERRED'].includes(unit.rows[0].status)) {
      throw httpError(409, `A ${unit.rows[0].status.toLowerCase()} unit cannot be crossmatched.`);
    }

    const r = await client.query(
      `INSERT INTO crossmatch_records
         (unit_id, request_id, patient_reference, method, major_result, minor_result,
          compatibility, performed_by, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        data.unitId,
        data.requestId || null,
        data.patientReference || null,
        data.method,
        data.majorResult,
        data.minorResult,
        data.compatibility,
        userId,
        data.note || null,
      ]
    );

    if (data.compatibility === 'COMPATIBLE' && unit.rows[0].status === 'AVAILABLE') {
      await client.query(
        `UPDATE blood_units SET status = 'CROSSMATCHED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [data.unitId]
      );
      await client.query(
        `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
         VALUES ($1, 'AVAILABLE', 'CROSSMATCHED', 'Compatible crossmatch recorded', $2)`,
        [data.unitId, userId]
      );
      await syncAggregate(client, bloodBankId, unit.rows[0].blood_group, unit.rows[0].component);
    }

    if (data.compatibility === 'INCOMPATIBLE') {
      await client.query(
        `UPDATE blood_units SET status = 'DISCARDED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [data.unitId]
      );
      await client.query(
        `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
         VALUES ($1, $2, 'DISCARDED', 'Incompatible crossmatch', $3)`,
        [data.unitId, unit.rows[0].status, userId]
      );
      await syncAggregate(client, bloodBankId, unit.rows[0].blood_group, unit.rows[0].component);
    }

    return r.rows[0];
  });
}

async function listCrossmatches(bloodBankId, { limit, offset }) {
  const total = await query(
    `SELECT COUNT(*)::int AS total
     FROM crossmatch_records c JOIN blood_units u ON u.id = c.unit_id
     WHERE u.blood_bank_id = $1`,
    [bloodBankId]
  );

  const rows = await query(
    `SELECT c.*, u.unit_code, u.blood_group, u.component, actor.full_name AS performed_by_name
     FROM crossmatch_records c
     JOIN blood_units u ON u.id = c.unit_id
     LEFT JOIN users actor ON actor.user_id = c.performed_by
     WHERE u.blood_bank_id = $1
     ORDER BY c.performed_at DESC
     LIMIT $2 OFFSET $3`,
    [bloodBankId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

// ------------------------------------------------------------ cold chain ---

/**
 * A log is in range when whole blood / RBC sit at 2-6 C and plasma is at or
 * below -18 C. Platelets are kept at 20-24 C with agitation.
 */
function isWithinRange(component, temperature) {
  const t = Number(temperature);
  if (component === 'PLASMA') return t <= -18;
  if (component === 'PLATELETS') return t >= 20 && t <= 24;
  return t >= 2 && t <= 6;
}

async function logTemperature(bloodBankId, userId, data) {
  const within = isWithinRange(data.component || 'WHOLE_BLOOD', data.temperatureC);
  const r = await query(
    `INSERT INTO storage_temperature_logs
       (blood_bank_id, storage_unit_label, component, temperature_c, humidity, within_range, recorded_by, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      bloodBankId,
      data.storageUnitLabel,
      data.component || 'WHOLE_BLOOD',
      data.temperatureC,
      data.humidity || null,
      within,
      userId,
      data.notes || null,
    ]
  );

  if (!within) {
    await query(
      `INSERT INTO stock_alerts (alert_type, message, severity, is_resolved)
       VALUES ('TEMPERATURE', $1, 'CRITICAL', FALSE)`,
      [`${data.storageUnitLabel} at ${data.temperatureC} C, outside the safe range`]
    ).catch(() => {});
  }

  return r.rows[0];
}

async function listTemperatures(bloodBankId, { limit, offset, breachesOnly }) {
  const where = `WHERE blood_bank_id = $1 ${breachesOnly ? 'AND within_range = FALSE' : ''}`;
  const total = await query(`SELECT COUNT(*)::int AS total FROM storage_temperature_logs ${where}`, [bloodBankId]);
  const rows = await query(
    `SELECT l.*, u.full_name AS recorded_by_name
     FROM storage_temperature_logs l
     LEFT JOIN users u ON u.user_id = l.recorded_by
     ${where}
     ORDER BY l.recorded_at DESC
     LIMIT $2 OFFSET $3`,
    [bloodBankId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

// ---------------------------------------------------------- reservations ---

async function createReservation(bloodBankId, userId, data) {
  return withTransaction(async (client) => {
    const available = await client.query(
      `SELECT id FROM blood_units
       WHERE blood_bank_id = $1 AND blood_group = $2 AND component = $3 AND status = 'AVAILABLE'
       ORDER BY expiry_date
       LIMIT $4
       FOR UPDATE`,
      [bloodBankId, data.bloodGroup, data.component, data.units]
    );

    if (available.rows.length < data.units) {
      throw httpError(409, `Only ${available.rows.length} unit(s) of ${data.bloodGroup} ${data.component} are available.`, {
        availableUnits: available.rows.length,
      });
    }

    const reservation = await client.query(
      `INSERT INTO blood_reservations
         (blood_bank_id, request_id, blood_group, component, units, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP + ($6 || ' hours')::interval, $7)
       RETURNING *`,
      [
        bloodBankId,
        data.requestId || null,
        data.bloodGroup,
        data.component,
        data.units,
        data.expiresInHours,
        userId,
      ]
    );

    const ids = available.rows.map((r) => r.id);
    await client.query(
      `UPDATE blood_units
       SET status = 'RESERVED', reserved_for_request_id = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($2::int[])`,
      [data.requestId || null, ids]
    );

    for (const unitId of ids) {
      await client.query(
        `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
         VALUES ($1, 'AVAILABLE', 'RESERVED', $2, $3)`,
        [unitId, `Reservation #${reservation.rows[0].id}`, userId]
      );
    }

    await syncAggregate(client, bloodBankId, data.bloodGroup, data.component);
    return reservation.rows[0];
  });
}

async function listReservations(bloodBankId, { limit, offset, status }) {
  const params = [bloodBankId];
  let where = 'WHERE r.blood_bank_id = $1';

  // Expire anything past its hold window before listing, so the client never
  // sees a stale HELD row.
  await query(
    `UPDATE blood_reservations SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP
     WHERE blood_bank_id = $1 AND status = 'HELD' AND expires_at < CURRENT_TIMESTAMP`,
    [bloodBankId]
  );

  if (status) {
    params.push(status);
    where += ` AND r.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM blood_reservations r ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `SELECT r.*, br.blood_group AS request_group, h.name AS hospital_name
     FROM blood_reservations r
     LEFT JOIN blood_requests br ON br.request_id = r.request_id
     LEFT JOIN hospitals h ON h.id = br.hospital_id
     ${where}
     ORDER BY r.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function decideReservation(bloodBankId, reservationId, userId, { action, reason }) {
  return withTransaction(async (client) => {
    const current = await client.query(
      'SELECT * FROM blood_reservations WHERE id = $1 AND blood_bank_id = $2 FOR UPDATE',
      [reservationId, bloodBankId]
    );
    if (!current.rows.length) throw httpError(404, 'Reservation not found.');

    const reservation = current.rows[0];
    if (!['HELD', 'CONFIRMED'].includes(reservation.status)) {
      throw httpError(409, `This reservation is already ${reservation.status.toLowerCase()}.`);
    }

    const nextStatus = action === 'CONFIRM' ? 'CONFIRMED' : 'RELEASED';
    await client.query(
      `UPDATE blood_reservations SET status = $1, released_reason = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [nextStatus, reason || null, reservationId]
    );

    if (action === 'RELEASE') {
      // Release only this reservation's units when it is tied to a request;
      // untied holds fall back to the group and component.
      await client.query(
        `UPDATE blood_units
         SET status = 'AVAILABLE', reserved_for_request_id = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE blood_bank_id = $1 AND blood_group = $2 AND component = $3 AND status = 'RESERVED'
           AND ($4::int IS NULL OR reserved_for_request_id = $4)`,
        [bloodBankId, reservation.blood_group, reservation.component, reservation.request_id || null]
      );
    }

    await syncAggregate(client, bloodBankId, reservation.blood_group, reservation.component);

    return { reservationId, status: nextStatus };
  });
}

// --------------------------------------------------------- supply issue ---

/**
 * Requests a blood bank can serve: approved or searching-inventory requests
 * raised by hospitals, newest first.
 */
async function listSupplyRequests(bloodBankId, { limit, offset }) {
  const total = await query(
    `SELECT COUNT(*)::int AS total FROM blood_requests
     WHERE status IN ('PENDING', 'APPROVED', 'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'UNDER_REVIEW')`
  );

  const rows = await query(
    `SELECT br.request_id, br.blood_group, br.units_requested, br.component, br.priority,
            br.status, br.created_at, br.required_date, h.name AS hospital_name,
            (SELECT COUNT(*)::int FROM blood_units u
             WHERE u.blood_bank_id = $1 AND u.blood_group = br.blood_group
               AND u.component = br.component AND u.status = 'AVAILABLE') AS matching_units
     FROM blood_requests br
     LEFT JOIN hospitals h ON h.id = br.hospital_id
     WHERE br.status IN ('PENDING', 'APPROVED', 'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'UNDER_REVIEW')
     ORDER BY CASE br.priority WHEN 'EMERGENCY' THEN 0 ELSE 1 END, br.created_at
     LIMIT $2 OFFSET $3`,
    [bloodBankId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

// ------------------------------------------------------ issue & dispatch ----

async function issueUnit(bloodBankId, userId, data) {
  return withTransaction(async (client) => {
    const cur = await client.query(
      'SELECT * FROM blood_units WHERE id = $1 AND blood_bank_id = $2 FOR UPDATE',
      [data.unitId, bloodBankId]
    );
    if (!cur.rows.length) throw httpError(404, 'Blood unit not found.');

    const unit = cur.rows[0];
    if (!['AVAILABLE', 'RESERVED', 'CROSSMATCHED'].includes(unit.status)) {
      throw httpError(409, `A ${unit.status.toLowerCase()} unit cannot be issued.`);
    }

    await client.query(
      `UPDATE blood_units SET status = 'ISSUED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [unit.id]
    );

    await client.query(
      `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
       VALUES ($1, $2, 'ISSUED', $3, $4)`,
      [unit.id, unit.status, `Issued via ${data.dispatchMethod || 'COURIER'}`, userId]
    );

    const issue = await client.query(
      `INSERT INTO blood_bank_issues
         (blood_bank_id, unit_id, request_id, hospital_id, recipient_name, blood_group, component,
          dispatch_method, driver_name, driver_phone, vehicle_number, issued_by, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        bloodBankId,
        unit.id,
        data.requestId || unit.reserved_for_request_id || null,
        data.hospitalId || null,
        data.recipientName || null,
        unit.blood_group,
        unit.component,
        data.dispatchMethod || 'COURIER',
        data.driverName || null,
        data.driverPhone || null,
        data.vehicleNumber || null,
        userId,
        data.notes || null,
      ]
    );

    await syncAggregate(client, bloodBankId, unit.blood_group, unit.component);
    return issue.rows[0];
  });
}

async function listIssues(bloodBankId, { limit, offset }) {
  const total = await query('SELECT COUNT(*)::int AS total FROM blood_bank_issues WHERE blood_bank_id = $1', [bloodBankId]);
  const rows = await query(
    `SELECT i.*, u.unit_code, u.barcode_value, h.name AS hospital_name, actor.full_name AS issued_by_name
     FROM blood_bank_issues i
     JOIN blood_units u ON u.id = i.unit_id
     LEFT JOIN hospitals h ON h.id = i.hospital_id
     LEFT JOIN users actor ON actor.user_id = i.issued_by
     WHERE i.blood_bank_id = $1
     ORDER BY i.dispatched_at DESC
     LIMIT $2 OFFSET $3`,
    [bloodBankId, limit, offset]
  );
  return { rows: rows.rows, total: total.rows[0].total };
}

async function expireOverdueUnits(bloodBankId, userId) {
  return withTransaction(async (client) => {
    const overdue = await client.query(
      `SELECT id, status, blood_group, component
       FROM blood_units
       WHERE blood_bank_id = $1 AND status IN ('AVAILABLE', 'RESERVED') AND expiry_date < CURRENT_DATE
       FOR UPDATE`,
      [bloodBankId]
    );

    const touched = new Set();
    for (const u of overdue.rows) {
      await client.query(`UPDATE blood_units SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [u.id]);
      await client.query(
        `INSERT INTO unit_status_events (unit_id, from_status, to_status, reason, actor_id)
         VALUES ($1, $2, 'EXPIRED', 'Past expiry date', $3)`,
        [u.id, u.status, userId]
      );
      touched.add(`${u.blood_group}|${u.component}`);
    }

    for (const key of touched) {
      const [bg, comp] = key.split('|');
      await syncAggregate(client, bloodBankId, bg, comp);
    }

    return { expiredCount: overdue.rows.length };
  });
}

// ------------------------------------------------------------ donor mgmt ----

async function listDonors(bloodBankId, { limit, offset, search, bloodGroup }) {
  const params = [bloodBankId];
  const conditions = [`u.role_id = 2`];
  if (bloodGroup) {
    params.push(bloodGroup);
    conditions.push(`u.blood_group = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    conditions.push(`(lower(u.full_name) LIKE $${params.length} OR u.mobile LIKE $${params.length} OR lower(u.email) LIKE $${params.length})`);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const total = await query(`SELECT COUNT(*)::int AS total FROM users u ${where}`, params.slice(1));

  params.push(limit, offset);
  const rows = await query(
    `SELECT u.user_id, u.full_name, u.email, u.mobile, u.blood_group, u.district,
            u.available_to_donate, u.last_donation_date,
            dp.total_donations, dp.next_eligible_date, dp.health_screening_status,
            dp.deferral_reason, dp.deferral_until,
            (SELECT COUNT(*)::int FROM blood_units bu WHERE bu.blood_bank_id = $1 AND bu.donor_user_id = u.user_id) AS units_at_bank
     FROM users u
     LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
     ${where}
     ORDER BY units_at_bank DESC, u.full_name ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function updateDonorScreening(userId, actorId, { healthScreeningStatus, deferralReason, deferralUntil }) {
  const user = await query('SELECT user_id FROM users WHERE user_id = $1 AND role_id = 2', [userId]);
  if (!user.rows.length) throw httpError(404, 'Donor not found.');

  await query(
    `INSERT INTO donor_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );

  const r = await query(
    `UPDATE donor_profiles
     SET health_screening_status = $1,
         last_screening_date = CURRENT_DATE,
         deferral_reason = $2,
         deferral_until = $3,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $4
     RETURNING *`,
    [healthScreeningStatus, deferralReason || null, deferralUntil || null, userId]
  );

  await query(
    `INSERT INTO audit_logs (entity_type, entity_id, action, changed_by, actor_id, change_date, new_values)
     VALUES ('DONOR_SCREENING', $1, 'SCREENING_UPDATED', $2, $2, CURRENT_TIMESTAMP, $3::jsonb)`,
    [userId, actorId, JSON.stringify({ healthScreeningStatus, deferralReason: deferralReason || null })]
  ).catch(() => {});

  return r.rows[0];
}

async function listCamps(bloodBankId, { limit, offset }) {
  const bank = await query('SELECT user_id FROM blood_banks WHERE id = $1', [bloodBankId]);
  const ownerUserId = bank.rows[0]?.user_id || -1;
  const total = await query(
    `SELECT COUNT(*)::int AS total FROM donation_camps
     WHERE participating_blood_bank_id = $1 OR (organizer_type = 'BLOOD_BANK' AND organizer_id = $2)`,
    [bloodBankId, ownerUserId]
  );
  const rows = await query(
    `SELECT dc.*,
            (SELECT COUNT(*)::int FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id) AS registrations
     FROM donation_camps dc
     WHERE dc.participating_blood_bank_id = $1 OR (dc.organizer_type = 'BLOOD_BANK' AND dc.organizer_id = $2)
     ORDER BY dc.camp_date DESC
     LIMIT $3 OFFSET $4`,
    [bloodBankId, ownerUserId, limit, offset]
  );
  return { rows: rows.rows, total: total.rows[0].total };
}

module.exports = {
  TRANSITIONS,
  COMPONENT_TO_LEGACY,
  listUnits,
  findUnitByBarcode,
  createUnit,
  updateUnitStatus,
  expiringUnits,
  componentSummary,
  auditTrail,
  createCrossmatch,
  listCrossmatches,
  logTemperature,
  listTemperatures,
  isWithinRange,
  createReservation,
  listReservations,
  decideReservation,
  listSupplyRequests,
  issueUnit,
  listIssues,
  expireOverdueUnits,
  listDonors,
  updateDonorScreening,
  listCamps,
};
