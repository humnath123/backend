const express = require('express');
const router = express.Router();
const { query, body, validationResult } = require('express-validator');
// Directory is Utils/ — this was lowercase, which breaks at require time on
// case-sensitive Linux (Render) even though it works on Windows.
const { getAllTranslations, getDateFormatter, localizeResponse } = require('../Utils/localization');
const { optionalAuth } = require('../Middleware/auth');

const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', details: errors.array() });
  next();
};

// @route   GET /api/localization/translations
// @desc    Get all translations for a language (for frontend i18n)
// @access  Public
router.get('/translations', [
  query('lang').optional().isIn(['en', 'ne']).withMessage('Language must be en or ne')
], handleValidationErrors, async (req, res) => {
  try {
    const lang = req.query.lang || 'en';
    const translations = getAllTranslations(lang);
    res.json({ status: 'success', code: 200, data: { language: lang, translations }, message: 'Translations retrieved' });
  } catch (e) { console.error('get translations:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/localization/date-format
// @desc    Get current date in both AD and BS formats
// @access  Public
router.get('/date-format', [
  query('lang').optional().isIn(['en', 'ne']),
  query('date').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Date must be YYYY-MM-DD')
], handleValidationErrors, async (req, res) => {
  try {
    const lang = req.query.lang || 'en';
    const formatter = getDateFormatter(lang);
    
    let date = req.query.date ? new Date(req.query.date + 'T00:00:00') : new Date();
    if (isNaN(date.getTime())) date = new Date();
    
    const result = {
      ad: date.toISOString().split('T')[0],
      bs: formatter.formatAdWithBs(date),
      formatter: {
        ad: formatter.formatAd(date),
        bs: formatter.formatAdWithBs(date).bsFormatted
      }
    };
    
    res.json({ status: 'success', code: 200, data: result, message: 'Date format retrieved' });
  } catch (e) { console.error('date format:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/localization/convert
// @desc    Convert between AD and BS dates
// @access  Public
router.get('/convert', [
  query('from').isIn(['ad', 'bs']).withMessage('from must be ad or bs'),
  query('date').notEmpty().withMessage('date is required'),
  query('lang').optional().isIn(['en', 'ne'])
], handleValidationErrors, async (req, res) => {
  try {
    const { from, date, lang } = req.query;
    const formatter = getDateFormatter(lang || 'en');
    
    let result;
    if (from === 'ad') {
      // AD to BS
      const bs = formatter.convertToBs(date);
      result = { ad: date, bs };
    } else {
      // BS to AD
      const ad = formatter.convertBsToAd(date);
      const bs = formatter.convertToBs(ad.toISOString().split('T')[0]);
      result = { bs: date, ad: ad.toISOString().split('T')[0], bsVerify: bs };
    }
    
    res.json({ status: 'success', code: 200, data: result, message: 'Date converted' });
  } catch (e) { console.error('date convert:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   POST /api/localization/preferences
// @desc    Save user language preference
// @access  Private
router.post('/preferences', optionalAuth, [
  body('language').isIn(['en', 'ne']).withMessage('Language must be en or ne')
], handleValidationErrors, async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ status: 'error', code: 401, message: 'Authentication required' });
    
    const pool = require('../Database/pg.js').getPool();
    const { language } = req.body;
    
    await pool.query(
      'UPDATE users SET preferred_language = $1 WHERE user_id = $2',
      [language, req.user.id]
    );
    
    res.json({ status: 'success', code: 200, data: { language }, message: 'Language preference saved' });
  } catch (e) { console.error('save language pref:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;