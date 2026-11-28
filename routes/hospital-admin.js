const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const hospitalService = require('../services/hospitalRegistration');

const iso = (d) => (d ? new Date(d).toISOString() : null);

// @route GET /api/hospitals/admin/pending
router.get('/admin/pending', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, name, type, official_email, licence_number, status, created_at
       FROM hospitals WHERE status = 'PENDING' ORDER BY created_at ASC`
    );
    res.json({ status: 'success', code: 200, data: r.rows.map((h) => ({ ...h, created_at: iso(h.created_at) })), message: 'Pending hospitals' });
  } catch (e) {
    console.error('pending hospitals error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/hospitals/admin/:id
router.get('/admin/:id', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const h = await pool.query('SELECT * FROM hospitals WHERE id = $1', [id]);
    if (!h.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Hospital not found' });
    const docs = await pool.query('SELECT id, doc_type, file_name, mime, size, created_at FROM hospital_documents WHERE hospital_id = $1', [id]);
    res.json({ status: 'success', code: 200, data: { hospital: h.rows[0], documents: docs.rows }, message: 'Hospital details' });
  } catch (e) {
    console.error('hospital detail error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/hospitals/admin/:id/documents/:docId  (ADMIN only)
router.get('/admin/:id/documents/:docId', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const docId = parseInt(req.params.docId);
    const d = await pool.query('SELECT * FROM hospital_documents WHERE id = $1 AND hospital_id = $2', [docId, id]);
    if (!d.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Document not found' });
    const doc = d.rows[0];
    res.json({ status: 'success', code: 200, data: { id: doc.id, docType: doc.doc_type, fileName: doc.file_name, mime: doc.mime, size: doc.size, contentBase64: doc.content_base64 }, message: 'Document retrieved' });
  } catch (e) {
    console.error('doc view error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route PUT /api/hospitals/admin/:id/approve
router.put('/admin/:id/approve', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const r = await pool.query(
      `UPDATE hospitals SET status='APPROVED', reviewed_by=$1, reviewed_at=CURRENT_TIMESTAMP, rejection_reason=NULL
       WHERE id=$2 AND status='PENDING' RETURNING id, official_email, name`,
      [req.user.id, id]
    );
    if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Hospital not pending' });
    await hospitalService.sendReviewEmail(r.rows[0].official_email, 'Hospital Approved - eBlood',
      `Your hospital ${r.rows[0].name} has been approved. You can now log in.`);
    res.json({ status: 'success', code: 200, data: { id, status: 'APPROVED' }, message: 'Hospital approved' });
  } catch (e) {
    console.error('approve error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route PUT /api/hospitals/admin/:id/reject
router.put('/admin/:id/reject', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { reason } = req.body || {};
    if (!reason) return res.status(400).json({ status: 'error', code: 400, message: 'reason required' });
    const r = await pool.query(
      `UPDATE hospitals SET status='REJECTED', rejection_reason=$1, reviewed_by=$2, reviewed_at=CURRENT_TIMESTAMP
       WHERE id=$3 AND status='PENDING' RETURNING id, official_email, name`,
      [reason, req.user.id, id]
    );
    if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Hospital not pending' });
    await hospitalService.sendReviewEmail(r.rows[0].official_email, 'Hospital Rejected - eBlood',
      `Your hospital ${r.rows[0].name} was rejected: ${reason}. You may correct and resubmit.`);
    res.json({ status: 'success', code: 200, data: { id, status: 'REJECTED' }, message: 'Hospital rejected' });
  } catch (e) {
    console.error('reject error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route POST /api/hospitals/:id/resubmit  (owner, rejected only)
router.post('/:id/resubmit', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { documents, ...data } = req.body || {};
    const result = await hospitalService.resubmit(id, req.user.id, data, documents);
    if (result.errors) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: result.errors });
    res.json({ status: 'success', code: 200, data: { hospitalId: id, status: 'PENDING' }, message: 'Resubmitted for review' });
  } catch (e) {
    console.error('resubmit error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

module.exports = router;