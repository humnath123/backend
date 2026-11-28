const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const email = require('../services/email');

const SIGNERS = 'Surav, Humanth, Prashant';

async function issueCertificate(donationId, donorId) {
  const d = await pool.query('SELECT donation_id, blood_group, donation_date FROM donation_records WHERE donation_id=$1', [donationId]);
  if (!d.rows.length) return null;
  const u = await pool.query('SELECT full_name, email FROM users WHERE user_id=$1', [donorId]);
  const num = 'EB-CERT-' + crypto.randomInt(100000, 1000000);
  const qr = 'QR-' + crypto.randomBytes(6).toString('hex').toUpperCase();
  const r = await pool.query(
    `INSERT INTO certificates (certificate_id, donation_id, donor_id, donor_name, blood_group, donation_date, component, units, verification_code, is_active, qr, signatures)
     VALUES ($1,$2,$3,$4,$5,$6,'Whole Blood',1,$7,1,$8,$9) RETURNING certificate_id`,
    [num, donationId, donorId, u.rows[0].full_name, d.rows[0].blood_group, d.rows[0].donation_date, qr, qr, SIGNERS]
  );
  await email.enqueue({ to: u.rows[0].email, template: 'certificate', essential: true, dedupeKey: 'cert:' + num, data: { certificateId: num, link: `${process.env.APP_BASE_URL}/certificates/${num}` } });
  await pool.query('UPDATE certificates SET emailed=1 WHERE certificate_id=$1', [num]);
  return r.rows[0].certificate_id;
}

router.get('/certificates/user/:userId', auth, async (req, res) => {
  const uid = parseInt(req.params.userId);
  if (req.user.id !== uid && req.user.roleId !== 1) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
  const r = await pool.query('SELECT certificate_id, donor_name, blood_group, donation_date, issued_date, revoked FROM certificates WHERE donor_id=$1 ORDER BY issued_date DESC', [uid]);
  res.json({ status: 'success', code: 200, data: r.rows, message: 'Certificates' });
});

router.post('/certificates/generate', auth, checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']), async (req, res) => {
  try {
    const { donationId, donorId } = req.body || {};
    const id = await issueCertificate(parseInt(donationId), parseInt(donorId));
    if (!id) return res.status(404).json({ status: 'error', code: 404, message: 'Donation not found' });
    res.status(201).json({ status: 'success', code: 201, data: { certificateId: id }, message: 'Certificate issued' });
  } catch (e) { console.error('cert gen error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/certificates/:id', auth, async (req, res) => {
  const r = await pool.query('SELECT * FROM certificates WHERE certificate_id=$1', [req.params.id]);
  if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
  const c = r.rows[0];
  if (c.revoked) return res.status(410).json({ status: 'error', code: 410, message: 'Revoked' });
  res.json({ status: 'success', code: 200, data: c, message: 'Certificate' });
});

router.post('/certificates/:id/revoke', auth, checkRole(['ADMIN']), async (req, res) => {
  const r = await pool.query('UPDATE certificates SET revoked=1 WHERE certificate_id=$1 RETURNING certificate_id', [req.params.id]);
  if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
  res.json({ status: 'success', code: 200, data: { certificateId: r.rows[0].certificate_id, revoked: true }, message: 'Revoked' });
});

router.post('/certificates/:id/reissue', auth, checkRole(['ADMIN', 'HOSPITAL', 'BLOOD_BANK']), async (req, res) => {
  const r = await pool.query('SELECT donor_id, donor_name, certificate_id FROM certificates WHERE certificate_id=$1 AND revoked=0', [req.params.id]);
  if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found or revoked' });
  const u = await pool.query('SELECT email FROM users WHERE user_id=$1', [r.rows[0].donor_id]);
  await email.enqueue({ to: u.rows[0].email, template: 'certificate', essential: true, dedupeKey: 'cert-reissue:' + r.rows[0].certificate_id + ':' + Date.now(), data: { certificateId: r.rows[0].certificate_id, link: `${process.env.APP_BASE_URL}/certificates/${r.rows[0].certificate_id}` } });
  res.json({ status: 'success', code: 200, message: 'Reissued' });
});

router._issueCertificate = issueCertificate;
module.exports = router;
module.exports.issueCertificate = issueCertificate;