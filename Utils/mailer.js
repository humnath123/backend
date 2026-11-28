const nodemailer = require('nodemailer');
const { renderEmail } = require('./emailTemplate');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});

async function sendEmail(options) {
  try {
    const r = renderEmail(options.template || {});
    const mailOptions = {
      from: `e-Blood ${process.env.MAIL_FROM}`,
      to: options.to,
      subject: options.subject,
      html: r.html,
      text: r.text,
      attachments: r.attachments,
    };
    const info = await transporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('Email send error:', error);
    return { success: false, error: error.message };
  }
}

async function sendRegistrationWelcome(to, name, verificationToken) {
  const verificationUrl = `${process.env.APP_BASE_URL}/email-verification?token=${verificationToken}`;
  return sendEmail({ to, subject: 'Welcome to e-Blood - Email Verification Required', template: {
    label: 'SYSTEM VERIFICATION', heading: 'Welcome to e-Blood!', name,
    message: "Thank you for registering with our blood donation and management system. We're excited to have you join our community of life-savers.",
    highlight: 'Email verification required to activate your account', highlightKind: 'success',
    button: { href: verificationUrl, text: 'Verify Email Address' },
  } });
}

async function sendVerificationSuccess(to, name) {
  return sendEmail({ to, subject: 'Email Verified - e-Blood', template: {
    label: 'ACCOUNT ACTIVATED', heading: 'Email Verified!', name,
    message: 'Your email address has been successfully verified. You now have full access to the e-Blood system.',
    highlight: 'Your account is now active', highlightKind: 'success',
  } });
}

async function sendPasswordReset(to, name, resetToken) {
  const resetUrl = `${process.env.APP_BASE_URL}/password-reset?token=${resetToken}`;
  return sendEmail({ to, subject: 'Password Reset - e-Blood', template: {
    label: 'PASSWORD RESET', heading: 'Reset Your Password', name,
    message: 'We received a request to reset your password. Click the button below to create a new password.',
    button: { href: resetUrl, text: 'Reset Password' },
    highlight: 'This link will expire in 1 hour', highlightKind: 'success',
  } });
}

async function sendAccountStatus(to, name, status, reason) {
  const statusText = status === 'APPROVED' ? 'approved' : 'rejected';
  return sendEmail({ to, subject: `Account ${statusText.charAt(0).toUpperCase() + statusText.slice(1)} - e-Blood`, template: {
    label: 'ACCOUNT STATUS', heading: `Account ${statusText.charAt(0).toUpperCase() + statusText.slice(1)}`, name,
    message: `Your account status has been updated to ${statusText.toUpperCase()}.`,
    highlight: status === 'APPROVED' ? 'Your account is now active' : 'Please review and resubmit your application',
    highlightKind: status === 'APPROVED' ? 'success' : 'urgent',
    details: reason ? [['Reason', reason]] : [],
  } });
}

async function sendDonationInvitation(to, name, invitation) {
  return sendEmail({ to, subject: 'Blood Donation Invitation - e-Blood', template: {
    label: 'DONATION INVITE', heading: 'Blood Donation Invitation', name,
    message: 'You are invited to donate blood! Please review the details below.',
    details: [
      ['Blood Group', invitation.blood_group], ['Component', invitation.component],
      ['Units', invitation.units], ['Hospital', invitation.hospital_name],
      ['Location', invitation.location], ['Urgency', invitation.urgency],
      ['Respond by', invitation.response_deadline],
    ],
    highlight: 'Please respond within ' + invitation.response_deadline, highlightKind: 'urgent',
  } });
}

async function sendDonationCompleted(to, name, details) {
  return sendEmail({ to, subject: 'Donation Completed - e-Blood', template: {
    label: 'DONATION COMPLETED', heading: 'Thank You for Donating!', name,
    message: 'Thank you for donating blood! Your donation has been completed successfully.',
    details: [
      ['Group', details.blood_group], ['Component', details.component],
      ['Units', details.units], ['Date', details.date], ['Organization', details.organization],
    ],
    highlight: 'A PDF certificate will be generated and emailed to you', highlightKind: 'success',
  } });
}

async function sendCertificateEmail(to, name, certificate) {
  return sendEmail({ to, subject: 'Donation Certificate - e-Blood', template: {
    label: 'CERTIFICATE READY', heading: 'Your Donation Certificate', name,
    message: 'Your donation certificate is ready! Please find the details below.',
    details: [
      ['Certificate ID', certificate.certificate_id],
      ['Verification Code', certificate.verification_code],
      ['Date', certificate.date], ['Organization', certificate.organization],
    ],
    highlight: 'This explanation is for information only and does not replace professional medical advice', highlightKind: 'success',
    button: certificate.link ? { href: certificate.link, text: 'Download Certificate' } : null,
    attachments: certificate.pdf ? [{ filename: 'certificate.pdf', content: certificate.pdf }] : [],
  } });
}

async function sendEventReminder(to, name, event) {
  return sendEmail({ to, subject: 'Event Reminder - e-Blood', template: {
    label: 'EVENT REMINDER', heading: 'Upcoming Event Reminder', name,
    message: 'This is a reminder about the upcoming event.',
    details: [
      ['Event', event.title], ['Date', event.date],
      ['Venue', event.venue], ['Time', `${event.start_time} - ${event.end_time}`],
    ],
  } });
}

async function sendLowStockAlert(to, name, alert) {
  return sendEmail({ to, subject: 'Low Stock Alert - e-Blood', template: {
    label: 'LOW STOCK ALERT', heading: 'Urgent: Blood Stock Running Low', name,
    message: 'Warning: Blood stock is running low. Please restock as soon as possible.',
    details: [
      ['Group', alert.component_group], ['Component', alert.component_type],
      ['Available', `${alert.available_quantity} units`],
      ...(alert.critical_level ? [['Critical Level', 'Yes']] : []),
    ],
    highlight: 'Restock required urgently', highlightKind: 'urgent',
  } });
}

module.exports = {
  sendEmail, sendRegistrationWelcome, sendVerificationSuccess, sendPasswordReset,
  sendAccountStatus, sendDonationInvitation, sendDonationCompleted,
  sendCertificateEmail, sendEventReminder, sendLowStockAlert,
};