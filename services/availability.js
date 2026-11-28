const pool = require('../Database/pg.js').getPool();
const email = require('./email');

function haversine(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((v) => v === null || v === undefined || isNaN(v))) return null;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

// Search approved blood banks with real unexpired available stock.
async function search({ blood_group, component, district_id, lat, lon }) {
  const params = [];
  let sql = `
    SELECT b.id AS blood_bank_id, b.name, b.district_id, b.latitude, b.longitude,
           s.blood_group, s.component, (s.units - s.reserved) AS available,
           s.collection_date, s.expiry_date, s.id AS stock_id,
           MAX(s.created_at) OVER () AS last_update
    FROM blood_banks b
    JOIN blood_bank_stock s ON s.blood_bank_id = b.id
    WHERE b.status = 'APPROVED'
      AND (s.expiry_date IS NULL OR s.expiry_date >= CURRENT_DATE)
      AND (s.units - s.reserved) > 0`;
  if (blood_group) { params.push(blood_group); sql += ` AND s.blood_group = $${params.length}`; }
  if (component) { params.push(component); sql += ` AND s.component = $${params.length}`; }
  if (district_id) { params.push(parseInt(district_id)); sql += ` AND b.district_id = $${params.length}`; }
  sql += ` ORDER BY b.district_id ASC NULLS LAST, s.expiry_date ASC NULLS LAST`;
  const r = await pool.query(sql, params);
  return r.rows.map((row) => ({
    bloodBankId: row.blood_bank_id, name: row.name, districtId: row.district_id,
    bloodGroup: row.blood_group, component: row.component, available: row.available,
    collectionDate: row.collection_date ? new Date(row.collection_date).toISOString() : null,
    expiryDate: row.expiry_date ? new Date(row.expiry_date).toISOString() : null,
    lastUpdate: row.last_update ? new Date(row.last_update).toISOString() : null,
    distanceKm: lat !== undefined && lon !== undefined ? haversine(lat, lon, row.latitude, row.longitude) : null,
  }));
}

async function addAlert({ userId, bloodGroup, component, districtId, email }) {
  const r = await pool.query(
    `INSERT INTO stock_alerts (user_id, blood_group, component, district_id) VALUES ($1,$2,$3,$4) RETURNING id`,
    [userId, bloodGroup || null, component || null, districtId ? parseInt(districtId) : null]
  );
  return r.rows[0].id;
}

// Called when new stock is added: notify matching open alerts.
async function dispatchAlerts(bloodBankId, bloodGroup, component) {
  const alerts = await pool.query(
    `SELECT a.*, u.email, u.full_name FROM stock_alerts a
     JOIN users u ON u.user_id = a.user_id
     WHERE a.notified = 0
       AND (a.blood_group IS NULL OR a.blood_group = $2)
       AND (a.component IS NULL OR a.component = $3)`,
    [bloodBankId, bloodGroup, component]
  );
  for (const a of alerts.rows) {
    await email.enqueue({
      to: a.email, template: 'event', essential: false,
      dedupeKey: `stock:${a.id}:${bloodBankId}:${bloodGroup}:${component}`,
      data: {
        type: 'SPOT_AVAILABLE', color: '#2e7d32', label: 'BLOOD AVAILABLE',
        subject: 'Blood available now', userName: a.full_name, eventName: `${bloodGroup} ${component}`,
        organizer: 'eBlood', dayDate: '', time: '', venue: 'Tap to view blood banks',
        viewLink: `${process.env.APP_BASE_URL}/availability`, mapLink: '#',
      },
    });
    await pool.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1,'STOCK','Blood available',$2)`,
      [a.user_id, `${bloodGroup} ${component} now available`]).catch(() => {});
    await pool.query(`UPDATE stock_alerts SET notified = 1 WHERE id = $1`, [a.id]);
  }
}

module.exports = { search, addAlert, dispatchAlerts, haversine };