const express = require('express');
const router = express.Router();
const { query, validationResult } = require('express-validator');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');

const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', details: errors.array() });
  next();
};

router.use(auth);
router.use(checkRole(['ADMIN']));

// @route   GET /api/admin/analytics/overview
// @desc    Comprehensive analytics overview with trends
// @access  Private (ADMIN only)
router.get('/overview', async (req, res) => {
  try {
    const fromDate = req.query.from_date || new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const toDate = req.query.to_date || new Date().toISOString().split('T')[0];

    // User growth trend (daily)
    const userGrowth = await pool.query(
      `SELECT DATE(created_at) as date, COUNT(*)::int as count
       FROM users
       WHERE created_at >= $1 AND created_at <= $2
       GROUP BY DATE(created_at)
       ORDER BY date ASC`,
      [fromDate, toDate]
    );

    // Donation trend (daily)
    const donationTrend = await pool.query(
`SELECT DATE(collection_date) as date, COUNT(*)::int as count, SUM(units_donated)::float as units
        FROM donations
        WHERE collection_date >= $1 AND collection_date <= $2 AND status = 'COMPLETED'
        GROUP BY DATE(collection_date)
        ORDER BY date ASC`,
      [fromDate, toDate]
    );

    // Blood request trend (daily)
    const requestTrend = await pool.query(
      `SELECT DATE(created_at) as date, COUNT(*)::int as count
       FROM blood_requests
       WHERE created_at >= $1 AND created_at <= $2
       GROUP BY DATE(created_at)
       ORDER BY date ASC`,
      [fromDate, toDate]
    );

    // Blood group distribution (donations)
    const bloodGroupDist = await pool.query(
`SELECT blood_group, COUNT(*)::int as count, SUM(units_donated)::float as units
        FROM donations
        WHERE collection_date >= $1 AND collection_date <= $2 AND status = 'COMPLETED'
        GROUP BY blood_group
        ORDER BY count DESC`,
      [fromDate, toDate]
    );

    // Component distribution
    const componentDist = await pool.query(
`SELECT component, COUNT(*)::int as count, SUM(units_donated)::float as units
        FROM donations
        WHERE collection_date >= $1 AND collection_date <= $2 AND status = 'COMPLETED'
        GROUP BY component
        ORDER BY count DESC`,
      [fromDate, toDate]
    );

    // Geographic distribution (by province)
    const geoDist = await pool.query(
`SELECT p.name as province, COUNT(DISTINCT d.donation_id)::int as donations, SUM(d.units_donated)::float as units
        FROM donations d
        JOIN users u ON u.user_id = d.donor_user_id
        JOIN districts di ON di.id = u.district_id
        JOIN provinces p ON p.id = di.province_id
        WHERE d.collection_date >= $1 AND d.collection_date <= $2 AND d.status = 'COMPLETED'
        GROUP BY p.name
        ORDER BY donations DESC`,
      [fromDate, toDate]
    );

    // Hospital performance
    const hospitalPerf = await pool.query(
      `SELECT h.id, h.name, h.district,
        COUNT(DISTINCT d.donation_id)::int as donations,
        SUM(d.units_donated)::float as units,
        COUNT(DISTINCT d.donor_user_id)::int as unique_donors
       FROM donations d
       JOIN hospitals h ON h.id = d.hospital_id
       WHERE d.collection_date >= $1 AND d.collection_date <= $2 AND d.status = 'COMPLETED'
       GROUP BY h.id, h.name, h.district
       ORDER BY donations DESC
       LIMIT 20`,
      [fromDate, toDate]
    );

    // Request fulfillment rate
    const fulfillment = await pool.query(
      `SELECT 
        status, COUNT(*)::int as count
       FROM blood_requests
       WHERE created_at >= $1 AND created_at <= $2
       GROUP BY status`,
      [fromDate, toDate]
    );

    // Camp statistics
    const campStats = await pool.query(
      `SELECT 
        status, COUNT(*)::int as count
       FROM donation_camps
       WHERE camp_date >= $1 AND camp_date <= $2
       GROUP BY status`,
      [fromDate, toDate]
    );

    // Monthly summary for last 12 months
    const monthlySummary = await pool.query(
      `SELECT 
        TO_CHAR(collection_date, 'YYYY-MM') as month,
        COUNT(*)::int as donations,
        SUM(units_donated)::float as units,
        COUNT(DISTINCT donor_user_id)::int as unique_donors
       FROM donations
       WHERE collection_date >= CURRENT_DATE - INTERVAL '12 months' AND status = 'COMPLETED'
       GROUP BY TO_CHAR(collection_date, 'YYYY-MM')
       ORDER BY month ASC`
    );

    res.json({
      status: 'success', code: 200,
      data: {
        dateRange: { from: fromDate, to: toDate },
        trends: {
          userGrowth: userGrowth.rows,
          donations: donationTrend.rows,
          requests: requestTrend.rows
        },
        distributions: {
          bloodGroups: bloodGroupDist.rows,
          components: componentDist.rows,
          geography: geoDist.rows
        },
        hospitalPerformance: hospitalPerf.rows,
        fulfillment: fulfillment.rows.reduce((acc, r) => { acc[r.status] = parseInt(r.count); return acc; }, {}),
        camps: campStats.rows.reduce((acc, r) => { acc[r.status] = parseInt(r.count); return acc; }, {}),
        monthlySummary: monthlySummary.rows
      },
      message: 'Analytics overview retrieved'
    });
  } catch (e) { console.error('analytics overview:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/analytics/blood-inventory
// @desc    Blood inventory analytics across blood banks
// @access  Private (ADMIN only)
router.get('/blood-inventory', async (req, res) => {
  try {
    // Current inventory levels
    const inventory = await pool.query(
      `SELECT 
        bb.id as blood_bank_id, bb.name, bb.district,
        bi.blood_group, bi.component, bi.units_available, bi.last_updated,
        bi.min_threshold, bi.max_capacity
       FROM blood_inventory bi
       JOIN blood_banks bb ON bb.id = bi.blood_bank_id
       WHERE bi.units_available > 0
       ORDER BY bb.name, bi.blood_group, bi.component`
    );

    // Low stock alerts
    const lowStock = await pool.query(
      `SELECT 
        bb.id as blood_bank_id, bb.name, bb.district, bb.province,
        bi.blood_group, bi.component, bi.units_available, bi.min_threshold,
        (bi.min_threshold - bi.units_available) as shortage
       FROM blood_inventory bi
       JOIN blood_banks bb ON bb.id = bi.blood_bank_id
       WHERE bi.units_available <= bi.min_threshold
       ORDER BY shortage DESC`
    );

    // Expired/expiring units
    const expiring = await pool.query(
      `SELECT 
        bb.id as blood_bank_id, bb.name,
        bi.blood_group, bi.component, bi.units_available,
        bi.expiry_date, 
        (bi.expiry_date - CURRENT_DATE) as days_until_expiry
       FROM blood_inventory bi
       JOIN blood_banks bb ON bb.id = bi.blood_bank_id
       WHERE bi.expiry_date IS NOT NULL 
         AND bi.expiry_date <= CURRENT_DATE + INTERVAL '30 days'
         AND bi.units_available > 0
       ORDER BY bi.expiry_date ASC`
    );

    // Inventory trend (last 30 days)
    const inventoryTrend = await pool.query(
      `SELECT 
        DATE(created_at) as date,
        blood_group, component,
        SUM(units_available)::int as total_units
       FROM blood_inventory
       WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'
       GROUP BY DATE(created_at), blood_group, component
       ORDER BY date ASC, blood_group, component`
    );

    res.json({
      status: 'success', code: 200,
      data: {
        current: inventory.rows,
        lowStock: lowStock.rows,
        expiring: expiring.rows,
        trend: inventoryTrend.rows,
        generatedAt: new Date().toISOString()
      },
      message: 'Blood inventory analytics retrieved'
    });
  } catch (e) { console.error('blood inventory:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/analytics/donor-retention
// @desc    Donor retention and engagement analytics
// @access  Private (ADMIN only)
router.get('/donor-retention', async (req, res) => {
  try {
    const months = parseInt(req.query.months) || 12;

    // First-time vs repeat donors
    const donorTypes = await pool.query(
      `WITH donor_counts AS (
        SELECT donor_user_id, COUNT(*) as donation_count
        FROM donations
        WHERE status = 'COMPLETED'
          AND collection_date >= CURRENT_DATE - INTERVAL '${months} months'
        GROUP BY donor_user_id
      )
      SELECT 
        CASE WHEN donation_count = 1 THEN 'First-time' ELSE 'Repeat' END as type,
        COUNT(*)::int as count
      FROM donor_counts
      GROUP BY CASE WHEN donation_count = 1 THEN 'First-time' ELSE 'Repeat' END`
    );

    // Retention by blood group
    const retentionByBG = await pool.query(
      `WITH donor_dates AS (
        SELECT donor_user_id, blood_group, 
          MIN(collection_date) as first_donation,
          MAX(collection_date) as last_donation,
          COUNT(*) as total_donations
        FROM donations
        WHERE status = 'COMPLETED'
          AND collection_date >= CURRENT_DATE - INTERVAL '${months} months'
        GROUP BY donor_user_id, blood_group
      )
      SELECT 
        blood_group,
        COUNT(*)::int as total_donors,
        SUM(CASE WHEN total_donations > 1 THEN 1 ELSE 0 END)::int as repeat_donors,
        ROUND(100.0 * SUM(CASE WHEN total_donations > 1 THEN 1 ELSE 0 END) / COUNT(*), 1) as retention_rate
      FROM donor_dates
      GROUP BY blood_group
      ORDER BY total_donors DESC`
    );

    // Donation frequency distribution
    const frequency = await pool.query(
      `WITH donor_counts AS (
        SELECT donor_user_id, COUNT(*) as donations
        FROM donations
        WHERE status = 'COMPLETED'
          AND collection_date >= CURRENT_DATE - INTERVAL '${months} months'
        GROUP BY donor_user_id
      )
      SELECT 
        CASE 
          WHEN donations = 1 THEN '1'
          WHEN donations = 2 THEN '2'
          WHEN donations = 3 THEN '3'
          WHEN donations BETWEEN 4 AND 6 THEN '4-6'
          WHEN donations BETWEEN 7 AND 12 THEN '7-12'
          ELSE '12+'
        END as frequency_bucket,
        COUNT(*)::int as donor_count
      FROM donor_counts
      GROUP BY frequency_bucket
      ORDER BY 
        CASE frequency_bucket 
          WHEN '1' THEN 1 WHEN '2' THEN 2 WHEN '3' THEN 3 
          WHEN '4-6' THEN 4 WHEN '7-12' THEN 5 ELSE 6 END`
    );

    // Eligible but inactive donors
    const eligibleInactive = await pool.query(
      `SELECT 
        u.user_id, u.full_name, u.email, u.mobile, u.blood_group,
        u.district_id, u.last_donation_date,
        CURRENT_DATE - u.last_donation_date as days_since_donation
       FROM users u
       WHERE u.role = 'CUSTOMER'
         AND u.available_to_donate = true
         AND u.last_donation_date IS NOT NULL
         AND u.last_donation_date <= CURRENT_DATE - INTERVAL '90 days'
         AND u.last_donation_date >= CURRENT_DATE - INTERVAL '2 years'
       ORDER BY u.last_donation_date ASC
       LIMIT 1000`
    );

    res.json({
      status: 'success', code: 200,
      data: {
        donorTypes: donorTypes.rows,
        retentionByBloodGroup: retentionByBG.rows,
        frequencyDistribution: frequency.rows,
        eligibleInactive: eligibleInactive.rows.slice(0, 100),
        totalEligibleInactive: eligibleInactive.rows.length
      },
      message: 'Donor retention analytics retrieved'
    });
  } catch (e) { console.error('donor retention:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/analytics/request-fulfillment
// @desc    Blood request fulfillment analytics
// @access  Private (ADMIN only)
router.get('/request-fulfillment', async (req, res) => {
  try {
    const fromDate = req.query.from_date || new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const toDate = req.query.to_date || new Date().toISOString().split('T')[0];

    // Overall fulfillment stats
    const overall = await pool.query(
      `SELECT 
        COUNT(*)::int as total_requests,
        COUNT(*) FILTER (WHERE status = 'FULFILLED')::int as fulfilled,
        COUNT(*) FILTER (WHERE status IN ('PENDING', 'PARTIAL'))::int as pending,
        COUNT(*) FILTER (WHERE status = 'EXPIRED')::int as expired,
        COUNT(*) FILTER (WHERE status = 'CANCELLED')::int as cancelled,
        ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'FULFILLED') / COUNT(*), 1) as fulfillment_rate
       FROM blood_requests
       WHERE created_at >= $1 AND created_at <= $2`,
      [fromDate, toDate]
    );

    // By blood group
    const byBloodGroup = await pool.query(
      `SELECT 
        blood_group,
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE status = 'FULFILLED')::int as fulfilled,
        ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'FULFILLED') / COUNT(*), 1) as rate
       FROM blood_requests
       WHERE created_at >= $1 AND created_at <= $2
       GROUP BY blood_group
       ORDER BY total DESC`,
      [fromDate, toDate]
    );

    // By component
    const byComponent = await pool.query(
      `SELECT 
        component,
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE status = 'FULFILLED')::int as fulfilled,
        ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'FULFILLED') / COUNT(*), 1) as rate
       FROM blood_requests
       WHERE created_at >= $1 AND created_at <= $2
       GROUP BY component
       ORDER BY total DESC`,
      [fromDate, toDate]
    );

    // By urgency
    const byUrgency = await pool.query(
      `SELECT 
        priority as urgency,
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE status = 'FULFILLED')::int as fulfilled,
        ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'FULFILLED') / COUNT(*), 1) as rate
       FROM blood_requests
       WHERE created_at >= $1 AND created_at <= $2
       GROUP BY priority
       ORDER BY CASE priority WHEN 'EMERGENCY' THEN 1 WHEN 'URGENT' THEN 2 ELSE 3 END`,
      [fromDate, toDate]
    );

    // Time to fulfill
    const timeToFulfill = await pool.query(
      `SELECT 
        AVG(EXTRACT(EPOCH FROM (updated_at - created_at))/3600)::float as avg_hours,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (updated_at - created_at))/3600) as median_hours,
        MAX(EXTRACT(EPOCH FROM (updated_at - created_at))/3600)::float as max_hours
       FROM blood_requests
       WHERE status = 'FULFILLED'
         AND created_at >= $1 AND created_at <= $2`,
      [fromDate, toDate]
    );

    // Top fulfilling hospitals
    const topHospitals = await pool.query(
      `SELECT 
        h.id, h.name, h.district,
        COUNT(DISTINCT br.request_id)::int as fulfilled_count,
        SUM(br.units_requested)::int as total_units
       FROM blood_requests br
       JOIN blood_request_assignments bra ON bra.request_id = br.request_id
       JOIN hospitals h ON h.id = bra.hospital_id
       WHERE br.status = 'FULFILLED'
         AND br.created_at >= $1 AND br.created_at <= $2
       GROUP BY h.id, h.name, h.district
       ORDER BY fulfilled_count DESC
       LIMIT 20`,
      [fromDate, toDate]
    );

    res.json({
      status: 'success', code: 200,
      data: {
        dateRange: { from: fromDate, to: toDate },
        overall: overall.rows[0],
        byBloodGroup: byBloodGroup.rows,
        byComponent: byComponent.rows,
        byUrgency: byUrgency.rows,
        timeToFulfill: timeToFulfill.rows[0],
        topHospitals: topHospitals.rows
      },
      message: 'Request fulfillment analytics retrieved'
    });
  } catch (e) { console.error('request fulfillment:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/analytics/export/csv
// @desc    Export analytics data as CSV
// @access  Private (ADMIN only)
router.get('/export/csv', [
  query('type').isIn(['donations', 'requests', 'users', 'camps', 'inventory', 'overview']).withMessage('Valid export type required'),
  query('from_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  query('to_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/)
], handleValidationErrors, async (req, res) => {
  try {
    const { type, from_date, to_date } = req.query;
    const fromDate = from_date || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const toDate = to_date || new Date().toISOString().split('T')[0];

    let query, params, filename, headers;

    switch (type) {
      case 'donations':
        query = `SELECT d.donation_id, d.donor_user_id as donor_id, u.full_name as donor_name, u.email, u.blood_group,
          d.hospital_id, h.name as hospital_name, d.blood_group, d.component, d.units_donated,
          d.collection_date as donation_date, d.status, d.created_at
         FROM donations d
         JOIN users u ON u.user_id = d.donor_user_id
         LEFT JOIN hospitals h ON h.id = d.hospital_id
         WHERE d.collection_date >= $1 AND d.collection_date <= $2
         ORDER BY d.collection_date DESC`;
        params = [fromDate, toDate];
        filename = `donations-${fromDate}-to-${toDate}.csv`;
        headers = ['Donation ID', 'Donor ID', 'Donor Name', 'Donor Email', 'Donor Blood Group', 'Hospital ID', 'Hospital Name', 'Blood Group', 'Component', 'Units', 'Donation Date', 'Status', 'Created At'];
        break;

      case 'requests':
        query = `SELECT br.request_id, br.patient_name, br.blood_group, br.component, br.units_requested,
          br.priority as urgency, br.status, br.hospital_id, h.name as hospital_name,
          br.created_at, br.updated_at, br.fulfilled_at
         FROM blood_requests br
         LEFT JOIN hospitals h ON h.id = br.hospital_id
         WHERE br.created_at >= $1 AND br.created_at <= $2
         ORDER BY br.created_at DESC`;
        params = [fromDate, toDate];
        filename = `requests-${fromDate}-to-${toDate}.csv`;
        headers = ['Request ID', 'Patient Name', 'Blood Group', 'Component', 'Units Requested', 'Urgency', 'Status', 'Hospital ID', 'Hospital Name', 'Created At', 'Updated At', 'Fulfilled At'];
        break;

      case 'users':
        query = `SELECT user_id, full_name, email, mobile, role, blood_group, district_id,
          available_to_donate, last_donation_date, created_at
         FROM users
         WHERE created_at >= $1 AND created_at <= $2
         ORDER BY created_at DESC`;
        params = [fromDate, toDate];
        filename = `users-${fromDate}-to-${toDate}.csv`;
        headers = ['User ID', 'Full Name', 'Email', 'Mobile', 'Role', 'Blood Group', 'District ID', 'Available to Donate', 'Last Donation', 'Created At'];
        break;

      case 'camps':
        query = `SELECT dc.camp_id, dc.title, dc.camp_date, dc.start_time, dc.end_time,
          dc.venue, dc.address, dc.status, dc.approval_status, dc.capacity,
          dc.organizer_id, u.full_name as organizer_name, dc.created_at
         FROM donation_camps dc
         LEFT JOIN users u ON u.user_id = dc.organizer_id
         WHERE dc.camp_date >= $1 AND dc.camp_date <= $2
         ORDER BY dc.camp_date DESC`;
        params = [fromDate, toDate];
        filename = `camps-${fromDate}-to-${toDate}.csv`;
        headers = ['Camp ID', 'Title', 'Camp Date', 'Start Time', 'End Time', 'Venue', 'Address', 'Status', 'Approval Status', 'Capacity', 'Organizer ID', 'Organizer Name', 'Created At'];
        break;

      case 'inventory':
        query = `SELECT bb.id as blood_bank_id, bb.name as blood_bank_name, bb.district,
          bi.blood_group, bi.component, bi.units_available, bi.min_threshold,
          bi.max_capacity, bi.expiry_date, bi.last_updated
         FROM blood_inventory bi
         JOIN blood_banks bb ON bb.id = bi.blood_bank_id
         WHERE bi.units_available > 0
         ORDER BY bb.name, bi.blood_group, bi.component`;
        params = [];
        filename = `inventory-${new Date().toISOString().split('T')[0]}.csv`;
        headers = ['Blood Bank ID', 'Blood Bank Name', 'District', 'Blood Group', 'Component', 'Units Available', 'Min Threshold', 'Max Capacity', 'Expiry Date', 'Last Updated'];
        break;

      case 'overview':
        // Combined overview export
        const donationsQ = `SELECT 'DONATION' as type, d.donation_id as id, d.collection_date as date, d.blood_group, d.component, d.units_donated as units, d.status, u.full_name as person, h.name as facility
         FROM donations d JOIN users u ON u.user_id = d.donor_user_id LEFT JOIN hospitals h ON h.id = d.hospital_id
         WHERE d.collection_date >= $1 AND d.collection_date <= $2`;
        const requestsQ = `SELECT 'REQUEST' as type, br.request_id as id, br.created_at as date, br.blood_group, br.component, br.units_requested as units, br.status, br.patient_name as person, h.name as facility
         FROM blood_requests br LEFT JOIN hospitals h ON h.id = br.hospital_id
         WHERE br.created_at >= $1 AND br.created_at <= $2`;
        query = `(${donationsQ}) UNION ALL (${requestsQ}) ORDER BY date DESC`;
        params = [fromDate, toDate];
        filename = `overview-${fromDate}-to-${toDate}.csv`;
        headers = ['Type', 'ID', 'Date', 'Blood Group', 'Component', 'Units', 'Status', 'Person', 'Facility'];
        break;

      default:
        return res.status(400).json({ status: 'error', code: 400, message: 'Invalid export type' });
    }

    const result = await pool.query(query, params);
    
    // Build CSV
    const csvRows = [headers.join(',')];
    for (const row of result.rows) {
      const values = Object.values(row).map(v => {
        if (v === null || v === undefined) return '';
        const str = String(v);
        if (str.includes(',') || str.includes('"') || str.includes('\n')) {
          return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
      });
      csvRows.push(values.join(','));
    }
    
    const csv = csvRows.join('\n');
    
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send('\uFEFF' + csv); // BOM for Excel UTF-8 support
  } catch (e) { console.error('csv export:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/analytics/export/pdf
// @desc    Export analytics report as PDF
// @access  Private (ADMIN only)
router.get('/export/pdf', [
  query('type').isIn(['overview', 'donations', 'requests', 'inventory', 'camps']).withMessage('Valid export type required'),
  query('from_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  query('to_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/)
], handleValidationErrors, async (req, res) => {
  try {
    const { type, from_date, to_date } = req.query;
    const fromDate = from_date || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const toDate = to_date || new Date().toISOString().split('T')[0];

    const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([612, 792]);
    const { width, height } = page.getSize();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    let y = height - 50;
    const drawText = (text, x = 50, size = 12, f = font, color = rgb(0, 0, 0)) => {
      page.drawText(text, { x, y, size, font: f, color });
      y -= size + 4;
    };
    const drawHeader = (text) => drawText(text, 50, 16, fontBold, rgb(0.65, 0, 0.05));
    const drawSubHeader = (text) => drawText(text, 50, 13, fontBold, rgb(0.2, 0.2, 0.2));

    // Title
    drawHeader('eBlood Analytics Report');
    drawText(`Type: ${type.charAt(0).toUpperCase() + type.slice(1)}`);
    drawText(`Date Range: ${fromDate} to ${toDate}`);
    drawText(`Generated: ${new Date().toLocaleString()}`);
    y -= 10;

    // Fetch data based on type
    let data = [];
    let columns = [];

    switch (type) {
      case 'overview':
        drawSubHeader('Key Metrics');
        const stats = await pool.query(
          `SELECT 
            (SELECT COUNT(*) FROM users WHERE created_at BETWEEN $1 AND $2) as new_users,
            (SELECT COUNT(*) FROM donations WHERE collection_date BETWEEN $1 AND $2 AND status='COMPLETED') as donations,
            (SELECT COUNT(*) FROM blood_requests WHERE created_at BETWEEN $1 AND $2) as requests,
            (SELECT COUNT(*) FROM donation_camps WHERE camp_date BETWEEN $1 AND $2) as camps`,
          [fromDate, toDate]
        );
        const s = stats.rows[0];
        drawText(`New Users: ${s.new_users}`);
        drawText(`Completed Donations: ${s.donations}`);
        drawText(`Blood Requests: ${s.requests}`);
        drawText(`Donation Camps: ${s.camps}`);
        break;

      case 'donations':
        drawSubHeader('Donations Summary');
        const d = await pool.query(
          `SELECT d.donation_id, u.full_name, u.blood_group as donor_bg, d.blood_group, d.component, d.units_donated, d.collection_date as donation_date, d.status
           FROM donations d JOIN users u ON u.user_id = d.donor_user_id
           WHERE d.collection_date BETWEEN $1 AND $2 AND d.status='COMPLETED'
           ORDER BY d.collection_date DESC LIMIT 100`, [fromDate, toDate]);
        columns = ['ID', 'Donor', 'Donor BG', 'Blood Group', 'Component', 'Units', 'Date', 'Status'];
        data = d.rows.map(r => [r.donation_id, r.full_name, r.donor_bg, r.blood_group, r.component, r.units_donated, r.donation_date, r.status]);
        break;

      case 'requests':
        drawSubHeader('Blood Requests Summary');
        const r = await pool.query(
          `SELECT br.request_id, br.patient_name, br.blood_group, br.component, br.units_requested, br.priority as urgency, br.status, br.created_at
           FROM blood_requests br
           WHERE br.created_at BETWEEN $1 AND $2
           ORDER BY br.created_at DESC LIMIT 100`, [fromDate, toDate]);
        columns = ['ID', 'Patient', 'Blood Group', 'Component', 'Units', 'Urgency', 'Status', 'Date'];
        data = r.rows.map(r => [r.request_id, r.patient_name, r.blood_group, r.component, r.units_requested, r.urgency, r.status, r.created_at]);
        break;

      case 'inventory':
        drawSubHeader('Blood Inventory Summary');
        const inv = await pool.query(
          `SELECT bb.name, bi.blood_group, bi.component, bi.units_available, bi.min_threshold, bi.expiry_date
           FROM blood_inventory bi JOIN blood_banks bb ON bb.id = bi.blood_bank_id
           WHERE bi.units_available > 0 ORDER BY bb.name, bi.blood_group`);
        columns = ['Blood Bank', 'Blood Group', 'Component', 'Units', 'Min Threshold', 'Expiry'];
        data = inv.rows.map(r => [r.name, r.blood_group, r.component, r.units_available, r.min_threshold, r.expiry_date || 'N/A']);
        break;

      case 'camps':
        drawSubHeader('Donation Camps Summary');
        const c = await pool.query(
          `SELECT dc.camp_id, dc.title, dc.camp_date, dc.venue, dc.status, dc.approval_status, dc.capacity, u.full_name as organizer
           FROM donation_camps dc LEFT JOIN users u ON u.user_id = dc.organizer_id
           WHERE dc.camp_date BETWEEN $1 AND $2
           ORDER BY dc.camp_date DESC LIMIT 100`, [fromDate, toDate]);
        columns = ['ID', 'Title', 'Date', 'Venue', 'Status', 'Approval', 'Capacity', 'Organizer'];
        data = c.rows.map(r => [r.camp_id, r.title, r.camp_date, r.venue, r.status, r.approval_status, r.capacity, r.organizer]);
        break;
    }

    if (columns.length > 0) {
      // Draw table header
      const colWidths = columns.map((c, i) => 520 / columns.length);
      let x = 50;
      drawSubHeader('Data Table');
      columns.forEach((col, i) => {
        page.drawText(col, { x: x + 2, y, size: 9, font: fontBold, color: rgb(1, 1, 1) });
        x += colWidths[i];
      });
      y -= 14;

      // Draw table rows
      for (const row of data.slice(0, 30)) { // Limit to 30 rows for PDF
        x = 50;
        row.forEach((cell, i) => {
          const str = String(cell).substring(0, 20);
          page.drawText(str, { x: x + 2, y, size: 8, font, color: rgb(0, 0, 0) });
          x += colWidths[i];
        });
        y -= 12;
        if (y < 60) { // New page
          const newPage = pdfDoc.addPage([612, 792]);
          y = newPage.getSize().height - 50;
        }
      }
    }

    drawText(`Report generated on ${new Date().toLocaleString()}`, 50, 10, font, rgb(0.5, 0.5, 0.5));

    const pdfBytes = await pdfDoc.save();
    const filename = `${type}-report-${fromDate}-to-${toDate}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(Buffer.from(pdfBytes));
  } catch (e) { console.error('pdf export:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;