const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const email = require('../services/email');

const SIGNERS = 'Humnath, Saurav, Prashant';
const BACKEND_URL = process.env.BACKEND_PUBLIC_URL || process.env.APP_BASE_URL || 'https://backend-9x7p.onrender.com';
const certLink = (id) => `${BACKEND_URL}/api/certificates/${id}/download`;
const verifyLink = (code) => `${BACKEND_URL}/api/certificates/verify/${code}`;

async function getTotalVerifiedDonations(donorId) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS total
     FROM donation_records
     WHERE donor_user_id = $1 AND status = 'COMPLETED' AND verified_at IS NOT NULL`,
    [donorId]
  );
  return r.rows[0].total || 0;
}

async function getHospitalName(hospitalOrgId) {
  if (!hospitalOrgId) return null;
  const r = await pool.query('SELECT name FROM hospitals WHERE id = $1', [hospitalOrgId]);
  return r.rows[0]?.name || null;
}

async function getBloodBankName(bloodBankOrgId) {
  if (!bloodBankOrgId) return null;
  const r = await pool.query('SELECT name FROM blood_banks WHERE id = $1', [bloodBankOrgId]);
  return r.rows[0]?.name || null;
}

async function issueCertificate(donationId, donorId) {
  const d = await pool.query(
    `SELECT dr.*, h.name AS hospital_name, bb.name AS blood_bank_name
     FROM donation_records dr
     LEFT JOIN hospitals h ON h.id = dr.hospital_org_id
     LEFT JOIN blood_banks bb ON bb.id = dr.hospital_org_id
     WHERE dr.donation_id = $1`,
    [donationId]
  );
  if (!d.rows.length) return null;
  
  const donation = d.rows[0];
  const u = await pool.query('SELECT full_name, email FROM users WHERE user_id = $1', [donorId]);
  if (!u.rows.length) return null;
  
  const totalDonations = await getTotalVerifiedDonations(donorId);
  
  const num = 'EB-CERT-' + crypto.randomInt(100000, 1000000);
  const verificationCode = 'QR-' + crypto.randomBytes(6).toString('hex').toUpperCase();
  
  const r = await pool.query(
    `INSERT INTO certificates (
      certificate_id, donation_id, donor_id, donor_name, blood_group, donation_date,
      component, units, verification_code, is_active, qr_code_data, signatures,
      total_donations_at_issue, hospital_name, blood_bank_name
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11,$12,$13,$14)
    RETURNING certificate_id`,
    [
      num, donationId, donorId, u.rows[0].full_name, donation.blood_group, donation.donation_date,
      donation.component, donation.units,
      verificationCode, verificationCode, SIGNERS,
      totalDonations, donation.hospital_name, donation.blood_bank_name
    ]
  );
  
  const fmt = (x) => x ? new Date(x).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  const orgName = donation.hospital_name || donation.blood_bank_name || 'eBlood Partner Hospital';
  
  await email.enqueue({
    to: u.rows[0].email,
    template: 'certificate',
    essential: true,
    dedupeKey: 'cert:' + num,
    data: {
      certificateId: num,
      link: certLink(num),
      verifyLink: verifyLink(verificationCode),
      name: u.rows[0].full_name,
      bloodGroup: donation.blood_group,
      units: donation.units,
      component: donation.component,
      donationDate: fmt(donation.donation_date),
      verificationCode: verificationCode,
      hospitalName: orgName,
      totalDonations: totalDonations
    }
  });
  
  await pool.query('UPDATE certificates SET emailed=1 WHERE certificate_id=$1', [num]);
  return r.rows[0].certificate_id;
}

async function issueDonationRecordCertificate(donationId, donorId) {
  const existing = await pool.query(
    `SELECT certificate_id
     FROM certificates
     WHERE donation_record_id = $1 AND donor_id = $2 AND revoked = 0`,
    [donationId, donorId]
  );
  if (existing.rows.length) return existing.rows[0].certificate_id;

  const columnRows = await pool.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'donation_records'`
  );
  const columns = new Set(columnRows.rows.map((row) => row.column_name));
  const unitsColumn = columns.has('units') ? 'units' : 'units_donated';
  const dateColumn = columns.has('donation_date') ? 'donation_date' : 'collection_date';
  const hospitalJoin = columns.has('hospital_org_id')
    ? 'LEFT JOIN hospitals h ON h.id = dr.hospital_org_id'
    : '';
  const bankJoin = columns.has('blood_bank_org_id')
    ? 'LEFT JOIN blood_banks bb ON bb.org_id = dr.blood_bank_org_id'
    : '';
  const d = await pool.query(
    `SELECT dr.donation_id, dr.donor_user_id, dr.blood_group, dr.component,
            COALESCE(dr.${unitsColumn}, 1) AS units,
            COALESCE(dr.${dateColumn}, CURRENT_DATE) AS donation_date,
            ${columns.has('hospital_org_id') ? 'h.name' : 'NULL'} AS hospital_name,
            ${columns.has('blood_bank_org_id') ? 'bb.name' : 'NULL'} AS blood_bank_name
     FROM donation_records dr
     ${hospitalJoin}
     ${bankJoin}
     WHERE dr.donation_id = $1 AND dr.donor_user_id = $2
       AND dr.status = 'COMPLETED' AND dr.verified_at IS NOT NULL
     LIMIT 1`,
    [donationId, donorId]
  );
  if (!d.rows.length) return null;

  const donation = d.rows[0];
  const u = await pool.query(
    'SELECT full_name, email FROM users WHERE user_id = $1',
    [donorId]
  );
  if (!u.rows.length) return null;

  const totalDonations = await getTotalVerifiedDonations(donorId);
  const certificateId = `EB-CERT-${crypto.randomInt(100000, 1000000)}`;
  const verificationCode = `QR-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const inserted = await pool.query(
    `INSERT INTO certificates (
      certificate_id, donation_id, donation_record_id, donor_id, donor_name,
      blood_group, donation_date, component, units, verification_code, qr_code_data,
      signatures, total_donations_at_issue, hospital_name, blood_bank_name
    ) VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12, $13)
    ON CONFLICT DO NOTHING
    RETURNING certificate_id`,
    [
      certificateId, donationId, donorId, u.rows[0].full_name,
      donation.blood_group, donation.donation_date, donation.component,
      donation.units, verificationCode, SIGNERS, totalDonations,
      donation.hospital_name, donation.blood_bank_name,
    ]
  );
  const issuedId = inserted.rows[0]?.certificate_id ??
    (await pool.query(
      'SELECT certificate_id FROM certificates WHERE donation_record_id = $1 AND donor_id = $2 AND revoked = 0',
      [donationId, donorId]
    )).rows[0]?.certificate_id;
  if (!issuedId) throw new Error('Could not issue donation certificate.');

  if (inserted.rows.length) {
    const formatDate = (value) => value
      ? new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
      : '';
    const verifyUrl = verifyLink(verificationCode);
    await email.enqueue({
      to: u.rows[0].email,
      template: 'certificate',
      essential: true,
      dedupeKey: `cert:${issuedId}`,
      data: {
        certificateId: issuedId,
        link: certLink(issuedId),
        verifyLink: verifyUrl,
        name: u.rows[0].full_name,
        bloodGroup: donation.blood_group,
        units: donation.units,
        component: donation.component,
        donationDate: formatDate(donation.donation_date),
        verificationCode,
        hospitalName: donation.hospital_name || donation.blood_bank_name || 'eBlood Partner Hospital',
        totalDonations,
      },
    });
    await pool.query(
      'UPDATE certificates SET emailed = 1 WHERE certificate_id = $1',
      [issuedId]
    );
  }
  return issuedId;
}

router.get('/user/:userId', auth, async (req, res) => {
  try {
    const uid = parseInt(req.params.userId);
    if (req.user.id !== uid && req.user.roleId !== 1) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    const r = await pool.query(
`SELECT certificate_id, donor_name, blood_group, donation_date, issued_date AS issued_date, revoked,
              hospital_name, blood_bank_name, total_donations_at_issue
           FROM certificates WHERE donor_id=$1 ORDER BY issued_date DESC`,
      [uid]
    );
    res.json({ status: 'success', code: 200, data: r.rows, message: 'Certificates' });
  } catch (e) { console.error('cert user error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.post('/generate', auth, checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']), async (req, res) => {
  try {
    const { donationId, donorId } = req.body || {};
    if (!donationId || !donorId) return res.status(400).json({ status: 'error', code: 400, message: 'donationId and donorId required' });
    
    const donation = await pool.query('SELECT status, verified_at FROM donation_records WHERE donation_id = $1', [donationId]);
    if (!donation.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Donation not found' });
    if (donation.rows[0].status !== 'COMPLETED' || !donation.rows[0].verified_at) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Certificate can only be issued for verified completed donations' });
    }
    
    const id = await issueCertificate(parseInt(donationId), parseInt(donorId));
    if (!id) return res.status(404).json({ status: 'error', code: 404, message: 'Donation not found' });
    res.status(201).json({ status: 'success', code: 201, data: { certificateId: id }, message: 'Certificate issued' });
  } catch (e) { console.error('cert gen error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

async function buildParticipationCertPdf({ title, subtitle, recipientName, metaLines, certificateId, verifyUrl }) {
  const QRCode = require('qrcode');
  const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([792, 540]);
  const { width, height } = page.getSize();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(0.99, 0.98, 0.96) });
  page.drawRectangle({ x: 16, y: 16, width: width - 32, height: height - 32, borderColor: rgb(0.65, 0.05, 0.1), borderWidth: 3 });
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: rgb(0.85, 0.65, 0.13), borderWidth: 1.5 });

  page.drawText(title, { x: 54, y: height - 90, size: 26, font: fontBold, color: rgb(0.65, 0.05, 0.1) });
  page.drawText(subtitle, { x: 54, y: height - 118, size: 12, font, color: rgb(0.35, 0.35, 0.35) });
  page.drawText(recipientName, { x: 54, y: height - 180, size: 28, font: fontBold, color: rgb(0.12, 0.12, 0.12) });

  let y = height - 225;
  for (const line of metaLines) {
    page.drawText(String(line), { x: 54, y, size: 13, font, color: rgb(0.2, 0.2, 0.2) });
    y -= 24;
  }

  const qrBuf = await QRCode.toBuffer(verifyUrl, { width: 180, margin: 1 });
  const qrImg = await pdfDoc.embedPng(qrBuf);
  page.drawImage(qrImg, { x: width - 140, y: 50, width: 90, height: 90 });
  page.drawText(certificateId, { x: width - 140, y: 36, size: 8, font: fontBold, color: rgb(0.3, 0.3, 0.3) });
  page.drawText(`Verify: ${verifyUrl}`, { x: 54, y: 40, size: 8, font, color: rgb(0.4, 0.4, 0.4) });

  return Buffer.from(await pdfDoc.save());
}

router.get('/volunteer/verify/:code', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM volunteer_certificates WHERE verification_code = $1', [req.params.code]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, data: { valid: false }, message: 'Certificate not found' });
    const c = r.rows[0];
    if (c.revoked) return res.status(410).json({ status: 'error', code: 410, data: { valid: false }, message: 'Certificate revoked' });
    res.json({ status: 'success', code: 200, data: { valid: true, ...c }, message: 'Volunteer certificate verified' });
  } catch (e) {
    console.error('vol cert verify:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get('/volunteer/:id/download', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM volunteer_certificates WHERE certificate_id = $1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    const c = r.rows[0];
    if (c.revoked) return res.status(410).json({ status: 'error', code: 410, message: 'Revoked' });
    const pdf = await buildParticipationCertPdf({
      title: 'Certificate of Volunteer Service',
      subtitle: 'Presented in recognition of dedicated service at an eBlood donation camp',
      recipientName: c.volunteer_name,
      metaLines: [
        `Camp: ${c.camp_title}`,
        `Organizer: ${c.ngo_name || 'eBlood NGO Partner'}`,
        `Role: ${c.role}   |   Hours Logged: ${c.hours_logged || 0}`,
        `Date: ${c.camp_date ? new Date(c.camp_date).toLocaleDateString('en-US') : 'N/A'}`,
      ],
      certificateId: c.certificate_id,
      verifyUrl: `${BACKEND_URL}/api/certificates/volunteer/verify/${c.verification_code}`,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${c.certificate_id}.pdf"`);
    res.send(pdf);
  } catch (e) {
    console.error('vol cert download:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get('/organization/verify/:code', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM org_member_certificates WHERE verification_code = $1', [req.params.code]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, data: { valid: false }, message: 'Certificate not found' });
    const c = r.rows[0];
    if (c.revoked) return res.status(410).json({ status: 'error', code: 410, data: { valid: false }, message: 'Certificate revoked' });
    res.json({ status: 'success', code: 200, data: { valid: true, ...c }, message: 'Organization certificate verified' });
  } catch (e) {
    console.error('org cert verify:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get('/organization/:id/download', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM org_member_certificates WHERE certificate_id = $1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    const c = r.rows[0];
    if (c.revoked) return res.status(410).json({ status: 'error', code: 410, message: 'Revoked' });
    const pdf = await buildParticipationCertPdf({
      title: 'Certificate of Participation',
      subtitle: 'Presented for participating in an institutional blood donation campaign',
      recipientName: c.member_name,
      metaLines: [
        `Campaign: ${c.campaign_title}`,
        `Organization: ${c.organization_name || 'eBlood Partner Organization'}`,
        `Issued: ${c.issued_at ? new Date(c.issued_at).toLocaleDateString('en-US') : 'N/A'}`,
      ],
      certificateId: c.certificate_id,
      verifyUrl: `${BACKEND_URL}/api/certificates/organization/verify/${c.verification_code}`,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${c.certificate_id}.pdf"`);
    res.send(pdf);
  } catch (e) {
    console.error('org cert download:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get('/:id', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT c.*, u.email, u.full_name as user_full_name
       FROM certificates c
       LEFT JOIN users u ON u.user_id = c.donor_id
       WHERE c.certificate_id = $1`,
      [req.params.id]
    );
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
  
  const RED = '0.78 0.06 0.18';
  const DARK_RED = '0.55 0.0 0.12';
  const GOLD = '0.85 0.65 0.13';
  const CHARCOAL = '0.12 0.12 0.12';
  const MEDIUM_GRAY = '0.35 0.35 0.35';
  const LIGHT_GRAY = '0.9 0.9 0.9';
  const WHITE = '1 1 1';
  const OFF_WHITE = '0.98 0.97 0.95';
  
  const verifyUrl = verifyLink(c.verification_code);
  const qr = QR.create(verifyUrl, { errorCorrectionLevel: 'M' });
  const qs = qr.modules.size;
  const qraw = Buffer.alloc(qs * qs * 3);
  for (let y = 0; y < qs; y++) for (let x = 0; x < qs; x++) {
    const v = qr.modules.get(y, x) ? 0 : 255;
    const o = (y*qs+x)*3; qraw[o]=v; qraw[o+1]=v; qraw[o+2]=v;
  }
  const qimg = zlib.deflateSync(qraw);
  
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
  const orgName = c.hospital_name || c.blood_bank_name || 'eBlood Partner Hospital';
  const totalDonations = c.total_donations_at_issue || 0;
  const totalDonationsStr = String(totalDonations).padStart(2, '0');
  
  // ---- Layout helpers (A4 landscape: 842 x 595 pt) ----
  // Approximate glyph advance so text can be centered reliably without a font engine.
  const textW = (str, size, bold) => String(str == null ? '' : str).length * size * (bold ? 0.60 : 0.52);
  const centerX = (str, size, bold) => W / 2 - textW(str, size, bold) / 2;

  let s = '';

  // Background + subtle watermark
  s += OFF_WHITE + ' rg 0 0 ' + W + ' ' + H + ' re f\n';
  s += '0.95 0.92 0.92 rg BT /F2 55 Tf ' + (W / 2 - 140) + ' ' + (H / 2 + 40) + ' Td (eBlood) Tj ET\n';

  // Decorative border (outer burgundy, inner white, gold accents)
  s += DARK_RED + ' RG ' + '12 12 ' + (W - 24) + ' ' + (H - 24) + ' re f\n';
  s += WHITE + ' rg ' + '16 16 ' + (W - 32) + ' ' + (H - 32) + ' re f\n';
  s += GOLD + ' RG ' + '16 16 ' + (W - 32) + ' 3 re f\n';
  s += GOLD + ' RG ' + '16 ' + (H - 19) + ' ' + (W - 32) + ' 3 re f\n';
  s += GOLD + ' RG ' + (W - 19) + ' 16 3 ' + (H - 32) + ' re f\n';
  s += GOLD + ' RG ' + '16 ' + (H - 19) + ' 3 ' + (H - 32) + ' re f\n';

  const cornerSize = 20;
  s += GOLD + ' RG 16 16 ' + cornerSize + ' 2 re f\n';
  s += GOLD + ' RG 16 ' + (H - 16 - cornerSize) + ' 2 ' + cornerSize + ' re f\n';
  s += GOLD + ' RG ' + (W - 16 - cornerSize) + ' 16 ' + cornerSize + ' 2 re f\n';
  s += GOLD + ' RG ' + (W - 16 - cornerSize) + ' ' + (H - 16 - cornerSize) + ' ' + cornerSize + ' 2 re f\n';

  // ---- Header: logo + title + subtitle ----
  if (logoW) {
    const lw = 80, lh = lw * (logoH / logoW), lx = W / 2 - lw / 2, ly = (H - 48) - lh;
    s += 'q ' + lw + ' 0 0 ' + lh + ' ' + lx + ' ' + ly + ' cm /Im2 Do Q\n';
  }

  const title = 'Certificate of Appreciation';
  s += DARK_RED + ' rg BT /F2 28 Tf ' + centerX(title, 28, true) + ' ' + 452 + ' Td (' + title + ') Tj ET\n';

  const subtitle = 'Presented with gratitude for your life-saving contribution';
  s += MEDIUM_GRAY + ' rg BT /F1 12 Tf ' + centerX(subtitle, 12, false) + ' ' + 427 + ' Td (' + esc(subtitle) + ') Tj ET\n';

  // ---- Donor name ----
  s += DARK_RED + ' rg BT /F2 30 Tf ' + centerX(name, 30, true) + ' ' + 380 + ' Td (' + name + ') Tj ET\n';
  s += GOLD + ' RG ' + (W / 2 - 70) + ' ' + 367 + ' 140 2.5 re f\n';

  // ---- Donor info columns: blood group / donation date / donor ID ----
  const cols = [
    ['BLOOD GROUP', blood],
    ['DONATION DATE', donDate],
    ['DONOR ID', cid.replace('EB-CERT-', 'EB-DNR-')]
  ];
  const colW = 220, gap = 30, totalW = cols.length * colW + (cols.length - 1) * gap;
  let cx = (W - totalW) / 2;
  const valueY = 318, labelY = 336;
  cols.forEach((col, i) => {
    s += CHARCOAL + ' rg BT /F1 10 Tf ' + (cx + 10) + ' ' + labelY + ' Td (' + esc(col[0]) + ') Tj ET\n';
    s += CHARCOAL + ' rg BT /F2 16 Tf ' + (cx + 10) + ' ' + valueY + ' Td (' + esc(col[1]) + ') Tj ET\n';
    if (i < cols.length - 1) {
      s += GOLD + ' RG ' + (cx + colW + gap / 2) + ' ' + (valueY - 6) + ' 1.5 30 re f\n';
    }
    cx += colW + gap;
  });

  // ---- Facility + total verified donations ----
  const facility = 'Facility: ' + orgName;
  s += MEDIUM_GRAY + ' rg BT /F1 10 Tf ' + centerX(facility, 10, false) + ' ' + 288 + ' Td (' + esc(facility) + ') Tj ET\n';

  const totalLine = 'TOTAL VERIFIED DONATIONS: ' + totalDonationsStr;
  s += RED + ' rg BT /F2 20 Tf ' + centerX(totalLine, 20, true) + ' ' + 255 + ' Td (' + esc(totalLine) + ') Tj ET\n';
  s += GOLD + ' RG ' + (W / 2 - 90) + ' ' + 247 + ' 180 2 re f\n';

  // ---- Appreciation message (own zone, above signatures) ----
  const apprecLines = [
    'Your generosity represents the true spirit of humanity.',
    'Your contribution brings hope to patients, saves lives, and strengthens our community.'
  ];
  apprecLines.forEach((line, idx) => {
    s += CHARCOAL + ' rg BT /F1 11 Tf ' + centerX(line, 11, false) + ' ' + (210 - idx * 17) + ' Td (' + esc(line) + ') Tj ET\n';
  });

  // ---- Signature section: three equal columns, line above name, designation below ----
  const sigs = [
    ['Dr. Humnath Pokharel', 'Chief Medical Officer'],
    ['Suraj Bogati', 'Blood Bank Director'],
    ['Prashant Sanyogtan', 'Program Coordinator']
  ];
  const sigGap = 28;
  const sigColW = (W - 80 - 2 * sigGap) / 3; // content width 762 split into 3 equal columns
  const sigLineY = 155, sigNameY = 143, sigDesigY = 130;
  sigs.forEach((sg, i) => {
    const colX = 40 + i * (sigColW + sigGap);
    // signature line (above the name)
    s += DARK_RED + ' RG ' + (colX + 8) + ' ' + sigLineY + ' ' + (sigColW - 16) + ' 1.5 re f\n';
    // name (centered in column)
    s += CHARCOAL + ' rg BT /F2 15 Tf ' + (colX + (sigColW - textW(sg[0], 15, true)) / 2) + ' ' + sigNameY + ' Td (' + esc(sg[0]) + ') Tj ET\n';
    // designation (centered below name)
    s += MEDIUM_GRAY + ' rg BT /F1 10 Tf ' + (colX + (sigColW - textW(sg[1], 10, false)) / 2) + ' ' + sigDesigY + ' Td (' + esc(sg[1]) + ') Tj ET\n';
  });

  // ---- Footer: branding + verify URL (left/center) ----
  const brand = 'eBlood \u2022 Nepal Blood Donation Network \u2022 Connecting Donors. Saving Lives.';
  s += MEDIUM_GRAY + ' rg BT /F1 8 Tf ' + centerX(brand, 8, false) + ' ' + 50 + ' Td (' + esc(brand) + ') Tj ET\n';
  const vLine = 'Verify at: ' + verifyUrl;
  s += MEDIUM_GRAY + ' rg BT /F1 7 Tf ' + centerX(vLine, 7, false) + ' ' + 38 + ' Td (' + esc(vLine) + ') Tj ET\n';

  // ---- QR code: bottom-right corner, verification ID directly below ----
  const iw = 72, ix = W - 40 - iw, iy = 48;
  s += 'q ' + iw + ' 0 0 ' + iw + ' ' + ix + ' ' + iy + ' cm /Im1 Do Q\n';
  s += CHARCOAL + ' rg BT /F2 8 Tf ' + (ix + (iw - textW(cid, 8, true)) / 2) + ' ' + (iy - 12) + ' Td (' + esc(cid) + ') Tj ET\n';
  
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

router.get('/verify/:code', async (req, res) => {
  try {
    const { code } = req.params;
    const r = await pool.query(
      `SELECT c.certificate_id, c.donor_name, c.blood_group, c.donation_date, c.component, c.units,
              c.verification_code, c.issued_date AS issued_date, c.revoked,
              c.hospital_name, c.blood_bank_name, c.total_donations_at_issue,
              u.full_name as donor_full_name
       FROM certificates c
       LEFT JOIN users u ON u.user_id = c.donor_id
       WHERE c.verification_code = $1`,
      [code]
    );
    
    if (!r.rows.length) {
      return res.status(404).json({ 
        status: 'error', code: 404, 
        data: { valid: false, message: 'Certificate not found' },
        message: 'Certificate not found' 
      });
    }
    
    const cert = r.rows[0];
    
    if (cert.revoked) {
      return res.status(410).json({ 
        status: 'error', code: 410, 
        data: { 
          valid: false, message: 'Certificate has been revoked',
          certificateId: cert.certificate_id
        },
        message: 'Certificate revoked' 
      });
    }
    
    res.json({
      status: 'success', code: 200,
      data: {
        valid: true,
        certificateId: cert.certificate_id,
        donorName: cert.donor_name,
        bloodGroup: cert.blood_group,
        donationDate: cert.donation_date ? new Date(cert.donation_date).toISOString().split('T')[0] : null,
        component: cert.component,
        units: cert.units,
        verificationCode: cert.verification_code,
        issuedAt: cert.issued_date ? new Date(cert.issued_date).toISOString() : null,
        hospitalName: cert.hospital_name || cert.blood_bank_name || 'eBlood Partner Hospital',
        totalVerifiedDonations: cert.total_donations_at_issue || 0,
        verifiedBy: 'eBlood Platform',
        verificationUrl: verifyLink(code)
      },
      message: 'Certificate verified successfully'
    });
  } catch (e) { 
    console.error('Certificate verification error:', e.message); 
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); 
  }
});

router._issueCertificate = issueCertificate;
module.exports = router;
module.exports.issueCertificate = issueCertificate;
module.exports.issueDonationRecordCertificate = issueDonationRecordCertificate;
module.exports.buildCertPdf = buildCertPdf;