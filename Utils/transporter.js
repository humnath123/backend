const nodemailer = require('nodemailer');

// Render blocks ports 25/465/587. Brevo relay allows 2525.
// Priority: explicit BREVO_SMTP_* > SMTP_* with port 2525 fallback.
const host = process.env.BREVO_SMTP_HOST || process.env.SMTP_HOST || 'smtp-relay.brevo.com';
const port = parseInt(process.env.BREVO_SMTP_PORT || process.env.SMTP_PORT) || 2525;
const user = process.env.BREVO_SMTP_USER || process.env.SMTP_USER;
const pass = process.env.BREVO_SMTP_PASS || process.env.SMTP_PASS;

const transporter = nodemailer.createTransport({
  host,
  port,
  secure: port === 465,
  auth: user ? { user, pass } : undefined,
});

module.exports = transporter;