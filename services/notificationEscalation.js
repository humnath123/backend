const pool = require('../Database/pg.js').getPool();
const email = require('./email');

/**
 * Smart Notification Escalation Service
 * Handles escalating notifications to compatible blood groups when insufficient donors respond
 */

// Blood group compatibility for escalation
const ESCALATION_COMPATIBILITY = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']
};

function getEscalationGroups(requestBloodGroup, currentGroupIndex = 0) {
  const allCompatible = ESCALATION_COMPATIBILITY[requestBloodGroup] || [requestBloodGroup];
  // Return groups in order of preference (exact match first, then compatible)
  return allCompatible.slice(currentGroupIndex);
}

async function checkResponseRate(requestId, bloodGroup, notifiedDonorIds) {
  // Check how many notified donors have responded
  const notifiedCount = notifiedDonorIds.length;
  
  if (notifiedCount === 0) return { responseRate: 0, respondedCount: 0 };

  const respondedRes = await pool.query(
    `SELECT COUNT(*)::int as count FROM donor_matches 
     WHERE request_id = $1 AND user_id = ANY($2) AND responded = 1`,
    [requestId, notifiedDonorIds]
  );
  
  const respondedCount = parseInt(respondedRes.rows[0].count);
  const responseRate = (respondedCount / notifiedCount) * 100;
  
  return { responseRate, respondedCount, notifiedCount };
}

