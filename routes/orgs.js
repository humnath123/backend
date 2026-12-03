const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();
const bcrypt = require('bcryptjs');
const { auth, checkRole } = require('../Middleware/auth');
const H = require('../services/hospitalRegistration');

const { validateLocation, parseDoc, MOBILE_RE, LANDLINE_RE, PAN_RE } = H;
const iso = (d) => (d ? new Date(d).toISOString() : null);
const ORG_TYPES = ['Government', 'Hospital-based', 'Red Cross', 'Private', 'Community'];

function fieldErrors(errors) {
  return Object.keys(errors).length ? { errors } : null;
}

// ---------------- NGO ----------------
router.post('/ngos/register', async (req, res) => {
  try {
    const { documents, ...d } = req.body || {};
    const errors = {};
    for (const f of ['name', 'dao_registration_number', 'official_email', 'password', 'contact_person_name', 'contact_person_mobile']) if (!d[f]) errors[f] = `${f} required`;
    if (d.official_email && !/^\S+@\S+\.\S+$/.test(d.official_email)) errors.official_email = 'Invalid email';
    if (d.pan && !PAN_RE.test(d.pan)) errors.pan = 'PAN must be 9 digits';
    if (d.contact_person_mobile && !MOBILE_RE.test(d.contact_person_mobile)) errors.contact_person_mobile = 'Mobile must be 10 digits starting with 9';
    if (d.phone && !(MOBILE_RE.test(d.phone) || LANDLINE_RE.test(d.phone))) errors.phone = 'Invalid phone';
    if (d.password && d.password.length < 8) errors.password = 'Password must be at least 8 characters';
    if (d.registration_date && d.registration_calendar === 'AD' && new Date(d.registration_date) > new Date()) errors.registration_date = 'Registration date cannot be in the future';
    Object.assign(errors, await validateLocation(d.province_id, d.district_id, d.municipality_id, d.ward));
    if (fieldErrors(errors)) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: errors });

    const hash = await bcrypt.hash(d.password, 12);
    const email = d.official_email.trim().toLowerCase();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const u = await client.query(
        `INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, is_email_verified, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,'NGO',4,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING user_id`,
        [`ngo_${Date.now()}`, d.contact_person_name, email, d.contact_person_mobile, hash]);
      const userId = u.rows[0].user_id;
      const o = await client.query(
        `INSERT INTO ngos (user_id, name, dao_registration_number, registration_district_id, registration_date, registration_calendar,
           last_renewal_date, pan, swc_affiliation_number, official_email, phone, website, description,
           contact_person_name, contact_person_position, contact_person_mobile, province_id, district_id, municipality_id, ward, street,
           organizes_camps, provides_transport, volunteers, vehicles, working_districts, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,'UNVERIFIED') RETURNING id`,
        [userId, d.name, d.dao_registration_number, d.registration_district_id || d.district_id, d.registration_date || null, d.registration_calendar || 'AD',
         d.last_renewal_date || null, d.pan || null, d.swc_affiliation_number || null, email, d.phone || null, d.website || null, d.description || null,
         d.contact_person_name, d.contact_person_position || null, d.contact_person_mobile, d.province_id, d.district_id, d.municipality_id, d.ward, d.street || null,
         d.organizes_camps ? 1 : 0, d.provides_transport ? 1 : 0, d.volunteers || null, d.vehicles || null, d.working_districts || null]);
      const orgId = o.rows[0].id;
      for (const t of ['registration_certificate', 'pan_certificate', 'renewal_proof']) {
        const p = parseDoc((documents || []).find((x) => x.docType === t));
        if (p && !p.error) await client.query(
          `INSERT INTO org_documents (org_type, org_id, doc_type, file_name, mime, size, content_base64) VALUES ('NGO',$1,$2,$3,$4,$5,$6)`,
          [orgId, t, p.fileName, p.mime, p.size, p.buf.toString('base64')]);
      }
      await client.query('COMMIT');
      res.status(201).json({ status: 'success', code: 201, data: { orgId, status: 'UNVERIFIED' }, message: 'NGO registered. Can login now; cannot publish until verified.' });
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') return res.status(409).json({ status: 'error', code: 409, message: 'Email or DAO registration already exists in that district' });
      throw e;
    } finally { client.release(); }
  } catch (e) { console.error('ngo register error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/ngos/:id/resubmit', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { documents, ...d } = req.body || {};
    const own = await pool.query('SELECT status FROM ngos WHERE id=$1 AND user_id=$2', [id, req.user.id]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (own.rows[0].status !== 'REJECTED') return res.status(400).json({ status: 'error', code: 400, message: 'Only rejected NGOs can resubmit' });
    const errors = {};
    Object.assign(errors, await validateLocation(d.province_id, d.district_id, d.municipality_id, d.ward));
    if (d.contact_person_mobile && !MOBILE_RE.test(d.contact_person_mobile)) errors.contact_person_mobile = 'Invalid mobile';
    if (fieldErrors(errors)) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: errors });
    await pool.query(
      `UPDATE ngos SET name=$1, pan=$2, official_email=$3, phone=$4, website=$5, description=$6, contact_person_name=$7,
         contact_person_position=$8, contact_person_mobile=$9, province_id=$10, district_id=$11, municipality_id=$12, ward=$13, street=$14,
         status='UNVERIFIED', rejection_reason=NULL, reviewed_by=NULL, reviewed_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$15`,
      [d.name, d.pan || null, d.official_email, d.phone || null, d.website || null, d.description || null, d.contact_person_name,
       d.contact_person_position || null, d.contact_person_mobile, d.province_id, d.district_id, d.municipality_id, d.ward, d.street || null, id]);
    for (const t of ['registration_certificate', 'pan_certificate', 'renewal_proof']) {
      const p = parseDoc((documents || []).find((x) => x.docType === t));
      if (p && !p.error) {
        const ex = await pool.query('SELECT id FROM org_documents WHERE org_type=$1 AND org_id=$2 AND doc_type=$3', ['NGO', id, t]);
        if (ex.rows.length) await pool.query('UPDATE org_documents SET file_name=$1,mime=$2,size=$3,content_base64=$4 WHERE id=$5', [p.fileName, p.mime, p.size, p.buf.toString('base64'), ex.rows[0].id]);
        else await pool.query(`INSERT INTO org_documents (org_type,org_id,doc_type,file_name,mime,size,content_base64) VALUES ('NGO',$1,$2,$3,$4,$5,$6)`, [id, t, p.fileName, p.mime, p.size, p.buf.toString('base64')]);
      }
    }
    res.json({ status: 'success', code: 200, data: { orgId: id, status: 'UNVERIFIED' }, message: 'Resubmitted' });
  } catch (e) { console.error('ngo resubmit error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// ---------------- BLOOD BANK ----------------
router.post('/blood-banks/register', async (req, res) => {
  try {
    const { documents, ...d } = req.body || {};
    const errors = {};
    for (const f of ['name', 'operator_type', 'licence_number', 'official_email', 'password', 'incharge_name', 'incharge_mobile']) if (!d[f]) errors[f] = `${f} required`;
    if (d.operator_type && !ORG_TYPES.includes(d.operator_type)) errors.operator_type = 'Invalid operator type';
    if (d.official_email && !/^\S+@\S+\.\S+$/.test(d.official_email)) errors.official_email = 'Invalid email';
    if (d.pan && !PAN_RE.test(d.pan)) errors.pan = 'PAN must be 9 digits';
    if (d.incharge_mobile && !MOBILE_RE.test(d.incharge_mobile)) errors.incharge_mobile = 'Mobile must be 10 digits starting with 9';
    if (d.emergency_phone && !(MOBILE_RE.test(d.emergency_phone) || LANDLINE_RE.test(d.emergency_phone))) errors.emergency_phone = 'Invalid emergency phone';
    if (d.licence_expiry && new Date(d.licence_expiry) < new Date()) errors.licence_expiry = 'Licence expired';
    if (d.password && d.password.length < 8) errors.password = 'Password must be at least 8 characters';
    Object.assign(errors, await validateLocation(d.province_id, d.district_id, d.municipality_id, d.ward));
    if (fieldErrors(errors)) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: errors });

    const hash = await bcrypt.hash(d.password, 12);
    const email = d.official_email.trim().toLowerCase();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const u = await client.query(
        `INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, is_email_verified, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,'BLOOD_BANK',5,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING user_id`,
        [`bb_${Date.now()}`, d.incharge_name, email, d.incharge_mobile, hash]);
      const userId = u.rows[0].user_id;
      const b = await client.query(
        `INSERT INTO blood_banks (user_id, name, operator_type, parent_organization, licence_number, issuing_authority, licence_expiry, pan,
           official_email, phone, emergency_phone, password_hash, incharge_name, incharge_position, incharge_qualification,
           incharge_registration_number, incharge_mobile, province_id, district_id, municipality_id, ward, street, latitude, longitude,
           open_24_hours, opening_hours, components, storage_capacity, delivery_available, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,'PENDING') RETURNING id`,
        [userId, d.name, d.operator_type, d.parent_organization || null, d.licence_number, d.issuing_authority || null, d.licence_expiry || null, d.pan || null,
         email, d.phone || null, d.emergency_phone || null, hash, d.incharge_name, d.incharge_position || null, d.incharge_qualification || null,
         d.incharge_registration_number || null, d.incharge_mobile, d.province_id, d.district_id, d.municipality_id, d.ward, d.street || null,
         d.latitude || null, d.longitude || null, d.open_24_hours ? 1 : 0, d.opening_hours || null, d.components || null, d.storage_capacity || null,
         d.delivery_available ? 1 : 0]);
      const orgId = b.rows[0].id;
      for (const t of ['licence', 'pan_or_authorization']) {
        const p = parseDoc((documents || []).find((x) => x.docType === t));
        if (p && !p.error) await client.query(
          `INSERT INTO org_documents (org_type, org_id, doc_type, file_name, mime, size, content_base64) VALUES ('BLOOD_BANK',$1,$2,$3,$4,$5,$6)`,
          [orgId, t, p.fileName, p.mime, p.size, p.buf.toString('base64')]);
      }
      await client.query('COMMIT');
      res.status(201).json({ status: 'success', code: 201, data: { orgId, status: 'PENDING' }, message: 'Blood bank registered. Cannot login until approved.' });
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') return res.status(409).json({ status: 'error', code: 409, message: 'Email or licence already registered' });
      throw e;
    } finally { client.release(); }
  } catch (e) { console.error('bb register error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/blood-banks/:id/resubmit', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { documents, ...d } = req.body || {};
    const own = await pool.query('SELECT status FROM blood_banks WHERE id=$1 AND user_id=$2', [id, req.user.id]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (!['REJECTED', 'SUSPENDED'].includes(own.rows[0].status)) return res.status(400).json({ status: 'error', code: 400, message: 'Only rejected/suspended can resubmit' });
    const errors = {};
    if (d.licence_expiry && new Date(d.licence_expiry) < new Date()) errors.licence_expiry = 'Licence expired';
    Object.assign(errors, await validateLocation(d.province_id, d.district_id, d.municipality_id, d.ward));
    if (d.incharge_mobile && !MOBILE_RE.test(d.incharge_mobile)) errors.incharge_mobile = 'Invalid mobile';
    if (fieldErrors(errors)) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: errors });
    await pool.query(
      `UPDATE blood_banks SET name=$1, operator_type=$2, licence_number=$3, issuing_authority=$4, licence_expiry=$5, pan=$6, phone=$7,
         emergency_phone=$8, incharge_name=$9, incharge_mobile=$10, province_id=$11, district_id=$12, municipality_id=$13, ward=$14, street=$15,
         status='PENDING', rejection_reason=NULL, reviewed_by=NULL, reviewed_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$16`,
      [d.name, d.operator_type, d.licence_number, d.issuing_authority || null, d.licence_expiry || null, d.pan || null, d.phone || null,
       d.emergency_phone || null, d.incharge_name, d.incharge_mobile, d.province_id, d.district_id, d.municipality_id, d.ward, d.street || null, id]);
    for (const t of ['licence', 'pan_or_authorization']) {
      const p = parseDoc((documents || []).find((x) => x.docType === t));
      if (p && !p.error) {
        const ex = await pool.query('SELECT id FROM org_documents WHERE org_type=$1 AND org_id=$2 AND doc_type=$3', ['BLOOD_BANK', id, t]);
        if (ex.rows.length) await pool.query('UPDATE org_documents SET file_name=$1,mime=$2,size=$3,content_base64=$4 WHERE id=$5', [p.fileName, p.mime, p.size, p.buf.toString('base64'), ex.rows[0].id]);
        else await pool.query(`INSERT INTO org_documents (org_type,org_id,doc_type,file_name,mime,size,content_base64) VALUES ('BLOOD_BANK',$1,$2,$3,$4,$5,$6)`, [id, t, p.fileName, p.mime, p.size, p.buf.toString('base64')]);
      }
    }
    res.json({ status: 'success', code: 200, data: { orgId: id, status: 'PENDING' }, message: 'Resubmitted' });
  } catch (e) { console.error('bb resubmit error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// ---------------- ADMIN (NGO + BLOOD BANK) ----------------
async function adminList(kind, status, req, res) {
  const table = kind === 'NGO' ? 'ngos' : kind === 'ORGANIZATION' ? 'org_accounts' : 'blood_banks';
  const r = await pool.query(`SELECT id, name, official_email, status, created_at FROM ${table} WHERE status = $1 ORDER BY created_at ASC`, [status]);
  res.json({ status: 'success', code: 200, data: r.rows.map((x) => ({ ...x, created_at: iso(x.created_at) })), message: 'List' });
}
async function adminDetail(kind, id, req, res) {
  const table = kind === 'NGO' ? 'ngos' : kind === 'ORGANIZATION' ? 'org_accounts' : 'blood_banks';
  const r = await pool.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
  const docs = await pool.query('SELECT id, doc_type, file_name, mime, size FROM org_documents WHERE org_type=$1 AND org_id=$2', [kind, id]);
  res.json({ status: 'success', code: 200, data: { org: r.rows[0], documents: docs.rows }, message: 'Detail' });
}
async function adminDoc(kind, id, docId, req, res) {
  const d = await pool.query('SELECT * FROM org_documents WHERE org_type=$1 AND org_id=$2 AND id=$3', [kind, id, docId]);
  if (!d.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Document not found' });
  const doc = d.rows[0];
  res.json({ status: 'success', code: 200, data: { id: doc.id, docType: doc.doc_type, fileName: doc.file_name, mime: doc.mime, size: doc.size, contentBase64: doc.content_base64 }, message: 'Document' });
}
async function adminSet(kind, id, status, extra, req, res) {
  const table = kind === 'NGO' ? 'ngos' : kind === 'ORGANIZATION' ? 'org_accounts' : 'blood_banks';
  const set = status === 'REJECTED'
    ? `status='REJECTED', rejection_reason=$2, reviewed_by=$3, reviewed_at=CURRENT_TIMESTAMP`
    : `status=$2, rejection_reason=NULL, reviewed_by=$3, reviewed_at=CURRENT_TIMESTAMP`;
  const r = await pool.query(`UPDATE ${table} SET ${set} WHERE id=$1 AND status IN ('PENDING','UNVERIFIED','SUSPENDED') RETURNING id, official_email, name`,
    [id, status, req.user.id]);
  if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Invalid state transition' });
  await H.sendReviewEmail(r.rows[0].official_email, `${kind} ${status} - eBlood`, `Your ${kind} ${r.rows[0].name} is now ${status}.`);
  res.json({ status: 'success', code: 200, data: { id, status }, message: `${kind} ${status}` });
}

router.get('/ngos/admin/pending', auth, checkRole(['ADMIN']), (req, res) => adminList('NGO', 'UNVERIFIED', req, res).catch(handle500(res)));
router.get('/ngos/admin/:id', auth, checkRole(['ADMIN']), (req, res) => adminDetail('NGO', parseInt(req.params.id), req, res).catch(handle500(res)));
router.get('/ngos/admin/:id/documents/:docId', auth, checkRole(['ADMIN']), (req, res) => adminDoc('NGO', parseInt(req.params.id), parseInt(req.params.docId), req, res).catch(handle500(res)));
router.put('/ngos/admin/:id/verify', auth, checkRole(['ADMIN']), (req, res) => adminSet('NGO', parseInt(req.params.id), 'VERIFIED', null, req, res).catch(handle500(res)));
router.put('/ngos/admin/:id/reject', auth, checkRole(['ADMIN']), (req, res) => {
  if (!(req.body || {}).reason) return res.status(400).json({ status: 'error', code: 400, message: 'reason required' });
  return adminSet('NGO', parseInt(req.params.id), 'REJECTED', req.body.reason, req, res).catch(handle500(res));
});

router.get('/blood-banks/admin/pending', auth, checkRole(['ADMIN']), (req, res) => adminList('BLOOD_BANK', 'PENDING', req, res).catch(handle500(res)));
router.get('/blood-banks/admin/:id', auth, checkRole(['ADMIN']), (req, res) => adminDetail('BLOOD_BANK', parseInt(req.params.id), req, res).catch(handle500(res)));
router.get('/blood-banks/admin/:id/documents/:docId', auth, checkRole(['ADMIN']), (req, res) => adminDoc('BLOOD_BANK', parseInt(req.params.id), parseInt(req.params.docId), req, res).catch(handle500(res)));
router.put('/blood-banks/admin/:id/approve', auth, checkRole(['ADMIN']), (req, res) => adminSet('BLOOD_BANK', parseInt(req.params.id), 'APPROVED', null, req, res).catch(handle500(res)));
router.put('/blood-banks/admin/:id/reject', auth, checkRole(['ADMIN']), (req, res) => {
  if (!(req.body || {}).reason) return res.status(400).json({ status: 'error', code: 400, message: 'reason required' });
  return adminSet('BLOOD_BANK', parseInt(req.params.id), 'REJECTED', req.body.reason, req, res).catch(handle500(res));
});
router.put('/blood-banks/admin/:id/suspend', auth, checkRole(['ADMIN']), (req, res) => adminSet('BLOOD_BANK', parseInt(req.params.id), 'SUSPENDED', null, req, res).catch(handle500(res)));

// @route   GET /api/blood-banks
// @desc    List approved blood banks for dropdown pickers
// @access  Public
router.get('/blood-banks', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, name, official_email AS email, status
       FROM blood_banks
       WHERE status = 'APPROVED'
       ORDER BY name ASC`
    );
    res.json({
      status: 'success',
      code: 200,
      data: r.rows,
      message: 'Approved blood banks retrieved successfully'
    });
  } catch (err) {
    console.error('Get blood banks error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Server error retrieving blood banks'
    });
  }
});

function handle500(res) {
  return (e) => { console.error('admin error:', e.message); if (!res.headersSent) res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); };
}

// ---------------- STOCK (owner/admin) ----------------
async function requireApprovedBank(id, userId, isAdmin) {
  const b = await pool.query('SELECT status, user_id FROM blood_banks WHERE id = $1', [id]);
  if (!b.rows.length) return { error: 'Blood bank not found', code: 404 };
  if (!isAdmin && b.rows[0].user_id !== userId) return { error: 'Not your blood bank', code: 403 };
  if (b.rows[0].status !== 'APPROVED') return { error: 'Blood bank not approved', code: 403 };
  return { ok: true };
}

router.get('/blood-banks/:id/stock', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const gate = await requireApprovedBank(id, req.user.id, req.user.roleId === 1);
    if (gate.error) return res.status(gate.code).json({ status: 'error', code: gate.code, message: gate.error });
    const r = await pool.query(
      `SELECT id, blood_group, component, units, reserved, (units - reserved) AS available, collection_date, expiry_date
       FROM blood_bank_stock WHERE blood_bank_id = $1 AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE)
       ORDER BY expiry_date ASC NULLS LAST`, [id]);
    res.json({ status: 'success', code: 200, data: r.rows.map((x) => ({ ...x, collection_date: iso(x.collection_date), expiry_date: iso(x.expiry_date) })), message: 'Stock' });
  } catch (e) { console.error('stock list error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/blood-banks/:id/stock', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const gate = await requireApprovedBank(id, req.user.id, req.user.roleId === 1);
    if (gate.error) return res.status(gate.code).json({ status: 'error', code: gate.code, message: gate.error });
    const b = req.body || {};
    if (!b.blood_group || !b.component || !(b.units > 0)) return res.status(400).json({ status: 'error', code: 400, message: 'blood_group, component, units required' });
    if (b.expiry_date && b.collection_date && new Date(b.expiry_date) < new Date(b.collection_date)) return res.status(400).json({ status: 'error', code: 400, message: 'Expiry before collection' });
    const r = await pool.query(
      `INSERT INTO blood_bank_stock (blood_bank_id, blood_group, component, units, collection_date, expiry_date)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, units`,
      [id, b.blood_group, b.component, b.units, b.collection_date || new Date().toISOString().slice(0, 10), b.expiry_date || null]);
    require('../services/availability').dispatchAlerts(id, b.blood_group, b.component).catch((e) => console.error('alerts error:', e.message));
    res.status(201).json({ status: 'success', code: 201, data: r.rows[0], message: 'Stock added' });
  } catch (e) { console.error('stock add error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// Reserve units atomically (no double booking, no negative, excludes expired)
router.post('/blood-banks/:id/reserve', auth, async (req, res) => {
  const client = await pool.connect();
  try {
    const id = parseInt(req.params.id);
    const { blood_group, component, units } = req.body || {};
    const n = parseInt(units);
    if (!blood_group || !component || !(n > 0)) { client.release(); return res.status(400).json({ status: 'error', code: 400, message: 'blood_group, component, units required' }); }
    await client.query('BEGIN');
    // Lock matching non-expired rows
    const rows = await client.query(
      `SELECT id, units, reserved FROM blood_bank_stock
       WHERE blood_bank_id=$1 AND blood_group=$2 AND component=$3 AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE)
       FOR UPDATE`, [id, blood_group, component]);
    let available = rows.rows.reduce((s, r) => s + (r.units - r.reserved), 0);
    if (available < n) { await client.query('ROLLBACK'); return res.status(409).json({ status: 'error', code: 409, message: 'Insufficient available units' }); }
    let remaining = n;
    for (const r of rows.rows) {
      if (remaining <= 0) break;
      const free = r.units - r.reserved;
      const take = Math.min(free, remaining);
      await client.query('UPDATE blood_bank_stock SET reserved = reserved + $1 WHERE id = $2', [take, r.id]);
      remaining -= take;
    }
    await client.query('COMMIT');
    res.json({ status: 'success', code: 200, data: { reserved: n, blood_group, component }, message: 'Reserved' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('reserve error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  } finally { client.release(); }
});

// ---------------- ORGANIZATION ----------------
const ORG_TYPES_ORG = ['College', 'School', 'Company', 'Youth Club', 'Community Group', 'Other'];
router.post('/organizations/register', async (req, res) => {
  try {
    const { documents, ...d } = req.body || {};
    const errors = {};
    for (const f of ['name', 'type', 'official_email', 'password', 'contact_person_name', 'contact_person_mobile']) if (!d[f]) errors[f] = `${f} required`;
    if (d.type && !ORG_TYPES_ORG.includes(d.type)) errors.type = 'Invalid type';
    if (d.pan && !PAN_RE.test(d.pan)) errors.pan = 'PAN must be 9 digits';
    if (d.contact_person_mobile && !MOBILE_RE.test(d.contact_person_mobile)) errors.contact_person_mobile = 'Mobile must be 10 digits starting with 9';
    if (d.phone && !(MOBILE_RE.test(d.phone) || LANDLINE_RE.test(d.phone))) errors.phone = 'Invalid phone';
    if (d.password && d.password.length < 8) errors.password = 'Password must be at least 8 characters';
    Object.assign(errors, await validateLocation(d.province_id, d.district_id, d.municipality_id, d.ward));
    if (fieldErrors(errors)) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: errors });
    const hash = await bcrypt.hash(d.password, 12);
    const email = d.official_email.trim().toLowerCase();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const u = await client.query(
        `INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, is_email_verified, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,'ORGANIZATION',6,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING user_id`,
        [`org_${Date.now()}`, d.contact_person_name, email, d.contact_person_mobile, hash]);
      const userId = u.rows[0].user_id;
      const o = await client.query(
        `INSERT INTO org_accounts (user_id, name, type, registration_number, issuing_office, pan, description, official_email, phone, website,
           contact_person_name, contact_person_position, contact_person_mobile, province_id, district_id, municipality_id, ward, street, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'UNVERIFIED') RETURNING id`,
        [userId, d.name, d.type, d.registration_number || null, d.issuing_office || null, d.pan || null, d.description || null, email,
         d.phone || null, d.website || null, d.contact_person_name, d.contact_person_position || null, d.contact_person_mobile,
         d.province_id, d.district_id, d.municipality_id, d.ward, d.street || null]);
      const orgId = o.rows[0].id;
      const p = parseDoc((documents || []).find((x) => x.docType === 'registration_certificate'));
      if (p && !p.error) await client.query(
        `INSERT INTO org_documents (org_type, org_id, doc_type, file_name, mime, size, content_base64) VALUES ('ORGANIZATION',$1,'registration_certificate',$2,$3,$4,$5)`,
        [orgId, p.fileName, p.mime, p.size, p.buf.toString('base64')]);
      await client.query('COMMIT');
      res.status(201).json({ status: 'success', code: 201, data: { orgId, status: 'UNVERIFIED' }, message: 'Organization registered. Can login; cannot publish until verified.' });
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') return res.status(409).json({ status: 'error', code: 409, message: 'Email already registered' });
      throw e;
    } finally { client.release(); }
  } catch (e) { console.error('org register error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/organizations/:id/resubmit', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const own = await pool.query('SELECT status FROM org_accounts WHERE id=$1 AND user_id=$2', [id, req.user.id]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (own.rows[0].status !== 'REJECTED') return res.status(400).json({ status: 'error', code: 400, message: 'Only rejected can resubmit' });
    const { documents, ...d } = req.body || {};
    const errors = {};
    Object.assign(errors, await validateLocation(d.province_id, d.district_id, d.municipality_id, d.ward));
    if (fieldErrors(errors)) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: errors });
    await pool.query(
      `UPDATE org_accounts SET name=$1, type=$2, registration_number=$3, issuing_office=$4, pan=$5, description=$6, phone=$7, website=$8,
         contact_person_name=$9, contact_person_position=$10, contact_person_mobile=$11, province_id=$12, district_id=$13, municipality_id=$14, ward=$15, street=$16,
         status='UNVERIFIED', rejection_reason=NULL, reviewed_by=NULL, reviewed_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$17`,
      [d.name, d.type, d.registration_number || null, d.issuing_office || null, d.pan || null, d.description || null, d.phone || null, d.website || null,
       d.contact_person_name, d.contact_person_position || null, d.contact_person_mobile, d.province_id, d.district_id, d.municipality_id, d.ward, d.street || null, id]);
    res.json({ status: 'success', code: 200, data: { orgId: id, status: 'UNVERIFIED' }, message: 'Resubmitted' });
  } catch (e) { console.error('org resubmit error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/organizations/admin/pending', auth, checkRole(['ADMIN']), (req, res) => adminList('ORGANIZATION', 'UNVERIFIED', req, res).catch(handle500(res)));
router.get('/organizations/admin/:id', auth, checkRole(['ADMIN']), (req, res) => adminDetail('ORGANIZATION', parseInt(req.params.id), req, res).catch(handle500(res)));
router.get('/organizations/admin/:id/documents/:docId', auth, checkRole(['ADMIN']), (req, res) => adminDoc('ORGANIZATION', parseInt(req.params.id), parseInt(req.params.docId), req, res).catch(handle500(res)));
router.put('/organizations/admin/:id/verify', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const docs = await pool.query("SELECT id FROM org_documents WHERE org_type='ORGANIZATION' AND org_id=$1 AND doc_type='registration_certificate'", [id]);
    if (!docs.rows.length) return res.status(400).json({ status: 'error', code: 400, message: 'Verification requires a document' });
    return adminSet('ORGANIZATION', id, 'VERIFIED', null, req, res);
  } catch (e) { handle500(res)(e); }
});
router.put('/organizations/admin/:id/reject', auth, checkRole(['ADMIN']), (req, res) => {
  if (!(req.body || {}).reason) return res.status(400).json({ status: 'error', code: 400, message: 'reason required' });
  return adminSet('ORGANIZATION', parseInt(req.params.id), 'REJECTED', req.body.reason, req, res).catch(handle500(res));
});

module.exports = router;