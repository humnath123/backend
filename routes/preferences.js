const express = require('express');
const router = express.Router();
const Joi = require('joi');

const { query } = require('../Database/pg.js');
const { auth } = require('../Middleware/auth');
const { validateBody } = require('../Middleware/validate');
const { ok, handle } = require('../Utils/responses');

/**
 * Shared preferences & profile endpoints across all dashboards:
 * dark/light mode, language (en/ne), accessibility settings, and account
 * profile updates for any role.
 *
 * Mounted at /api.
 */

const preferencesSchema = Joi.object({
  theme: Joi.string().valid('light', 'dark', 'system'),
  language: Joi.string().valid('en', 'ne'),
  highContrast: Joi.boolean(),
  largeText: Joi.boolean(),
  fontScale: Joi.number().min(0.8).max(2.0),
  reduceMotion: Joi.boolean(),
  screenReaderHints: Joi.boolean(),
}).min(1);

const profileSchema = Joi.object({
  fullName: Joi.string().trim().min(2).max(200),
  mobile: Joi.string().trim().pattern(/^[0-9+\-\s()]{7,30}$/),
  photoUrl: Joi.string().max(3000000).allow(null, ''),
  district: Joi.string().trim().max(100).allow(null, ''),
  address: Joi.string().trim().max(500).allow(null, ''),
  preferredLanguage: Joi.string().valid('en', 'ne'),
}).min(1);

const DEFAULTS = {
  theme: 'system',
  language: 'en',
  highContrast: false,
  largeText: false,
  fontScale: 1.0,
  reduceMotion: false,
  screenReaderHints: false,
};

function formatPrefs(row, fallbackLang) {
  if (!row) return { ...DEFAULTS, language: fallbackLang || 'en', updatedAt: null };
  return {
    theme: row.theme,
    language: row.language || fallbackLang || 'en',
    highContrast: Boolean(row.high_contrast),
    largeText: Boolean(row.large_text),
    fontScale: Number(row.font_scale),
    reduceMotion: Boolean(row.reduce_motion),
    screenReaderHints: Boolean(row.screen_reader_hints),
    updatedAt: row.updated_at,
  };
}

router.get(
  '/preferences',
  auth,
  handle(async (req, res) => {
    const [prefs, user] = await Promise.all([
      query('SELECT * FROM user_preferences WHERE user_id = $1', [req.user.id]),
      query('SELECT preferred_language FROM users WHERE user_id = $1', [req.user.id]),
    ]);
    const lang = user.rows[0]?.preferred_language || 'en';
    ok(res, formatPrefs(prefs.rows[0], lang), 'Preferences retrieved');
  })
);

router.put(
  '/preferences',
  auth,
  validateBody(preferencesSchema),
  handle(async (req, res) => {
    const b = req.body;
    await query('INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [req.user.id]);

    const map = {
      theme: 'theme',
      language: 'language',
      highContrast: 'high_contrast',
      largeText: 'large_text',
      fontScale: 'font_scale',
      reduceMotion: 'reduce_motion',
      screenReaderHints: 'screen_reader_hints',
    };

    const sets = [];
    const params = [req.user.id];
    Object.entries(map).forEach(([k, col]) => {
      if (b[k] !== undefined) {
        params.push(b[k]);
        sets.push(`${col} = $${params.length}`);
      }
    });
    sets.push('updated_at = CURRENT_TIMESTAMP');

    const updated = await query(
      `UPDATE user_preferences SET ${sets.join(', ')} WHERE user_id = $1 RETURNING *`,
      params
    );

    if (b.language) {
      await query('UPDATE users SET preferred_language = $1 WHERE user_id = $2', [b.language, req.user.id]).catch(() => {});
    }

    ok(res, formatPrefs(updated.rows[0], b.language), 'Preferences saved');
  })
);

router.patch(
  '/profile',
  auth,
  validateBody(profileSchema),
  handle(async (req, res) => {
    const b = req.body;
    const map = {
      fullName: 'full_name',
      mobile: 'mobile',
      photoUrl: 'photo_url',
      district: 'district',
      address: 'address',
      preferredLanguage: 'preferred_language',
    };

    const sets = [];
    const params = [req.user.id];
    Object.entries(map).forEach(([k, col]) => {
      if (b[k] !== undefined) {
        params.push(b[k] === '' ? null : b[k]);
        sets.push(`${col} = $${params.length}`);
      }
    });
    sets.push('updated_at = CURRENT_TIMESTAMP');

    const returningCols = ['user_id', 'full_name', 'email', 'mobile', 'photo_url', 'district', 'address', 'role_id'];
    if (b.preferredLanguage !== undefined) {
      returningCols.push('preferred_language');
    }

    const r = await query(
      `UPDATE users SET ${sets.join(', ')}
       WHERE user_id = $1
       RETURNING ${returningCols.join(', ')}`,
      params
    );

    if (!r.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'User not found.' });
    }

    if (b.preferredLanguage) {
      await query(
        `INSERT INTO user_preferences (user_id, language) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET language = EXCLUDED.language, updated_at = CURRENT_TIMESTAMP`,
        [req.user.id, b.preferredLanguage]
      ).catch(() => {});
    }

    ok(res, r.rows[0], 'Profile updated');
  })
);

module.exports = router;