async function escalateNotifications(requestId) {
  try {
    // Get request details
    const requestRes = await pool.query(
      `SELECT br.*, h.name as hospital_name, h.address as hospital_address,
              h.latitude, h.longitude
       FROM blood_requests br
       JOIN hospitals h ON h.id = br.hospital_id
       WHERE br.request_id = $1 AND br.status IN ('SEARCHING_DONORS', 'APPROVED')`,
      [requestId]
    );

    if (!requestRes.rows.length) {
      return { escalated: false, reason: 'Request not found or not in searchable status' };
    }

    const request = requestRes.rows[0];
    const bloodGroup = request.blood_group;
    
    // Get already notified donors
    const notifiedRes = await pool.query(
      `SELECT user_id FROM donor_matches WHERE request_id = $1 AND invitation_sent = 1`,
      [requestId]
    );
    
    const notifiedDonorIds = notifiedRes.rows.map(r => r.user_id);
    
    // Check response rate
    const { responseRate, respondedCount } = await checkResponseRate(requestId, bloodGroup, notifiedDonorIds);
    
    // If response rate is good (>30%), don't escalate
    if (responseRate >= 30 && respondedCount >= 3) {
      return { escalated: false, reason: 'Sufficient response rate', responseRate, respondedCount };
    }

    // Determine escalation level
    const escalationGroups = getEscalationGroups(bloodGroup);
    let currentGroupIndex = 0;
    
    // Find which groups have already been notified
    if (notifiedDonorIds.length > 0) {
      const notifiedGroupsRes = await pool.query(
        `SELECT DISTINCT u.blood_group FROM users u WHERE u.user_id = ANY($1)`,
        [notifiedDonorIds]
      );
      const notifiedGroups = notifiedGroupsRes.rows.map(r => r.blood_group);
      
      // Find the highest escalation level already used
      for (let i = 0; i < escalationGroups.length; i++) {
        if (notifiedGroups.includes(escalationGroups[i])) {
          currentGroupIndex = i;
        }
      }
    }

    // Move to next escalation group
    const nextGroupIndex = currentGroupIndex + 1;
    if (nextGroupIndex >= escalationGroups.length) {
      return { escalated: false, reason: 'All compatible groups already notified', responseRate };
    }

    const nextGroup = escalationGroups[nextGroupIndex];
    
    // Find new donors in the next compatible group
    const newDonorsRes = await pool.query(
      `SELECT u.user_id, u.full_name, u.email, u.mobile, u.blood_group, u.gps_lat, u.gps_lng,
              dp.total_donations, dp.next_eligible_date, dp.health_screening_status
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       WHERE u.role_id = 2
         AND u.available_to_donate = 1
         AND u.gps_lat IS NOT NULL
         AND u.gps_lng IS NOT NULL
         AND u.blood_group = $1
         AND u.user_id != ALL($2)
         AND (dp.next_eligible_date IS NULL OR dp.next_eligible_date <= CURRENT_DATE)
         AND (dp.health_screening_status IS NULL OR dp.health_screening_status = 'CLEARED')
       ORDER BY 
         (6371 * acos(
           cos(radians($3)) * cos(radians(u.gps_lat)) * cos(radians(u.gps_lng) - radians($4)) +
           sin(radians($3)) * sin(radians(u.gps_lat))
         )) ASC
       LIMIT 30`,
      [nextGroup, notifiedDonorIds, request.latitude || request.location_latitude, request.longitude || request.location_longitude]
    );

    if (newDonorsRes.rows.length === 0) {
      // Try next escalation level recursively
      return escalateNotifications(requestId); // Will continue to next group
    }

    // Create matches and send notifications
    const results = [];
    for (const donor of newDonorsRes.rows) {
      const matchRes = await pool.query(
        `INSERT INTO donor_matches (request_id, user_id, component, units, hospital, location, urgency, status, invitation_sent, responded, declined)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'SEARCHING_DONORS', 1, 0, 0)
         RETURNING match_id`,
        [requestId, donor.user_id, request.component, request.units_requested, request.hospital_name, request.hospital_address, request.priority]
      );

      const matchId = matchRes.rows[0].match_id;

      // Send escalation email
      await email.enqueue({
        to: donor.email,
        template: 'event',
        essential: true,
        dedupeKey: `escalation:${matchId}:${donor.user_id}`,
        data: {
          type: 'ESCALATION_MATCH',
          color: '#ef6c00',
          label: 'URGENT: EXPANDED SEARCH',
          subject: `🔄 Urgent: ${bloodGroup} ${request.component} needed - expanded search to ${nextGroup} donors`,
          userName: donor.full_name,
          eventName: `${bloodGroup} ${request.component} - ${request.units_requested} units (compatible: ${nextGroup})`,
          organizer: request.hospital_name,
          dayDate: new Date(request.required_date).toLocaleDateString(),
          time: new Date(request.required_date).toLocaleTimeString(),
          venue: request.hospital_address,
          viewLink: `${process.env.APP_BASE_URL}/matches/${matchId}`,
          mapLink: `https://maps.google.com/?q=${request.latitude},${request.longitude}`,
          escalation: true,
          originalBloodGroup: bloodGroup,
          donorBloodGroup: nextGroup,
          unitsNeeded: request.units_requested,
          patientName: request.patient_name,
          contact: request.contact,
          note: `This request was originally for ${bloodGroup} donors. Since not enough ${bloodGroup} donors responded, we're now reaching out to compatible ${nextGroup} donors.`
        }
      }).catch(() => {});

      // In-app notification
      await pool.query(
        `INSERT INTO notifications (user_id, type, title, body, priority, data)
         VALUES ($1, 'DONOR_INVITE', $2, $3, 'HIGH', $4)`,
        [donor.user_id, `Expanded Search: ${bloodGroup} ${request.component} needed`,
         `Urgent: Not enough ${bloodGroup} donors responded. As a compatible ${nextGroup} donor, you're needed at ${request.hospital_name}`,
         JSON.stringify({ matchId, requestId, bloodGroup, donorBloodGroup: nextGroup, component: request.component, hospitalId: request.hospital_id, escalation: true, escalationLevel: nextGroupIndex + 1 })]
      ).catch(() => {});

      results.push({ donorId: donor.user_id, bloodGroup: nextGroup, matchId });
    }

    // Log escalation
    await pool.query(
      `INSERT INTO audit_logs (action, entity_type, entity_id, changed_by, new_values, severity)
       VALUES ('NOTIFICATION_ESCALATION', 'blood_request', $1, $2, $3, 'INFO')`,
      [requestId, request.created_by, JSON.stringify({ 
        escalationLevel: nextGroupIndex + 1,
        newGroup: nextGroup,
        previousResponseRate: responseRate,
        donorsNotified: results.length
      })]
    ).catch(() => {});

    return { 
      escalated: true, 
      escalationLevel: nextGroupIndex + 1,
      newGroup: nextGroup,
      donorsNotified: results.length,
      previousResponseRate: responseRate,
      results 
    };
  } catch (err) {
    console.error('Escalation error:', err);
    return { escalated: false, reason: 'Error during escalation', error: err.message };
  }
}

