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
  const { PNG } = require('pngjs');
  const fs = require('fs');
  const path = require('path');
  const esc = (v) => String(v == null ? '' : v).replace(/[^\x20-\x7E]/g, ' ').replace(/([\\()])/g, '\\$1');
  const W = 842, H = 595;
  // Premium dark colors - no light/grey transparencies that wash out text
  const CRIM = '0.33 0.0 0.082',    // #A50021 dark crimson
      CHARCOAL = '0.1 0.1 0.1',     // #191919 dark charcoal
      GOLD = '0.773 0.627 0.349',   IVORY = '1 0.99 0.96';
  // QR code
  const qr = QR.create('Thanks for blood donation', { errorCorrectionLevel: 'M' });
  const qs = qr.modules.size;
  const qraw = Buffer.alloc(qs * qs * 3);
  for (let y = 0; y < qs; y++) for (let x = 0; x < qs; x++) {
    const v = qr.modules.get(y, x) ? 0 : 255;
    const o = (y*qs+x)*3; qraw[o]=v; qraw[o+1]=v; qraw[o+2]=v;
  }
  const qimg = zlib.deflateSync(qraw);
  // Logo PNG -> RGB
  let logoW = 0, logoH = 0, logoImg = Buffer.alloc(0);
  try {
    const png = PNG.sync.read(fs.readFileSync(path.join(__dirname, '..', 'assets', 'eblood-logo.png')));
    logoW = png.width; logoH = png.height;
    const lraw = Buffer.alloc(logoW * logoH * 3);
    for (let i = 0; i < logoW * logoH; i++) { lraw[i*3] = png.data[i*4]; lraw[i*3+1] = png.data[i*4+1]; lraw[i*3+2] = png.data[i*4+2]; }
    logoImg = zlib.deflateSync(lraw);
  } catch (e) {}
  const name = esc(titleCase(c.donor_name));
  const blood = c.blood_group || 'A+';
  const donDate = fullDate(c.donation_date);
  const cid = String(c.certificate_id || '');
  const rect = (x,y,w,h,lw) => lw + ' 0 0 ' + lw + ' ' + x + ' ' + y + ' re S';
  let s = '';
  // Background - ivory base, no washout
  s += IVORY + ' rg 0 0 ' + W + ' ' + H + ' re f\n';
  // Subtle watermark - very faint, behind all content
  s += '0.9 0.9 0.9 rg BT /F2 60 Tf ' + (W/2 - 100) + ' ' + (H/2 + 20) + ' Td (eBlood) Tj ET\n';
  // Inner border - dark crimson solid
  s += CRIM + ' RG ' + '16 16 ' + (W-32) + ' ' + (H-32) + ' re f\n';
  // Top logo - small professional size at the very top inside the border
  if (logoW) {
    const lw = 80, lh = lw * (logoH / logoW), lx = W/2 - lw/2, ly = H - 55 - lh;
    // Keep logo within top margin (16px from border)
    if (ly < 16) { ly = 16; lh = lw * (logoH / logoW) * (16 / Math.max(1, H - 55 - 16)); }
    s += 'q ' + lw + ' 0 0 ' + lh + ' ' + lx + ' ' + ly + ' cm /Im2 Do Q\n';
  }
  // Certificate title - centered, large, dark crimson
  s += 'BT /F2 32 Tf ' + (W/2 - 140) + ' ' + (H - 180) + ' Td (CERTIFICATE OF APPRECIATION) Tj ET\n';
  // Subtitle - presented with gratitude
  s += 'BT /F1 13 Tf ' + (W/2 - 210) + ' ' + (H - 200) + ' Td (Presented with gratitude for your life-saving contribution) Tj ET\n';
  // Donor name - extra large, bold, dark crimson, centered
  s += 'BT /F2 42 Tf ' + (W/2 - (name.length * 10.5)) + ' ' + (H - 270) + ' Td (' + name + ') Tj ET\n';
  // Divider line under donor name
  s += CRIM + ' RG ' + '260 ' + (H - 285) + ' 80 2 re f\n';
  // Details section - three aligned columns below donor name area
  const cols = [['BLOOD GROUP', blood], ['DONATION DATE', donDate], ['CERTIFICATE ID', cid]];
  const colW = 200, gap = 24, totalW = cols.length*colW + (cols.length-1)*gap;
  let cx = (W - totalW)/2; const cy = H - 330;
  cols.forEach((col, i) => {
    // Label - small, uppercase, dark charcoal
    s += 'BT /F1 9 Tf ' + (cx + 10) + ' ' + (cy + 20) + ' Td (' + esc(col[0]) + ') Tj ET\n';
    // Value - medium, bold, dark charcoal
    s += 'BT /F2 14 Tf ' + (cx + 10) + ' ' + (cy + 4) + ' Td (' + esc(col[1]) + ') Tj ET\n';
    if (i < cols.length - 1) s += CRIM + ' RG ' + (cx + colW + gap/2) + ' ' + (cy - 2) + ' 1 30 re f\n';
    cx += colW + gap;
  });
  // Appreciation message - centered, elegant, readable, split across lines
  const apprec = 'Your generosity represents the true spirit of humanity. Your contribution brings hope to patients, saves lives, and strengthens our community.';
  const appLines = apprec.split('. ').filter(l => l.length > 0);
  appLines.forEach((line, idx) => {
    s += 'BT /F1 12 Tf ' + (W/2 - 200) + ' ' + (H - 380 - idx * 20) + ' Td (' + line + '. ) Tj ET\n';
  });
  // QR code - right side, small
  const iw = 80, ix = W - 130, iy = 60;
  s += 'q ' + iw + ' 0 0 ' + iw + ' ' + ix + ' ' + iy + ' cm /Im1 Do Q\n';
  s += 'BT /F1 8 Tf ' + (ix + 10) + ' ' + (iy - 10) + ' Td (Scan: Thanks for blood donation) Tj ET\n';
  s += 'BT /F2 9 Tf ' + (ix + 10) + ' ' + (iy - 24) + ' Td (' + esc(cid) + ') Tj ET\n';
  // Signatures - three sections evenly at the bottom, inside the border
  const sigs = [['Humnath Pokharel','CEO, eBlood'],['Surav Bogati','CFO, eBlood'],['Prashant Syangtan','Managing Director']];
  const sw = 180, sh = 50, sigY = 80, gapX = 20;
  sigs.forEach((sg, i) => {
    const x = 25 + i * (sw + gapX);
    // Signature line - dark charcoal
    s += DARK + ' RG ' + x + ' ' + (sigY + 30) + ' ' + sw + ' 1 re f\n';
    s += 'BT /F2 12 Tf ' + (x + 8) + ' ' + (sigY + 26) + ' Td (' + esc(sg[0]) + ') Tj ET\n';
    // Designation - smaller, readable, dark charcoal
    s += 'BT /F1 9 Tf ' + (x + 8) + ' ' + (sigY + 8) + ' Td (' + esc(sg[1]) + ') Tj ET\n';
  });
  // Footer line - subtle, dark charcoal
  s += 'BT /F1 8 Tf ' + (W/2 - 100) + ' 24 Td (eBlood • Connecting Donors. Saving Lives) Tj ET\n';
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 ' + W + ' ' + H + ']/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>/XObject<</Im1 7 0 R/Im2 8 0 R>>>>>>',
    '<</Length ' + Buffer.byteLength(s) + '>>stream\n' + s + '\nendstream',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>',
    '<</Type/XObject/Subtype/Image/Width ' + qs + '/Height ' + qs + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Length ' + qimg.length + '>>stream\n' + qimg.toString('binary') + '\nendstream',
    '<</Type/XObject/Subtype/Image/Width ' + logoW + '/Height ' + logoH + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Length ' + logoImg.length + '>>stream\n' + logoImg.toString('binary') + '\nendstream',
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