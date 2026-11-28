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
// Base layout wrapper for all emails - consistent modern transactional design
const BASE_LAYOUT = (contentHtml, options = {}) => `
<!-- Begin e-Blood Base Layout -->
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f3f5f8; padding: 32px 16px;">
  <tr>
    <td>
      <!-- Main Card -->
      <table cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width: 600px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; margin: 0 auto;">
        <!-- Crimson Top Accent -->
        <tr>
          <td style="background: #c8102e; height: 4px; line-height: 0px;">&nbsp;</td>
        </tr>
        <!-- Header with Logo Space -->
        <tr>
          <td style="padding: 28px 24px; border-bottom: 1px solid #f1f5f9;">
            <!-- Brand placeholder - replace with actual logo img tag as needed -->
            <img src="cid:eblood-logo" alt="e-Blood" style="max-height: 40px; display: block; margin: 0 auto;">
          </td>
        </tr>
        <!-- Body Content -->
        ${contentHtml}
        <!-- Footer -->
        <tr>
          <td style="background: #f9fafb; border-top: 1px solid #f1f5f9; padding: 20px 32px;">
            <table cellpadding="0" cellspacing="0" border="0" width="100%">
              <tr>
                <td style="width: 50%; color: #4b5563; font-size: 12px; line-height: 1.4;">
                  Connecting Donors. Saving Lives.
                </td>
                <td style="width: 50%; text-align: right; color: #9ca3af; font-size: 11px; line-height: 1.4;">
                  Automated notification. Please do not reply.
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
      <!-- End Main Card -->
    </td>
  </tr>
</table>
<!-- End e-Blood Base Layout -->
`;

/**
 * Send an email with the given template and data
 * @param {Object} options - email options
 * @returns {Promise<Object>} send info
 */