// Scheduled job to check and escalate pending requests
async function runEscalationCheck() {
  try {
    // Find requests in SEARCHING_DONORS for more than 30 minutes with low response
    const requestsRes = await pool.query(
      `SELECT br.request_id FROM blood_requests br
       WHERE br.status = 'SEARCHING_DONORS'
         AND br.created_at < NOW() - INTERVAL '30 minutes'
         AND br.priority IN ('EMERGENCY', 'NORMAL')
       LIMIT 50`
    );

    const results = [];
    for (const req of requestsRes.rows) {
      const result = await escalateNotifications(req.request_id);
      results.push({ requestId: req.request_id, ...result });
    }

    return results;
  } catch (err) {
    console.error('Escalation check error:', err);
    return [];
  }
}

// Send notification respecting user preferences and quiet hours
async function sendNotificationWithPreferences(userId, notification) {
  try {
    // Get user preferences
    const prefsRes = await pool.query(
      'SELECT * FROM notification_preferences WHERE user_id = $1',
      [userId]
    );
    
    const prefs = prefsRes.rows[0] || {};
    const now = new Date();
    const userTimezone = prefs.timezone || 'Asia/Kathmandu';
    
    // Check quiet hours
    if (prefs.quiet_hours_start && prefs.quiet_hours_end) {
      const userHour = new Date(now.toLocaleString('en-US', { timeZone: userTimezone })).getHours();
      const startHour = parseInt(prefs.quiet_hours_start.split(':')[0]);
      const endHour = parseInt(prefs.quiet_hours_end.split(':')[0]);
      
      if ((startHour > endHour && (userHour >= startHour || userHour < endHour)) ||
          (startHour < endHour && userHour >= startHour && userHour < endHour)) {
        // In quiet hours - delay unless URGENT
        if (notification.priority !== 'URGENT') {
          return { sent: false, reason: 'Quiet hours', delayed: true };
        }
      }
    }

    // Check notification type preferences
    const typePrefs = {
      'BLOOD_REQUEST': prefs.blood_request_alerts,
      'DONOR_INVITE': prefs.donor_invite_alerts,
      'DONATION_REMINDER': prefs.donation_reminders,
      'CAMP_REGISTRATION': prefs.camp_reminders,
      'DELIVERY_UPDATE': prefs.delivery_updates,
      'CERTIFICATE_ISSUED': prefs.certificate_alerts,
      'REWARD_EARNED': prefs.reward_alerts,
      'ACCOUNT_SECURITY': prefs.security_alerts,
      'ORG_APPROVAL': prefs.org_updates,
      'INVENTORY_ALERT': prefs.inventory_alerts,
      'AI_RESPONSE': prefs.ai_responses
    };

    if (typePrefs[notification.type] === 0) {
      return { sent: false, reason: 'User disabled this notification type' };
    }

    // Send via preferred channels
    const channels = [];
    if (prefs.push_enabled) channels.push('PUSH');
    if (prefs.email_enabled) channels.push('EMAIL');
    if (prefs.sms_enabled) channels.push('SMS');

    // Create notification record
    await pool.query(
      `INSERT INTO notifications (user_id, type, title, body, priority, data, sent_via)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, notification.type, notification.title, notification.body, notification.priority || 'NORMAL', 
       JSON.stringify(notification.data || {}), channels]
    );

    // Send email if enabled
    if (channels.includes('EMAIL') && notification.emailTemplate) {
      const userRes = await pool.query('SELECT email, full_name FROM users WHERE user_id = $1', [userId]);
      if (userRes.rows.length) {
        await email.enqueue({
          to: userRes.rows[0].email,
          template: notification.emailTemplate,
          essential: notification.priority === 'URGENT',
          data: { ...notification.data, userName: userRes.rows[0].full_name }
        }).catch(() => {});
      }
    }

    return { sent: true, channels };
  } catch (err) {
    console.error('Send notification with preferences error:', err);
    return { sent: false, reason: 'Error', error: err.message };
  }
}

module.exports = {
  escalateNotifications,
  runEscalationCheck,
  sendNotificationWithPreferences,
  getEscalationGroups
};