const nodemailer = require('nodemailer');
const path = require('path');
const fs = require('fs');

// Configure nodemailer transport
// Render free web services block outbound ports 25, 465 and 587
// Use port 2525 with Brevo or similar provider
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

// Email templates store (in production, these would be in separate template files)
const templatesDir = path.join(__dirname, '../templates');

/**
 * Ensure templates directory exists
 */
function ensureTemplatesDir() {
  if (!fs.existsSync(templatesDir)) {
    fs.mkdirSync(templatesDir, { recursive: true });
  }
}

/**
 * Send an email with the given template and data
 * @param {Object} options - email options
 * @returns {Promise<Object>} send info
 */
async function sendEmail(options) {
  try {
    ensureTemplatesDir();
    
    const mailOptions = {
      from: `e-Blood ${process.env.MAIL_FROM}`,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text
    };
    
    const info = await transporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('Email send error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Registration welcome email
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {string} verificationToken - email verification token
 * @returns {Promise<Object>}
 */
async function sendRegistrationWelcome(to, name, verificationToken) {
  const verificationUrl = `${process.env.APP_BASE_URL}/email-verification?token=${verificationToken}`;
  
  const html = `
    <h2>Welcome to e-Blood!</h2>
    <p>Hello ${name},</p>
    <p>Thank you for registering with our blood donation and management system.</p>
    <p>To complete your registration, please verify your email address by clicking the button below:</p>
    <a href="${verificationUrl}" style="background-color: #e53935; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px; display: inline-block;">Verify Email Address</a>
    <p>If you didn't create an account, please ignore this email.</p>
    <p>This link will expire in 24 hours.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Welcome to e-Blood!
    Hello ${name},
    
    Thank you for registering with our blood donation and management system.
    
    To complete your registration, please verify your email address:
    ${verificationUrl}
    
    If you didn't create an account, please ignore this email.
    
    This link will expire in 24 hours.
    
    Best regards,
    e-Blood Team`;
  
  return sendEmail({ to, subject: 'Welcome to e-Blood - Email Verification Required', html, text });
}

/**
 * Email verification success email
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @returns {Promise<Object>}
 */
async function sendVerificationSuccess(to, name) {
  const html = `
    <h2>Email Verified!</h2>
    <p>Hello ${name},</p>
    <p>Your email address has been successfully verified.</p>
    <p>You can now full access to the e-Blood system.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Email Verified!
    Hello ${name},
    
    Your email address has been successfully verified.
    
    You can now full access to the e-Blood system.
    
    Best regards,
    e-Blood Team`;
  
  return sendEmail({ to, subject: 'Email Verified - e-Blood', html, text });
}

/**
 * Password reset email
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {string} resetToken - password reset token
 * @returns {Promise<Object>}
 */
async function sendPasswordReset(to, name, resetToken) {
  const resetUrl = `${process.env.APP_BASE_URL}/password-reset?token=${resetToken}`;
  
  const html = `
    <h2>Password Reset</h2>
    <p>Hello ${name},</p>
    <p>We received a request to reset your password.</p>
    <p>Click the button below to reset your password:</p>
    <a href="${resetUrl}" style="background-color: #e53935; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px; display: inline-block;">Reset Password</a>
    <p>If you didn't request a password reset, please ignore this email.</p>
    <p>This link will expire in 1 hour.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Password Reset
    Hello ${name},
    
    We received a request to reset your password.
    
    Click the link below to reset your password:
    ${resetUrl}
    
    If you didn't request a password reset, please ignore this email.
    
    This link will expire in 1 hour.
    
    Best regards,
    e-Blood Team`;
  
  return sendEmail({ to, subject: 'Password Reset - e-Blood', html, text });
}

/**
 * Account approval email (for hospitals/NGOs)
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {string} status - APPROVED or REJECTED
 * @param {string} reason - rejection reason (if applicable)
 * @returns {Promise<Object>}
 */
async function sendAccountStatus(to, name, status, reason) {
  const statusText = status === 'APPROVED' ? 'approved' : 'rejected';
  
  const html = `
    <h2>Account ${statusText}</h2>
    <p>Hello ${name},</p>
    <p>Your ${statusText} account status has been updated.</p>`;
  
  if (status === 'REJECTED' && reason) {
    html += `<p><strong>Reason:</strong> ${reason}</p>`;
  }
  
  html += `
    <p>${statusText.charAt(0).toUpperCase() + statusText.slice(1)}ed accounts can ${status === 'APPROVED' ? 'log in to the dashboard' : 'correct and resubmit their application'}.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Account ${statusText}
    Hello ${name},
    
    Your ${statusText} account status has been updated.
    
    ${reason ? `Reason: ${reason}` : ''}
    
    ${status === 'APPROVED' ? 'Log in to the dashboard' : 'Correct and resubmit your application'}.`;
  
  return sendEmail({ to, subject: `Account ${statusText} - e-Blood`, html, text });
}

/**
 * Donation invitation email
 * @param {string} to - recipient email
 * @param {string} name - donor name
 * @param {Object} invitation - invitation details
 * @returns {Promise<Object>}
 */
async function sendDonationInvitation(to, name, invitation) {
  const html = `
    <h2>Blood Donation Invitation</h2>
    <p>Hello ${name},</p>
    <p>You are invited to donate blood!</p>
    <ul>
      <li><strong>Blood Group:</strong> ${invitation.blood_group}</li>
      <li><strong>Component:</strong> ${invitation.component}</li>
      <li><strong>Units:</strong> ${invitation.units}</li>
      <li><strong>Hospital:</strong> ${invitation.hospital_name}</li>
      <li><strong>Location:</strong> ${invitation.location}</li>
      <li><strong>Urgency:</strong> ${invitation.urgency}</li>
    </ul>
    <p>Please respond to this invitation within ${invitation.response_deadline}:</p>
    <ul>
      <li>Accept: Secure link to schedule donation</li>
      <li>Decline: No further invitations for this request</li>
    </ul>
    <br>
    <p>Thank you for considering donation.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Blood Donation Invitation
    Hello ${name},
    
    You are invited to donate blood!
    
    Blood Group: ${invitation.blood_group}
    Component: ${invitation.component}
    Units: ${invitation.units}
    Hospital: ${invitation.hospital_name}
    Location: ${invitation.location}
    Urgency: ${invitation.urgency}
    
    Please respond within ${invitation.response_deadline}:
    Accept: Secure link to schedule donation
    Decline: No further invitations for this request`;
  
  return sendEmail({ to, subject: 'Blood Donation Invitation - e-Blood', html, text });
}

/**
 * Donation confirmation email
 * @param {string} to - recipient email
 * @param {string} name - donor name
 * @param {Object} details - donation details
 * @returns {Promise<Object>}
 */
async function sendDonationCompleted(to, name, details) {
  const html = `
    <h2>Donation Completed</h2>
    <p>Hello ${name},</p>
    <p>Thank you for donating blood!</p>
    <p>Your donation has been completed successfully.</p>
    <p>Details:</p>
    <ul>
      <li><strong>Group:</strong> ${details.blood_group}</li>
      <li><strong>Component:</strong> ${details.component}</li>
      <li><strong>Units:</strong> ${details.units}</li>
      <li><strong>Date:</strong> ${details.date}</li>
      <li><strong>Organization:</strong> ${details.organization}</li>
    </ul>
    <p>A PDF certificate will be generated and emailed to you.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Donation Completed
    Hello ${name},
    
    Thank you for donating blood!
    
    Details:
    Group: ${details.blood_group}
    Component: ${details.component}
    Units: ${details.units}
    Date: ${details.date}
    Organization: ${details.organization}`;
  
  return sendEmail({ to, subject: 'Donation Completed - e-Blood', html, text });
}

/**
 * Certificate email
 * @param {string} to - recipient email
 * @param {string} name - donor name
 * @param {Object} certificate - certificate details
 * @returns {Promise<Object>}
 */
async function sendCertificateEmail(to, name, certificate) {
  const html = `
    <h2>Donation Certificate</h2>
    <p>Hello ${name},</p>
    <p>Your donation certificate is ready!</p>
    <p>Certificate ID: ${certificate.certificate_id}</p>
    <p>Verification Code: ${certificate.verification_code}</p>
    <p>Date: ${certificate.date}</p>
    <p>Organization: ${certificate.organization}</p>
    <br>
    <p>The certificate has been attached and emailed to you.</p>
    <br>
    <p>This explanation is for information only and does not replace professional medical advice.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Donation Certificate
    Hello ${name},
    
    Your donation certificate is ready!
    
    Certificate ID: ${certificate.certificate_id}
    Verification Code: ${certificate.verification_code}
    Date: ${certificate.date}
    Organization: ${certificate.organization}`;
  
  return sendEmail({ to, subject: 'Donation Certificate - e-Blood', html, text });
}

/**
 * Event reminder email
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {Object} event - event details
 * @returns {Promise<Object>}
 */
async function sendEventReminder(to, name, event) {
  const html = `
    <h2>Event Reminder</h2>
    <p>Hello ${name},</p>
    <p>This is a reminder about the upcoming event:</p>
    <ul>
      <li><strong>Event:</strong> ${event.title}</li>
      <li><strong>Date:</strong> ${event.date}</li>
      <li><strong>Venue:</strong> ${event.venue}</li>
      <li><strong>Time:</strong> ${event.start_time} - ${event.end_time}</li>
    </ul>
    <p>Please register or attend as planned.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Event Reminder
    Hello ${name},
    
    This is a reminder about the upcoming event:
    
    Event: ${event.title}
    Date: ${event.date}
    Venue: ${event.venue}
    Time: ${event.start_time} - ${event.end_time}`;
  
  return sendEmail({ to, subject: 'Event Reminder - e-Blood', html, text });
}

/**
 * Low stock alert email (for blood banks/hospitals)
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {Object} alert - stock alert details
 * @returns {Promise<Object>}
 */
async function sendLowStockAlert(to, name, alert) {
  const html = `
    <h2>Low Stock Alert</h2>
    <p>Hello ${name},</p>
    <p>Warning: Blood stock is running low.</p>
    <ul>
      <li><strong>Group:</strong> ${alert.component_group}</li>
      <li><strong>Component:</strong> ${alert.component_type}</li>
      <li><strong>Available:</strong> ${alert.available_quantity} units</li>
      <li><strong>Critical Level:</strong> ${alert.critical_level ? 'Yes' : 'No'}</li>
    </ul>
    <p>Please restock as soon as possible.</p>
    <br>
    <p>Best regards,<br/>e-Blood Team</p>
  `;
  
  const text = `
    Low Stock Alert
    Hello ${name},
    
    Warning: Blood stock is running low.
    
    Group: ${alert.component_group}
    Component: ${alert.component_type}
    Available: ${alert.available_quantity} units
    Critical Level: ${alert.critical_level ? 'Yes' : 'No'}`;
  
  return sendEmail({ to, subject: 'Low Stock Alert - e-Blood', html, text });
}

/**
 * Export mailer functions
 */
module.exports = {
  sendEmail,
  sendRegistrationWelcome,
  sendVerificationSuccess,
  sendPasswordReset,
  sendAccountStatus,
  sendDonationInvitation,
  sendDonationCompleted,
  sendCertificateEmail,
  sendEventReminder,
  sendLowStockAlert
};