async function sendEmail(options) {
  try {
    const mailOptions = {
      from: `e-Blood ${process.env.MAIL_FROM}`,
      to: options.to,
      subject: options.subject,
      html: BASE_LAYOUT(options.html, options),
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
 * Registration welcome email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {string} verificationToken - email verification token
 * @returns {Promise<Object>}
 */
async function sendRegistrationWelcome(to, name, verificationToken) {
  const verificationUrl = `${process.env.APP_BASE_URL}/email-verification?token=${verificationToken}`;
  
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">SYSTEM VERIFICATION</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Welcome to e-Blood!</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Thank you for registering with our blood donation and management system. We're excited to have you join our community of life-savers.
      </p>
      
      <!-- Status Callout Box -->
      <div style="background: #ecfdf5; border: 1px solid #86efac; border-radius: 8px; padding: 14px 16px; margin: 24px 0;">
        <p style="color: #15803d; font-size: 13px; font-weight: 600; margin: 0;">
          ✅ Email verification required to activate your account
        </p>
      </div>
      
      <!-- Verify Email Button -->
      <a href="${verificationUrl}" style="background: #c8102e; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: 600; margin: 20px 0;">Verify Email Address</a>
      
      <!-- Expiry Note -->
      <p style="color: #6b7280; font-size: 13px; margin: 20px 0;">
        This link will expire in 24 hours.
      </p>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Welcome to e-Blood!
    Dear ${name},
    
    Thank you for registering with our blood donation and management system. We're excited to have you join our community of life-savers.
    
    To complete your registration, please verify your email address:
    ${verificationUrl}
    
    This link will expire in 24 hours.
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Welcome to e-Blood - Email Verification Required', html, text });
}

/**
 * Email verification success email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @returns {Promise<Object>}
 */
async function sendVerificationSuccess(to, name) {
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">ACCOUNT ACTIVATED</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Email Verified!</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Your email address has been successfully verified. You now have full access to the e-Blood system.
      </p>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Email Verified!
    Dear ${name},
    
    Your email address has been successfully verified. You now have full access to the e-Blood system.
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Email Verified - e-Blood', html, text });
}

/**
 * Password reset email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {string} resetToken - password reset token
 * @returns {Promise<Object>}
 */
async function sendPasswordReset(to, name, resetToken) {
  const resetUrl = `${process.env.APP_BASE_URL}/password-reset?token=${resetToken}`;
  
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">PASSWORD RESET</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Reset Your Password</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        We received a request to reset your password. Click the button below to create a new password.
      </p>
      
      <!-- Reset Button -->
      <a href="${resetUrl}" style="background: #c8102e; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: 600; margin: 24px 0;">Reset Password</a>
      
      <!-- Expiry Note -->
      <p style="color: #6b7280; font-size: 13px;">
        This link will expire in 1 hour.
      </p>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Password Reset
    Dear ${name},
    
    We received a request to reset your password. Click the link below to create a new password:
    ${resetUrl}
    
    This link will expire in 1 hour.
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Password Reset - e-Blood', html, text });
}

/**
 * Account approval email (for hospitals/NGOs) - modern card style
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {string} status - APPROVED or REJECTED
 * @param {string} reason - rejection reason (if applicable)
 * @returns {Promise<Object>}
 */
async function sendAccountStatus(to, name, status, reason) {
  const statusText = status === 'APPROVED' ? 'approved' : 'rejected';
  const actionText = status === 'APPROVED' ? 'log in to the dashboard' : 'correct and resubmit their application';
  
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">ACCOUNT STATUS</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Account ${statusText.charAt(0).toUpperCase() + statusText.slice(1)}</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Your account status has been updated to <strong>${statusText}</strong>.
      </p>
      
      ${reason ? `<p style="color: #374151; font-size: 15px; margin: 16px 0 0 0;"><strong>Reason:</strong> ${reason}</p>` : ''}
      
      <!-- Status Callout Box -->
      <div style="background: #ecfdf5; border: 1px solid #86efac; border-radius: 8px; padding: 14px 16px; margin: 24px 0;">
        <p style="color: #15803d; font-size: 13px; font-weight: 600; margin: 0;">
          ${status === 'APPROVED' ? 'Your account is now active' : 'Please review and resubmit your application'}
        </p>
      </div>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Account ${statusText.charAt(0).toUpperCase() + statusText.slice(1)}
    Dear ${name},
    
    Your account status has been updated to ${statusText}.
    
    ${reason ? `Reason: ${reason}` : ''}
    
    ${status === 'APPROVED' ? 'Your account is now active' : 'Please review and resubmit your application'}
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: `Account ${statusText} - e-Blood`, html, text });
}

/**
 * Donation invitation email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - donor name
 * @param {Object} invitation - invitation details
 * @returns {Promise<Object>}
 */
async function sendDonationInvitation(to, name, invitation) {
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">DONATION INVITE</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Blood Donation Invitation</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        You are invited to donate blood! Please review the details below.
      </p>
      
      <!-- Invitation Details -->
      <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background: #f9fafb; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <tr>
          <td style="color: #374151; font-size: 14px; line-height: 1.6;">
            <p><strong>Blood Group:</strong> ${invitation.blood_group}</p>
            <p><strong>Component:</strong> ${invitation.component}</p>
            <p><strong>Units:</strong> ${invitation.units}</p>
            <p><strong>Hospital:</strong> ${invitation.hospital_name}</p>
            <p><strong>Location:</strong> ${invitation.location}</p>
            <p><strong>Urgency:</strong> ${invitation.urgency}</p>
          </td>
        </tr>
      </table>
      
      <!-- Response Options -->
      <p style="color: #374151; font-size: 15px; margin: 24px 0 0 0;">
        Please respond within <strong>${invitation.response_deadline}</strong>:
      </p>
      <ul style="color: #374151; font-size: 15px; line-height: 1.6; margin: 16px 0 0 20px;">
        <li style="list-style: none;">Accept: Secure link to schedule donation</li>
        <li style="list-style: none;">Decline: No further invitations for this request</li>
      </ul>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Blood Donation Invitation
    Dear ${name},
    
    You are invited to donate blood! Please review the details below:
    
    Blood Group: ${invitation.blood_group}
    Component: ${invitation.component}
    Units: ${invitation.units}
    Hospital: ${invitation.hospital_name}
    Location: ${invitation.location}
    Urgency: ${invitation.urgency}
    
    Please respond within ${invitation.response_deadline}:
    Accept: Secure link to schedule donation
    Decline: No further invitations for this request
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Blood Donation Invitation - e-Blood', html, text });
}

/**
 * Donation confirmation email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - donor name
 * @param {Object} details - donation details
 * @returns {Promise<Object>}
 */
async function sendDonationCompleted(to, name, details) {
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">DONATION COMPLETED</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Thank You for Donating!</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Thank you for donating blood! Your donation has been completed successfully.
      </p>
      
      <!-- Donation Details -->
      <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background: #f9fafb; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <tr>
          <td style="color: #374151; font-size: 14px; line-height: 1.6;">
            <p><strong>Group:</strong> ${details.blood_group}</p>
            <p><strong>Component:</strong> ${details.component}</p>
            <p><strong>Units:</strong> ${details.units}</p>
            <p><strong>Date:</strong> ${details.date}</p>
            <p><strong>Organization:</strong> ${details.organization}</p>
          </td>
        </tr>
      </table>
      
      <!-- Certificate Info -->
      <p style="color: #6b7280; font-size: 13px; margin: 24px 0;">
        A PDF certificate will be generated and emailed to you.
      </p>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Donation Completed
    Dear ${name},
    
    Thank you for donating blood! Your donation has been completed successfully.
    
    Details:
    Group: ${details.blood_group}
    Component: ${details.component}
    Units: ${details.units}
    Date: ${details.date}
    Organization: ${details.organization}
    
    A PDF certificate will be generated and emailed to you.
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Donation Completed - e-Blood', html, text });
}

/**
 * Certificate email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - donor name
 * @param {Object} certificate - certificate details
 * @returns {Promise<Object>}
 */
async function sendCertificateEmail(to, name, certificate) {
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">CERTIFICATE READY</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Your Donation Certificate</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Your donation certificate is ready! Please find the details below.
      </p>
      
      <!-- Certificate Details -->
      <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background: #f9fafb; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <tr>
          <td style="color: #374151; font-size: 14px; line-height: 1.6;">
            <p><strong>Certificate ID:</strong> ${certificate.certificate_id}</p>
            <p><strong>Verification Code:</strong> ${certificate.verification_code}</p>
            <p><strong>Date:</strong> ${certificate.date}</p>
            <p><strong>Organization:</strong> ${certificate.organization}</p>
          </td>
        </tr>
      </table>
      
      <!-- Medical Disclaimer -->
      <p style="color: #9ca3af; font-size: 11px; margin: 24px 0;">
        This explanation is for information only and does not replace professional medical advice.
      </p>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Donation Certificate
    Dear ${name},
    
    Your donation certificate is ready! Please find the details below.
    
    Certificate ID: ${certificate.certificate_id}
    Verification Code: ${certificate.verification_code}
    Date: ${certificate.date}
    Organization: ${certificate.organization}
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Donation Certificate - e-Blood', html, text });
}

/**
 * Event reminder email - modern card style
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {Object} event - event details
 * @returns {Promise<Object>}
 */
async function sendEventReminder(to, name, event) {
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">EVENT REMINDER</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Upcoming Event Reminder</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        This is a reminder about the upcoming event.
      </p>
      
      <!-- Event Details -->
      <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background: #f9fafb; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <tr>
          <td style="color: #374151; font-size: 14px; line-height: 1.6;">
            <p><strong>Event:</strong> ${event.title}</p>
            <p><strong>Date:</strong> ${event.date}</p>
            <p><strong>Venue:</strong> ${event.venue}</p>
            <p><strong>Time:</strong> ${event.start_time} - ${event.end_time}</p>
          </td>
        </tr>
      </table>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Event Reminder
    Dear ${name},
    
    This is a reminder about the upcoming event:
    
    Event: ${event.title}
    Date: ${event.date}
    Venue: ${event.venue}
    Time: ${event.start_time} - ${event.end_time}
    
    Best regards,
    e-Blood Team
  `;
  
  return sendEmail({ to, subject: 'Event Reminder - e-Blood', html, text });
}

/**
 * Low stock alert email (for blood banks/hospitals) - modern card style
 * @param {string} to - recipient email
 * @param {string} name - user name
 * @param {Object} alert - stock alert details
 * @returns {Promise<Object>}
 */
async function sendLowStockAlert(to, name, alert) {
  const html = `
    <div style="padding: 32px;">
      <!-- Eyebrow Label -->
      <p style="color: #c8102e; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 24px; display: block;">LOW STOCK ALERT</p>
      
      <!-- Main Heading -->
      <h1 style="color: #111827; font-size: 22px; font-weight: 700; margin: 8px 0 20px;">Urgent: Blood Stock Running Low</h1>
      
      <!-- Body Copy with Personalized Greeting -->
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Dear ${name},
      </p>
      <p style="color: #374151; font-size: 15px; line-height: 1.6;">
        Warning: Blood stock is running low. Please restock as soon as possible.
      </p>
      
      <!-- Stock Details -->
      <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background: #f9fafb; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <tr>
          <td style="color: #374151; font-size: 14px; line-height: 1.6;">
            <p><strong>Group:</strong> ${alert.component_group}</p>
            <p><strong>Component:</strong> ${alert.component_type}</p>
            <p><strong>Available:</strong> ${alert.available_quantity} units</p>
            ${alert.critical_level ? `<p><strong>Critical Level:</strong> Yes</p>` : ''}
          </td>
        </tr>
      </table>
      
      <!-- Sign-off -->
      <p style="color: #374151; margin: 24px 0 0 0;">
        Sincerely,<br/>
        <span style="color: #111827; font-weight: 600;">e-Blood Team</span>
      </p>
    </div>
  `;
  
  const text = `
    Low Stock Alert
    Dear ${name},
    
    Warning: Blood stock is running low.
    
    Group: ${alert.component_group}
    Component: ${alert.component_type}
    Available: ${alert.available_quantity} units
    Critical Level: ${alert.critical_level ? 'Yes' : 'No'}
    
    Best regards,
    e-Blood Team
  `;
  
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