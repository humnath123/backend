const fs = require('fs');
const path = require('path');

const LOGO_PATH = path.join(__dirname, '..', 'assets', 'eblood-logo.png');
const LOGO_CID = 'eblood-logo';
const FROM = `"e-Blood" <${process.env.MAIL_FROM || process.env.SMTP_USER}>`;

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function logoTag() {
  return `<img src="cid:${LOGO_CID}" alt="e-Blood" width="180" style="display:block;margin:0 auto;max-width:180px;height:auto;border:0;">`;
}

function button(href, text) {
  if (!href) return '';
  return `<a href="${esc(href)}" style="background:#C8102E;color:#ffffff;padding:14px 28px;text-decoration:none;border-radius:6px;display:inline-block;font-weight:700;font-size:15px;margin:8px 0;">${esc(text)}</a>`;
}

function highlightBox(kind, text) {
  if (!text) return '';
  const green = kind === 'success';
  const bg = green ? '#ecfdf5' : '#fef2f2';
  const border = green ? '#86efac' : '#fecaca';
  const color = green ? '#15803d' : '#b91c1c';
  return `<div style="background:${bg};border:1px solid ${border};border-radius:8px;padding:14px 16px;margin:20px 0;"><p style="color:${color};font-size:14px;font-weight:600;margin:0;">${esc(text)}</p></div>`;
}

function detailsTable(rows) {
  const clean = (rows || []).filter((r) => r && r[1] != null && r[1] !== '');
  if (!clean.length) return '';
  const body = clean.map((r) => `<tr><td style="padding:12px 16px;color:#6b7280;font-size:13px;border-bottom:1px solid #f1f5f9;">${esc(r[0])}</td><td style="padding:12px 16px;color:#111827;font-size:14px;font-weight:700;border-bottom:1px solid #f1f5f9;">${esc(r[1])}</td></tr>`).join('');
  return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f9fafb;border-radius:8px;margin:20px 0;">${body}</table>`;
}

function buildText({ label, heading, name, message, highlight, button: btn, details }) {
  const lines = [];
  if (label) lines.push(label);
  if (heading) lines.push(heading);
  lines.push('');
  if (name) lines.push(`Dear ${name},`);
  if (message) lines.push(message);
  lines.push('');
  if (highlight) lines.push(highlight);
  (details || []).filter((r) => r && r[1] != null && r[1] !== '').forEach((r) => lines.push(`${r[0]}: ${r[1]}`));
  if (btn && btn.href) lines.push('', `${btn.text}: ${btn.href}`);
  lines.push('', 'Sincerely,', 'e-Blood Team', '', 'Connecting Donors. Saving Lives.', 'Automated message. Please do not reply.');
  return lines.join('\n');
}

function renderEmail(opts) {
  const o = opts || {};
  const label = o.label ? `<p style="color:#C8102E;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 12px;">${esc(o.label)}</p>` : '';
  const heading = o.heading ? `<h1 style="color:#111827;font-size:22px;font-weight:700;margin:8px 0 20px;">${esc(o.heading)}</h1>` : '';
  const name = o.name ? `<p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 12px;">Dear ${esc(o.name)},</p>` : '';
  const message = o.message ? `<p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 12px;">${esc(o.message)}</p>` : '';
  const details = detailsTable(o.details);
  const highlight = highlightBox(o.highlightKind, o.highlight);
  const btn = o.button ? button(o.button.href, o.button.text) : '';
  const signoff = `<p style="color:#374151;font-size:15px;margin:24px 0 0;">Sincerely,<br><span style="color:#111827;font-weight:600;">e-Blood Team</span></p>`;

  const bodyHtml = `<div style="padding:32px;">${label}${heading}${name}${message}${details}${highlight}${btn}${signoff}</div>`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F4F5F7;">
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#F4F5F7;padding:32px 16px;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background:#ffffff;border:1px solid #E5E7EB;border-radius:12px;overflow:hidden;margin:0 auto;box-shadow:0 1px 3px rgba(0,0,0,0.06);">
<tr><td style="background:#c8102e;height:4px;line-height:4px;font-size:0;border-top:4px solid #c8102e;">&nbsp;</td></tr>
<tr><td style="padding:28px 24px;border-bottom:1px solid #f1f5f9;">${logoTag()}</td></tr>
${bodyHtml}
<tr><td style="background:#f9fafb;border-top:1px solid #f1f5f9;padding:20px 32px;">
<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
<td style="color:#4b5563;font-size:12px;line-height:1.4;">Connecting Donors. Saving Lives.</td>
</tr><tr><td style="color:#9ca3af;font-size:11px;line-height:1.4;padding-top:4px;">Automated notification. Please do not reply.</td></tr></table>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;

  const text = buildText(o);
  const attachments = [];
  if (o.attachLogo !== false && fs.existsSync(LOGO_PATH)) {
    attachments.push({ filename: 'eblood-logo.png', path: LOGO_PATH, cid: LOGO_CID });
  }
  if (o.attachments) attachments.push(...o.attachments);
  return { html, text, attachments };
}

