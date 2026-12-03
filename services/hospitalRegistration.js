const pool = require('../Database/pg.js').getPool();
const bcrypt = require('bcryptjs');
const transporter = require('../Utils/transporter');

const MOBILE_RE = /^9\d{9}$/;
const LANDLINE_RE = /^0\d{7,9}$/;
const PAN_RE = /^\d{9}$/;
const HOSPITAL_TYPES = ['Government', 'Private', 'Public', 'Community', 'Teaching'];

function detectMime(buf) {
  if (buf.length > 4 && buf.slice(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

function parseDoc(doc) {
  // Accepts { docType, fileName, dataBase64 } (no data: prefix) or data URL
  // Returns null if doc exists but has no data (for optional docs), or error object, or parsed result
  if (!doc || !doc.dataBase64) return null;
  let b64 = doc.dataBase64;
  const comma = b64.indexOf(',');
  if (b64.startsWith('data:') && comma > -1) b64 = b64.slice(comma + 1);
  let buf;
  try { buf = Buffer.from(b64, 'base64'); } catch { return { error: 'Invalid base64' }; }
  if (buf.length === 0) return { error: 'Empty file' };
  if (buf.length > 5 * 1024 * 1024) return { error: 'File exceeds 5 MB' };
  const mime = detectMime(buf);
  if (!mime) return { error: 'Only PDF, JPG or PNG allowed' };
  return { mime, buf, fileName: doc.fileName || null, size: buf.length };
}

async function validateLocation(provinceId, districtId, municipalityId, ward) {
  const errors = {};
  if (!provinceId) errors.province = 'Province required';
  if (!districtId) errors.district = 'District required';
  if (!municipalityId) errors.municipality = 'Municipality required';
  if (errors.province || errors.district || errors.municipality) return errors;

  const d = await pool.query('SELECT province_id FROM districts WHERE id = $1', [districtId]);
  if (!d.rows.length) errors.district = 'District not found';
  else if (d.rows[0].province_id !== provinceId) errors.district = 'District does not belong to province';

  const m = await pool.query('SELECT district_id, ward_count FROM municipalities WHERE id = $1', [municipalityId]);
  if (!m.rows.length) errors.municipality = 'Municipality not found';
  else {
    if (m.rows[0].district_id !== districtId) errors.municipality = 'Municipality does not belong to district';
    if (ward !== undefined && ward !== null) {
      const w = parseInt(ward);
      if (!(w >= 1 && w <= m.rows[0].ward_count)) errors.ward = `Ward must be 1..${m.rows[0].ward_count}`;
    } else errors.ward = 'Ward required';
  }
  return errors;
}

async function register(data, docs) {
  const errors = {};
  if (!data.licence_number && data.registration_number) data.licence_number = data.registration_number;
  if (!data.official_email && data.email) data.official_email = data.email;
  if (!data.contact_person_mobile && data.phone) data.contact_person_mobile = data.phone;
  if (!data.contact_person_name && data.name) data.contact_person_name = data.name;
  const required = ['name', 'type', 'licence_number', 'official_email', 'password', 'contact_person_name', 'contact_person_mobile'];
  for (const f of required) if (!data[f]) errors[f] = `${f} required`;

  if (data.type) {
    const t = String(data.type).trim();
    data.type = HOSPITAL_TYPES.find((x) => x.toLowerCase() === t.toLowerCase()) || t;
  }
  if (data.type && !HOSPITAL_TYPES.includes(data.type)) errors.type = 'Invalid type';
  if (data.official_email && !/^\S+@\S+\.\S+$/.test(data.official_email)) errors.official_email = 'Invalid email';
  if (data.pan && !PAN_RE.test(data.pan)) errors.pan = 'PAN must be 9 digits';
  if (data.contact_person_mobile && !MOBILE_RE.test(data.contact_person_mobile)) errors.contact_person_mobile = 'Mobile must be 10 digits starting with 9';
  if (data.phone && !(MOBILE_RE.test(data.phone) || LANDLINE_RE.test(data.phone))) errors.phone = 'Invalid phone';
  if (data.emergency_phone && !(MOBILE_RE.test(data.emergency_phone) || LANDLINE_RE.test(data.emergency_phone))) errors.emergency_phone = 'Invalid emergency phone';
  if (data.password && data.password.length < 8) errors.password = 'Password must be at least 8 characters';
  if (data.licence_expiry && new Date(data.licence_expiry) < new Date()) errors.licence_expiry = 'Licence expired';

  Object.assign(errors, await validateLocation(data.province_id, data.district_id, data.municipality_id, data.ward));

  const docTypes = ['licence'];
  const parsedDocs = {};
  const docsArr = docs || [];
  const findDoc = (...types) => docsArr.find((d) => d && types.includes(d.docType));
  const licenceDoc = findDoc('licence', 'hospital', 'verification', 'hospital_verification', 'registration_certificate', 'document');
  const pLic = parseDoc(licenceDoc);
  if (!pLic) errors.doc_licence = 'licence: Document data missing';
  else if (pLic.error) errors.doc_licence = `licence: ${pLic.error}`;
  else parsedDocs.licence = pLic;

  // PAN document is optional; only validate when provided with data.
  const panDoc = findDoc('pan', 'pan_certificate');
  if (panDoc) {
    const pPan = parseDoc(panDoc);
    if (pPan && pPan.error) errors.doc_pan = `pan: ${pPan.error}`;
    else if (pPan) parsedDocs.pan = pPan;
  }

  if (Object.keys(errors).length) return { errors };

  const passwordHash = await bcrypt.hash(data.password, 12);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const email = data.official_email.trim().toLowerCase();
    const userRes = await client.query(
      `INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, is_email_verified, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,'HOSPITAL',3,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING user_id`,
      [`hospital_${Date.now()}`, data.contact_person_name, email, data.contact_person_mobile, passwordHash]
    );
    const userId = userRes.rows[0].user_id;
    const h = await client.query(
      `INSERT INTO hospitals (user_id, name, type, licence_number, issuing_authority, licence_expiry, pan,
         official_email, phone, emergency_phone, website, contact_person_name, contact_person_position, contact_person_mobile,
         province_id, district_id, municipality_id, ward, street, latitude, longitude,
         has_blood_bank, open_24_hours, ambulance_available, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,'PENDING')
       RETURNING id`,
      [userId, data.name, data.type, data.licence_number, data.issuing_authority || null, data.licence_expiry || null, data.pan || null,
       email, data.phone || null, data.emergency_phone || null, data.website || null, data.contact_person_name,
       data.contact_person_position || null, data.contact_person_mobile, data.province_id, data.district_id, data.municipality_id,
       data.ward, data.street || null, data.latitude || null, data.longitude || null,
       data.has_blood_bank ? 1 : 0, data.open_24_hours ? 1 : 0, data.ambulance_available ? 1 : 0]
    );
    const hospitalId = h.rows[0].id;
    for (const t of Object.keys(parsedDocs)) {
      const p = parsedDocs[t];
      await client.query(
        `INSERT INTO hospital_documents (hospital_id, doc_type, file_name, mime, size, content_base64)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [hospitalId, t, p.fileName, p.mime, p.size, p.buf.toString('base64')]
      );
    }
    await client.query('COMMIT');
    return { hospitalId, userId, status: 'PENDING' };
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') {
      const isEmail = /official_email/.test(e.constraint || '') || /email/.test(e.constraint || '');
      const msg = isEmail ? 'Email already registered' : `Already registered (${e.constraint || 'unique violation'})`;
      return { errors: { [isEmail ? 'official_email' : 'licence_number']: msg } };
    }
    throw e;
  } finally {
    client.release();
  }
}

async function resubmit(hospitalId, userId, data, docs) {
  const errors = {};
  if (data.contact_person_mobile && !MOBILE_RE.test(data.contact_person_mobile)) errors.contact_person_mobile = 'Mobile must be 10 digits starting with 9';
  if (data.licence_expiry && new Date(data.licence_expiry) < new Date()) errors.licence_expiry = 'Licence expired';
  Object.assign(errors, await validateLocation(data.province_id, data.district_id, data.municipality_id, data.ward));
  const parsedDocs = {};
  const docsArr = docs || [];
  const findDoc = (...types) => docsArr.find((d) => d && types.includes(d.docType));
  const pLic = parseDoc(findDoc('licence', 'hospital', 'verification', 'hospital_verification', 'registration_certificate', 'document'));
  if (!pLic) errors.doc_licence = 'licence: Document data missing';
  else if (pLic.error) errors.doc_licence = `licence: ${pLic.error}`;
  else parsedDocs.licence = pLic;
  const panDoc = findDoc('pan', 'pan_certificate');
  if (panDoc) {
    const pPan = parseDoc(panDoc);
    if (pPan && pPan.error) errors.doc_pan = `pan: ${pPan.error}`;
    else if (pPan) parsedDocs.pan = pPan;
  }
  if (Object.keys(errors).length) return { errors };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const own = await client.query('SELECT status FROM hospitals WHERE id = $1 AND user_id = $2', [hospitalId, userId]);
    if (!own.rows.length) { await client.query('ROLLBACK'); return { errors: { hospital: 'Not found' } }; }
    if (own.rows[0].status !== 'REJECTED') { await client.query('ROLLBACK'); return { errors: { status: 'Only rejected hospitals can resubmit' } }; }
    await client.query(
      `UPDATE hospitals SET name=$1, type=$2, licence_number=$3, issuing_authority=$4, licence_expiry=$5, pan=$6,
         phone=$7, emergency_phone=$8, website=$9, contact_person_name=$10, contact_person_position=$11, contact_person_mobile=$12,
         province_id=$13, district_id=$14, municipality_id=$15, ward=$16, street=$17, latitude=$18, longitude=$19,
         has_blood_bank=$20, open_24_hours=$21, ambulance_available=$22, status='PENDING', rejection_reason=NULL,
         reviewed_by=NULL, reviewed_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$23`,
      [data.name, data.type, data.licence_number, data.issuing_authority || null, data.licence_expiry || null, data.pan || null,
       data.phone || null, data.emergency_phone || null, data.website || null, data.contact_person_name,
       data.contact_person_position || null, data.contact_person_mobile, data.province_id, data.district_id, data.municipality_id,
       data.ward, data.street || null, data.latitude || null, data.longitude || null,
       data.has_blood_bank ? 1 : 0, data.open_24_hours ? 1 : 0, data.ambulance_available ? 1 : 0, hospitalId]
    );
    for (const t of Object.keys(parsedDocs)) {
      const p = parsedDocs[t];
      await client.query('UPDATE hospital_documents SET file_name=$1, mime=$2, size=$3, content_base64=$4 WHERE hospital_id=$5 AND doc_type=$6',
        [p.fileName, p.mime, p.size, p.buf.toString('base64'), hospitalId, t]);
    }
    await client.query('COMMIT');
    return { hospitalId, status: 'PENDING' };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

async function sendReviewEmail(email, subject, text) {
  try {
    const { renderEmail, FROM } = require('../Utils/emailTemplate');
    const approved = /approv/i.test(subject);
    const r = renderEmail({ label: 'ACCOUNT STATUS', heading: subject.replace(/ - eBlood/i, ''), message: text, highlight: approved ? 'Your account is now active' : 'Please review and resubmit your application', highlightKind: approved ? 'success' : 'urgent' });
    await transporter.sendMail({ from: FROM, to: email, subject, html: r.html, text: r.text, attachments: r.attachments });
  } catch (e) {
    console.error('Review email failed:', e.message);
  }
}

module.exports = { register, resubmit, sendReviewEmail, validateLocation, detectMime, parseDoc, MOBILE_RE, LANDLINE_RE, PAN_RE };