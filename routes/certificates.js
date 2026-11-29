const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const email = require('../services/email');

const SIGNERS = 'Surav, Humnath, Prashant';
const BACKEND_URL = process.env.BACKEND_PUBLIC_URL || 'https://backend-9x7p.onrender.com';
const certLink = (id) => `${BACKEND_URL}/api/certificates/${id}/download`;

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
  const fmt = (x) => x ? new Date(x).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  await email.enqueue({ to: u.rows[0].email, template: 'certificate', essential: true, dedupeKey: 'cert:' + num, data: {
    certificateId: num, link: certLink(num), name: u.rows[0].full_name,
    bloodGroup: d.rows[0].blood_group, units: 1, component: 'Whole Blood',
    donationDate: fmt(d.rows[0].donation_date), verificationCode: qr,
  } });
  await pool.query('UPDATE certificates SET emailed=1 WHERE certificate_id=$1', [num]);
  return r.rows[0].certificate_id;
}

router.get('/user/:userId', auth, async (req, res) => {
  try {
    const uid = parseInt(req.params.userId);
    if (req.user.id !== uid && req.user.roleId !== 1) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    const r = await pool.query('SELECT certificate_id, donor_name, blood_group, donation_date, issued_date, revoked FROM certificates WHERE donor_id=$1 ORDER BY issued_date DESC', [uid]);
    res.json({ status: 'success', code: 200, data: r.rows, message: 'Certificates' });
  } catch (e) { console.error('cert user error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/generate', auth, checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']), async (req, res) => {
  try {
    const { donationId, donorId } = req.body || {};
    const id = await issueCertificate(parseInt(donationId), parseInt(donorId));
    if (!id) return res.status(404).json({ status: 'error', code: 404, message: 'Donation not found' });
    res.status(201).json({ status: 'success', code: 201, data: { certificateId: id }, message: 'Certificate issued' });
  } catch (e) { console.error('cert gen error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/:id', auth, async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM certificates WHERE certificate_id=$1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    const c = r.rows[0];
    if (c.revoked) return res.status(410).json({ status: 'error', code: 410, message: 'Revoked' });
    res.json({ status: 'success', code: 200, data: c, message: 'Certificate' });
  } catch (e) { console.error('cert get error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

function titleCase(s) {
  return String(s || '').replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
}
function fullDate(d) {
  const dt = d ? new Date(d) : new Date();
  return dt.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}
function shortDate(d) {
  const dt = d ? new Date(d) : new Date();
  return dt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

async function buildCertPdf(c) {
  const QR = require('qrcode');
  const zlib = require('zlib');
  const esc = (v) => String(v == null ? '' : v).replace(/[^\x20-\x7E]/g, ' ').replace(/([\\()])/g, '\\$1');
  const W = 842, H = 595;
  const CRIM = '0.545 0.082 0.145', GOLD = '0.773 0.627 0.349', DARK = '0.12 0.12 0.12', IVORY = '1 0.99 0.96';
  const qr = QR.create('Thanks for blood donation', { errorCorrectionLevel: 'M' });
  const qs = qr.modules.size;
  const raw = Buffer.alloc(qs * qs * 3);
  for (let y = 0; y < qs; y++) for (let x = 0; x < qs; x++) {
    const v = qr.modules.get(y, x) ? 0 : 255; const o = (y * qs + x) * 3; raw[o] = v; raw[o+1] = v; raw[o+2] = v;
  }
  const img = zlib.deflateSync(raw);
  const name = titleCase(c.donor_name);
  const blood = c.blood_group || 'A+';
  const donDate = fullDate(c.donation_date);
  const cid = String(c.certificate_id || '');
  const rect = (x,y,w,h,lw) => lw + ' 0 0 ' + lw + ' ' + x + ' ' + y + ' re S';
  let s = '';
  s += IVORY + ' rg 0 0 ' + W + ' ' + H + ' re f\n';
  s += CRIM + ' RG ' + rect(16,16,W-32,H-32,3) + '\n';
  s += GOLD + ' RG ' + rect(22,22,W-44,H-44,1) + '\n';
  // top-left crest shield
  const sx = 60, sy = H - 150, sw = 90, sh = 110;
  s += CRIM + ' RG ' + GOLD + ' RG ' + rect(sx, sy, sw, sh, 2) + '\n';
  s += CRIM + ' rg ' + sx+6 + ' ' + sy+6 + ' ' + (sw-12) + ' ' + (sh-12) + ' re f\n';
  // blood drop in crest
  s += '1 1 1 rg\n';
  const dcx = sx + sw/2, dcy = sy + sh/2 + 8;
  s += '1 1 1 RG ' + dcx + ' ' + (dcy+18) + ' m ' + (dcx-10) + ' ' + (dcy-4) + ' l ' + (dcx+10) + ' ' + (dcy-4) + ' l f\n';
  s += '1 1 1 RG ' + dcx + ' ' + dcy + ' 12 0 360 arc f\n';
  // medical cross
  s += CRIM + ' rg ' + (dcx-2) + ' ' + (dcy-6) + ' 4 12 re f ' + (dcx-6) + ' ' + (dcy-2) + ' 12 4 re f\n';
  // wordmark beside crest
  s += 'BT /F2 22 Tf ' + (sx + sw + 16) + ' ' + (sy + sh - 40) + ' Td (eBlood) Tj ET\n';
  s += 'BT /F1 9 Tf ' + (sx + sw + 16) + ' ' + (sy + sh - 56) + ' Td (One Drop. One Hope. One Life.) Tj ET\n';
  // title
  s += 'BT /F2 30 Tf ' + (W/2 - 200) + ' ' + (H - 90) + ' Td (CERTIFICATE OF APPRECIATION) Tj ET\n';
  s += 'BT /F1 12 Tf ' + (W/2 - 60) + ' ' + (H - 112) + ' Td (PRESENTED TO) Tj ET\n';
  s += 'BT /F2 36 Tf ' + (W/2 - name.length*10) + ' ' + (H - 155) + ' Td (' + esc(name) + ') Tj ET\n';
  s += GOLD + ' RG ' + (W/2 - 160) + ' ' + (H - 165) + ' 320 2 re f\n';
  s += 'BT /F2 12 Tf ' + (W/2 - 170) + ' ' + (H - 188) + ' Td (IN RECOGNITION OF YOUR GENEROUS BLOOD DONATION) Tj ET\n';
  // details row: 3 columns with gold dividers
  const cols = [['BLOOD GROUP', blood], ['DONATION DATE', donDate], ['CERTIFICATE ID', cid]];
  const colW = 220, gap = 20, totalW = cols.length*colW + (cols.length-1)*gap;
  let cx = (W - totalW)/2; const cy = H - 250;
  cols.forEach((col, i) => {
    s += 'BT /F1 10 Tf ' + (cx + 10) + ' ' + (cy + 24) + ' Td (' + esc(col[0]) + ') Tj ET\n';
    s += 'BT /F2 13 Tf ' + (cx + 10) + ' ' + (cy + 6) + ' Td (' + esc(col[1]) + ') Tj ET\n';
    if (i < cols.length - 1) s += GOLD + ' RG ' + (cx + colW + gap/2) + ' ' + (cy - 4) + ' 1 40 re f\n';
    cx += colW + gap;
  });
  // appreciation copy
  s += 'BT /F1 12 Tf ' + (W/2 - 190) + ' ' + (H - 300) + ' Td (Your generosity represents the true spirit of humanity. Your contribution) Tj ET\n';
  s += 'BT /F1 12 Tf ' + (W/2 - 190) + ' ' + (H - 316) + ' Td (brings hope to patients, saves lives and strengthens our community.) Tj ET\n';
  // QR bottom-left
  const iw = 96, ix = 60, iy = 60;
  s += 'q ' + iw + ' 0 0 ' + iw + ' ' + ix + ' ' + iy + ' cm /Im1 Do Q\n';
  s += 'BT /F1 9 Tf ' + ix + ' ' + (iy - 14) + ' Td (Scan: Thanks for blood donation) Tj ET\n';
  // signatories row
  const sigs = [['Humnath Pokharel','CEO, e-Blood'],['Surav Bogati','CFO, e-Blood'],['Prashant Syangtan','Managing Director']];
  const sw2 = 200, sy2 = 70;
  sigs.forEach((sg, i) => {
    const x = 250 + i * (sw2 + 20);
    s += DARK + ' RG ' + x + ' ' + (sy2 + 18) + ' ' + sw2 + ' 1 re f\n';
    s += 'BT /F2 11 Tf ' + (x + 10) + ' ' + (sy2 + 4) + ' Td (' + esc(sg[0]) + ') Tj ET\n';
    s += 'BT /F1 9 Tf ' + (x + 10) + ' ' + (sy2 - 10) + ' Td (' + esc(sg[1]) + ') Tj ET\n';
  });
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 ' + W + ' ' + H + ']/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>/XObject<</Im1 7 0 R>>>>>>',
    '<</Length ' + Buffer.byteLength(s) + '>>stream\n' + s + '\nendstream',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>',
    '<</Type/XObject/Subtype/Image/Width ' + qs + '/Height ' + qs + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Length ' + img.length + '>>stream\n' + img.toString('binary') + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf, 'binary')); pdf += (i+1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xref = Buffer.byteLength(pdf, 'binary');
  pdf += 'xref\n0 ' + (objs.length+1) + '\n0000000000 65535 f \n';
  for (let i=1;i<=objs.length;i++) pdf += String(offsets[i]).padStart(10,'0') + ' 00000 n \n';
  pdf += 'trailer<</Size ' + (objs.length+1) + '/Root 1 0 R>>\nstartxref\n' + xref + '\n%%EOF';
  return Buffer.from(pdf, 'binary');
}

router.get('/:id/download', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM certificates WHERE certificate_id=$1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    const c = r.rows[0];
    if (c.revoked) return res.status(410).json({ status: 'error', code: 410, message: 'Revoked' });
    const pdf = await buildCertPdf(c);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="' + c.certificate_id + '.pdf"');
    res.send(pdf);
  } catch (e) { console.error('cert download error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/:id/revoke', auth, checkRole(['ADMIN']), async (req, res) => {
  const r = await pool.query('UPDATE certificates SET revoked=1 WHERE certificate_id=$1 RETURNING certificate_id', [req.params.id]);
  if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
  res.json({ status: 'success', code: 200, data: { certificateId: r.rows[0].certificate_id, revoked: true }, message: 'Revoked' });
});

router.post('/:id/reissue', auth, checkRole(['ADMIN', 'HOSPITAL', 'BLOOD_BANK']), async (req, res) => {
  const r = await pool.query('SELECT donor_id, donor_name, certificate_id FROM certificates WHERE certificate_id=$1 AND revoked=0', [req.params.id]);
  if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found or revoked' });
  const u = await pool.query('SELECT email FROM users WHERE user_id=$1', [r.rows[0].donor_id]);
  await email.enqueue({ to: u.rows[0].email, template: 'certificate', essential: true, dedupeKey: 'cert-reissue:' + r.rows[0].certificate_id + ':' + Date.now(), data: { certificateId: r.rows[0].certificate_id, link: certLink(r.rows[0].certificate_id) } });
  res.json({ status: 'success', code: 200, message: 'Reissued' });
});

router._issueCertificate = issueCertificate;
module.exports = router;
module.exports.issueCertificate = issueCertificate;