function renderCertificateEmail(d) {
  const e = esc;
  const rows = [
    ['Certificate No', d.certificateId],
    ['Blood Group & Units', `${d.bloodGroup || ''} • ${d.units || 1} Unit (${d.component || 'Whole Blood'})`],
    ['Donation Date', d.donationDate],
    ['Verification ID', d.verificationCode || d.certificateId],
  ].map((r) => `<tr><td style="padding:12px 16px;color:#6b7280;font-size:13px;border-bottom:1px solid #E5DEC9;">${e(r[0])}</td><td style="padding:12px 16px;color:#111827;font-size:14px;font-weight:700;text-align:right;border-bottom:1px solid #E5DEC9;">${e(r[1])}</td></tr>`).join('');
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F4F5F7;">
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#F4F5F7;padding:32px 16px;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background:#ffffff;border:1px solid #E5E7EB;border-radius:12px;overflow:hidden;margin:0 auto;">
<tr><td style="background:#8B1525;border-bottom:2px solid #C5A059;padding:20px 24px;text-align:center;">
<img src="cid:${LOGO_CID}" alt="eBlood" width="150" style="display:inline-block;max-width:150px;height:auto;border:0;">
<div style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:0.02em;margin-top:6px;">eBlood</div>
<div style="color:#f5e6c8;font-size:11px;margin-top:2px;">Connecting Donors. Saving Lives.</div>
</td></tr>
<tr><td style="padding:32px 24px;">
<p style="color:#8B1525;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 12px;">DONOR CERTIFICATE</p>
<h1 style="color:#111827;font-size:24px;font-weight:700;margin:8px 0 20px;">Your Donation Certificate</h1>
<p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 12px;">Dear ${e(d.name || 'Donor')},</p>
<p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 20px;">Certificate ${e(d.certificateId)} has been officially issued. Download it below. Thank you for saving lives.</p>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FDFBF7;border:1px solid #E5DEC9;border-radius:8px;margin:0 0 20px;">${rows}</table>
<div style="text-align:center;margin:8px 0 20px;">
<a href="${e(d.link)}" style="background:#8B1525;color:#ffffff;padding:14px 28px;text-decoration:none;border-radius:8px;display:inline-block;font-weight:700;font-size:14px;">Download Certificate</a>
</div>
<div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:8px;padding:12px 16px;text-align:center;margin:0 0 20px;">
<span style="color:#065F46;font-size:14px;font-weight:600;">Thank you for saving lives</span>
</div>
<p style="color:#374151;font-size:15px;text-align:center;margin:24px 0 0;">Sincerely,<br><span style="color:#111827;font-weight:700;">e-Blood Team</span></p>
</td></tr>
<tr><td style="background:#F9FAFB;border-top:1px solid #E5E7EB;padding:16px 24px;text-align:center;">
<div style="color:#4b5563;font-size:12px;">Connecting Donors. Saving Lives.</div>
<div style="color:#9ca3af;font-size:11px;padding-top:4px;">Automated message. Please do not reply.</div>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
  const text = `DONOR CERTIFICATE\nYour Donation Certificate\nDear ${d.name || 'Donor'},\nCertificate ${d.certificateId} has been officially issued. Download it below. Thank you for saving lives.\n${rows.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\nDownload: ${d.link}\nThank you for saving lives\nSincerely,\ne-Blood Team\nConnecting Donors. Saving Lives. Automated message. Please do not reply.`;
  const attachments = [];
  if (fs.existsSync(LOGO_PATH)) attachments.push({ filename: 'eblood-logo.png', path: LOGO_PATH, cid: LOGO_CID });
  return { html, text, attachments };
}

module.exports = { renderEmail, renderCertificateEmail, esc, LOGO_CID, FROM };