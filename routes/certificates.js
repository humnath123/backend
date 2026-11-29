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
  const esc = (s) => String(s == null ? '' : s).replace(/[^\x20-\x7E]/g, ' ').replace(/([\\()])/g, '\\$1');
  const W = 842, H = 595;
  const verifyUrl = `${process.env.BACKEND_PUBLIC_URL || 'https://backend-9x7p.onrender.com'}/api/certificates/${c.certificate_id}/download`;
  const qr = QR.create(verifyUrl || String(c.verification_code || ''), { errorCorrectionLevel: 'M' });
  const qs = qr.modules.size;
  const raw = Buffer.alloc(qs * qs * 3);
  for (let y = 0; y < qs; y++) for (let x = 0; x < qs; x++) {
    const on = qr.modules.get(y, x);
    const o = (y * qs + x) * 3;
    const v = on ? 0 : 255;
    raw[o] = v; raw[o + 1] = v; raw[o + 2] = v;
  }
  const img = zlib.deflateSync(raw);
  const name = titleCase(c.donor_name);
  const blood = c.blood_group || 'O+';
  const comp = c.component || 'Whole Blood';
  const units = c.units || 1;
  const donDate = fullDate(c.donation_date);
  const issDate = shortDate(c.issued_date);
  const vcode = c.verification_code || c.qr || '';
  const sig = (c.signatures || 'Surav, Humnath, Prashant').replace(/Humanth/g, 'Humnath');

  const rect = (x, y, w, h, lw) => `${lw} 0 0 ${lw} ${x} ${y} re S`;
  let s = '';
  // background (warm ivory)
  s += '1 0.99 0.96 rg 0 0 ' + W + ' ' + H + ' re f\n';
  // double border crimson + gold
  s += '0.78 0.16 0.16 RG ' + rect(18, 18, W - 36, H - 36, 3) + '\n';
  s += '0.79 0.64 0.15 RG ' + rect(24, 24, W - 48, H - 48, 1) + '\n';
  // corner accents
  const corner = (x, y) => `0.78 0.16 0.16 RG ${x} ${y} 24 4 re f ${x} ${y} 4 24 re f\n`;
  s += corner(18, 18) + corner(W - 42, 18) + corner(18, H - 42) + corner(W - 42, H - 42);
  // logo (droplet + wordmark)
  s += '0.78 0.16 0.16 rg\n';
  s += '0.78 0.16 0.16 RG ' + W / 2 + ' ' + (H - 70) + ' m ' + (W / 2 - 12) + ' ' + (H - 96) + ' l ' + (W / 2 + 12) + ' ' + (H - 96) + ' l f\n';
  s += 'BT /F2 20 Tf ' + (W / 2 - 60) + ' ' + (H - 92) + ' Td (eBlood) Tj ET\n';
  s += 'BT /F1 10 Tf ' + (W / 2 - 70) + ' ' + (H - 108) + ' Td (One Drop. One Hope. One Life.) Tj ET\n';
  // header
  s += 'BT /F2 26 Tf ' + (W / 2 - 190) + ' ' + (H - 150) + ' Td (CERTIFICATE OF APPRECIATION) Tj ET\n';
  s += 'BT /F1 12 Tf ' + (W / 2 - 110) + ' ' + (H - 172) + ' Td (This certificate is proudly presented to) Tj ET\n';
  // donor name
  s += 'BT /F2 34 Tf ' + (W / 2 - name.length * 9) + ' ' + (H - 215) + ' Td (' + esc(name) + ') Tj ET\n';
  s += '0.78 0.16 0.16 RG ' + (W / 2 - 140) + ' ' + (H - 225) + ' 280 2 re f\n';
  // message
  s += 'BT /F1 12 Tf ' + (W / 2 - 150) + ' ' + (H - 250) + ' Td (In heartfelt recognition of your life-saving blood donation and) Tj ET\n';
  s += 'BT /F1 12 Tf ' + (W / 2 - 150) + ' ' + (H - 266) + ' Td (generous contribution to our community. Thank you for giving hope.) Tj ET\n';
  // details grid (2 columns x 3 rows)
  const rows = [
    ['Certificate No', String(c.certificate_id)],
    ['Blood Group', blood],
    ['Component', comp],
    ['Units Donated', units + ' Unit'],
    ['Donation Date', donDate],
    ['Issued Date', issDate],
  ];
  const gx = W / 2 - 220, gy = H - 300, cw = 220, ch = 30;
  rows.forEach((r, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = gx + col * (cw + 20), y = gy - row * (ch + 8);
    s += `0.9 0.9 0.9 RG ${x} ${y} ${cw} ${ch} re S\n`;
    s += `BT /F1 10 Tf ${x + 8} ${y + 10} Td (${esc(r[0])}) Tj ET\n`;
    s += `BT /F2 11 Tf ${x + 8} ${y + 10} Td (${esc(r[1])}) Tj ET\n`;
  });
  // blood group pill (crimson) overlay note
  // QR + verification (bottom-left)
  const ix = 60, iy = 70, iw = 90;
  s += `q ${iw} 0 0 ${iw} ${ix} ${iy} cm /Im1 Do Q\n`;
  s += `BT /F1 9 Tf ${ix} ${iy - 14} Td (Scan to verify) Tj ET\n`;
  s += `BT /F2 10 Tf ${ix} ${iy - 28} Td (${esc(vcode)}) Tj ET\n`;
  s += `BT /F2 11 Tf ${ix} ${iy - 44} Td (STATUS: VALID) Tj ET\n`;
  // seal (bottom-right)
  const scx = W - 110, scy = 110;
  s += `0.78 0.16 0.16 RG ${scx} ${scy} 30 0 360 arc S\n`;
  s += `BT /F2 10 Tf ${scx - 40} ${scy - 4} Td (eBlood VERIFIED) Tj ET\n`;
  // signatures
  const names = sig.split(',').map((x) => x.trim());
  const titles = ['Founder', 'Director', 'Medical Officer'];
  const sw = 180, sy = 70;
  names.slice(0, 3).forEach((n, i) => {
    const x = 120 + i * (sw + 40);
    s += `0.2 0.2 0.2 RG ${x} ${sy + 18} ${sw} 1 re f\n`;
    s += `BT /F2 11 Tf ${x + 20} ${sy + 4} Td (${esc(titleCase(n))}) Tj ET\n`;
    s += `BT /F1 9 Tf ${x + 20} ${sy - 10} Td (${esc(titles[i] || '')}) Tj ET\n`;
  });

  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>/XObject<</Im1 7 0 R>>>>>>`,
    '<</Length ' + Buffer.byteLength(s) + '>>stream\n' + s + '\nendstream',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>',
    `<</Type/XObject/Subtype/Image/Width ${qs}/Height ${qs}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Length ${img.length}>>stream\n${img.toString('binary')}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf, 'binary')); pdf += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xref = Buffer.byteLength(pdf, 'binary');
  pdf += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
  for (let i = 1; i <= objs.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer<</Size ' + (objs.length + 1) + '/Root 1 0 R>>\nstartxref\n' + xref + '\n%%EOF';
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