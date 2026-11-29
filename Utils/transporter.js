const nodemailer = require('nodemailer');

// Prefer Brevo (works on Render; Gmail ports 25/465/587 are blocked there).
// Falls back to Gmail SMTP for local dev.
let transporter;
if (process.env.BREVO_SMTP_HOST || (process.env.SMTP_HOST || '').includes('brevo')) {
  transporter = nodemailer.createTransport({
    host: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com',
    port: parseInt(process.env.BREVO_SMTP_PORT || process.env.SMTP_PORT) || 2525,
    secure: false,
    auth: { user: process.env.BREVO_SMTP_USER || process.env.SMTP_USER, pass: process.env.BREVO_SMTP_PASS || process.env.SMTP_PASS },
  });
} else {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

module.exports = transporter;