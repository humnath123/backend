const express = require('express');
const router = express.Router();
const { query, param, body, validationResult } = require('express-validator');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole, optionalAuth } = require('../Middleware/auth');
const aiKnowledge = require('../services/aiKnowledge');

const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', details: errors.array() });
  next();
};

// ===== PUBLIC ENDPOINTS (for users) =====

// @route   GET /api/ai/knowledge/categories
// @desc    Get all knowledge categories
// @access  Public
router.get('/categories', async (req, res) => {
  try {
    const language = req.query.lang === 'ne' ? 'ne' : 'en';
    const categories = await aiKnowledge.getCategories(language);
    res.json({ status: 'success', code: 200, data: { categories }, message: 'Categories retrieved' });
  } catch (e) { console.error('get categories:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/ai/knowledge/search
// @desc    Search knowledge base articles
// @access  Public
router.get('/search', [
  query('q').optional(),
  query('category').optional(),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('lang').optional().isIn(['en', 'ne'])
], handleValidationErrors, async (req, res) => {
  try {
    const { q, category, limit, lang } = req.query;
    const articles = await aiKnowledge.searchKnowledgeArticles(q || '', {
      category,
      limit: parseInt(limit) || 10,
      language: lang === 'ne' ? 'ne' : 'en'
    });
    res.json({ status: 'success', code: 200, data: { articles, total: articles.length }, message: 'Search results' });
  } catch (e) { console.error('search articles:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/ai/knowledge/category/:categoryName
// @desc    Get articles by category
// @access  Public
router.get('/category/:categoryName', [
  param('categoryName').notEmpty(),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('lang').optional().isIn(['en', 'ne'])
], handleValidationErrors, async (req, res) => {
  try {
    const { categoryName } = req.params;
    const { limit, lang } = req.query;
    const articles = await aiKnowledge.getArticlesByCategory(categoryName, {
      limit: parseInt(limit) || 10,
      language: lang === 'ne' ? 'ne' : 'en'
    });
    res.json({ status: 'success', code: 200, data: { articles, total: articles.length }, message: 'Category articles retrieved' });
  } catch (e) { console.error('category articles:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/ai/knowledge/article/:articleId
// @desc    Get single article with feedback
// @access  Public (authenticated for user feedback)
router.get('/article/:articleId', [
  param('articleId').isInt(),
  query('lang').optional().isIn(['en', 'ne'])
], handleValidationErrors, optionalAuth, async (req, res) => {
  try {
    const articleId = parseInt(req.params.articleId);
    const language = req.query.lang === 'ne' ? 'ne' : 'en';
    const userId = req.user?.id;

    const article = await aiKnowledge.getArticleWithFeedback(articleId, userId, language);
    if (!article) return res.status(404).json({ status: 'error', code: 404, message: 'Article not found' });

    // Record view
    await aiKnowledge.recordArticleView(articleId);

    res.json({ status: 'success', code: 200, data: { article }, message: 'Article retrieved' });
  } catch (e) { console.error('get article:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   POST /api/ai/knowledge/article/:articleId/feedback
// @desc    Submit article feedback (helpful/not helpful)
// @access  Private (Customer)
router.post('/article/:articleId/feedback', [
  auth,
  param('articleId').isInt(),
  body('is_helpful').isBoolean().withMessage('is_helpful must be boolean'),
  body('comment').optional().isString().isLength({ max: 500 })
], handleValidationErrors, async (req, res) => {
  try {
    const articleId = parseInt(req.params.articleId);
    const { is_helpful, comment } = req.body;

    await aiKnowledge.recordArticleFeedback(articleId, req.user.id, is_helpful, comment);

    res.json({ status: 'success', code: 200, data: { articleId, isHelpful: is_helpful }, message: 'Feedback recorded' });
  } catch (e) { console.error('article feedback:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// ===== ADMIN ENDPOINTS =====

// @route   GET /api/admin/ai/knowledge/articles
// @desc    List all articles (admin)
// @access  Private (ADMIN)
router.get('/admin/ai/knowledge/articles', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const { page = 1, limit = 20, category, published, search } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let where = 'WHERE 1=1';
    const params = [];
    let paramCount = 0;

    if (category) {
      paramCount++;
      where += ` AND akc.name = $${paramCount}`;
      params.push(category);
    }

    if (published !== undefined) {
      paramCount++;
      where += ` AND aka.is_published = $${paramCount}`;
      params.push(published === 'true');
    }

    if (search) {
      paramCount++;
      where += ` AND (aka.title ILIKE $${paramCount} OR aka.content ILIKE $${paramCount})`;
      params.push(`%${search}%`);
    }

    paramCount++;
    params.push(parseInt(limit));
    paramCount++;
    params.push(offset);

    const sql = `
      SELECT aka.*, akc.name as category_name, akc.icon as category_icon,
        u.full_name as created_by_name
      FROM ai_knowledge_articles aka
      JOIN ai_knowledge_categories akc ON akc.id = aka.category_id
      LEFT JOIN users u ON u.user_id = aka.created_by
      ${where}
      ORDER BY aka.updated_at DESC
      LIMIT $${paramCount - 1} OFFSET $${paramCount}
    `;

    const countSql = `SELECT COUNT(*)::int as total FROM ai_knowledge_articles aka JOIN ai_knowledge_categories akc ON akc.id = aka.category_id ${where}`;

    const [result, countResult] = await Promise.all([
      pool.query(sql, params),
      pool.query(countSql, params.slice(0, -2))
    ]);

    res.json({
      status: 'success', code: 200,
      data: {
        articles: result.rows,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: parseInt(countResult.rows[0].total),
          pages: Math.ceil(parseInt(countResult.rows[0].total) / parseInt(limit))
        }
      },
      message: 'Articles retrieved'
    });
  } catch (e) { console.error('admin list articles:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   POST /api/admin/ai/knowledge/articles
// @desc    Create new knowledge article (admin)
// @access  Private (ADMIN)
router.post('/admin/ai/knowledge/articles', [
  auth, checkRole(['ADMIN']),
  body('category_id').isInt().withMessage('Valid category_id required'),
  body('title').notEmpty().withMessage('Title required'),
  body('content').notEmpty().withMessage('Content required'),
  body('title_nepali').optional(),
  body('content_nepali').optional(),
  body('keywords').optional().isArray(),
  body('tags').optional().isArray(),
  body('is_published').optional().isBoolean(),
  body('is_featured').optional().isBoolean()
], handleValidationErrors, async (req, res) => {
  try {
    const { category_id, title, content, title_nepali, content_nepali, keywords, tags, is_published, is_featured } = req.body;

    const r = await pool.query(
      `INSERT INTO ai_knowledge_articles (category_id, title, title_nepali, content, content_nepali, keywords, tags, is_published, is_featured, created_by, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $8 THEN CURRENT_TIMESTAMP ELSE NULL END)
       RETURNING id`,
      [category_id, title, title_nepali || null, content, content_nepali || null, keywords || [], tags || [], is_published || false, is_featured || false, req.user.id]
    );

    res.status(201).json({ status: 'success', code: 201, data: { articleId: r.rows[0].id }, message: 'Article created' });
  } catch (e) { console.error('create article:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   PUT /api/admin/ai/knowledge/articles/:articleId
// @desc    Update knowledge article (admin)
// @access  Private (ADMIN)
router.put('/admin/ai/knowledge/articles/:articleId', [
  auth, checkRole(['ADMIN']),
  param('articleId').isInt(),
  body('title').optional().notEmpty(),
  body('content').optional().notEmpty(),
  body('title_nepali').optional(),
  body('content_nepali').optional(),
  body('keywords').optional().isArray(),
  body('tags').optional().isArray(),
  body('is_published').optional().isBoolean(),
  body('is_featured').optional().isBoolean(),
  body('category_id').optional().isInt()
], handleValidationErrors, async (req, res) => {
  try {
    const articleId = parseInt(req.params.articleId);
    const updates = [];
    const params = [];
    let paramCount = 0;

    const fields = ['title', 'title_nepali', 'content', 'content_nepali', 'keywords', 'tags', 'is_published', 'is_featured', 'category_id'];
    for (const field of fields) {
      if (req.body[field] !== undefined) {
        paramCount++;
        updates.push(`${field} = $${paramCount}`);
        params.push(req.body[field]);
      }
    }

    if (updates.length === 0) return res.status(400).json({ status: 'error', code: 400, message: 'No fields to update' });

    updates.push('updated_by = $' + (++paramCount));
    params.push(req.user.id);
    updates.push('updated_at = CURRENT_TIMESTAMP');
    if (req.body.is_published === true) {
      updates.push('published_at = COALESCE(published_at, CURRENT_TIMESTAMP)');
    }

    paramCount++;
    params.push(articleId);

    const r = await pool.query(
      `UPDATE ai_knowledge_articles SET ${updates.join(', ')} WHERE id = $${paramCount} RETURNING id`,
      params
    );

    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Article not found' });

    res.json({ status: 'success', code: 200, data: { articleId: r.rows[0].id }, message: 'Article updated' });
  } catch (e) { console.error('update article:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   DELETE /api/admin/ai/knowledge/articles/:articleId
// @desc    Delete knowledge article (admin)
// @access  Private (ADMIN)
router.delete('/admin/ai/knowledge/articles/:articleId', [
  auth, checkRole(['ADMIN']),
  param('articleId').isInt()
], handleValidationErrors, async (req, res) => {
  try {
    const articleId = parseInt(req.params.articleId);
    const r = await pool.query('DELETE FROM ai_knowledge_articles WHERE id = $1 RETURNING id', [articleId]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Article not found' });
    res.json({ status: 'success', code: 200, data: { articleId: r.rows[0].id }, message: 'Article deleted' });
  } catch (e) { console.error('delete article:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/ai/knowledge/categories
// @desc    List all categories (admin)
// @access  Private (ADMIN)
router.get('/admin/ai/knowledge/categories', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM ai_knowledge_categories ORDER BY display_order ASC');
    res.json({ status: 'success', code: 200, data: { categories: r.rows }, message: 'Categories retrieved' });
  } catch (e) { console.error('admin categories:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   POST /api/admin/ai/knowledge/categories
// @desc    Create category (admin)
// @access  Private (ADMIN)
router.post('/admin/ai/knowledge/categories', [
  auth, checkRole(['ADMIN']),
  body('name').notEmpty(),
  body('name_nepali').optional(),
  body('description').optional(),
  body('icon').optional(),
  body('display_order').optional().isInt()
], handleValidationErrors, async (req, res) => {
  try {
    const { name, name_nepali, description, icon, display_order } = req.body;
    const r = await pool.query(
      `INSERT INTO ai_knowledge_categories (name, name_nepali, description, icon, display_order) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name, name_nepali || null, description || null, icon || null, display_order || 0]
    );
    res.status(201).json({ status: 'success', code: 201, data: { categoryId: r.rows[0].id }, message: 'Category created' });
  } catch (e) { console.error('create category:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/admin/ai/knowledge/context-rules
// @desc    List context injection rules (admin)
// @access  Private (ADMIN)
router.get('/admin/ai/knowledge/context-rules', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM ai_context_rules ORDER BY priority DESC');
    res.json({ status: 'success', code: 200, data: { rules: r.rows }, message: 'Context rules retrieved' });
  } catch (e) { console.error('context rules:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   POST /api/admin/ai/knowledge/context-rules
// @desc    Create context injection rule (admin)
// @access  Private (ADMIN)
router.post('/admin/ai/knowledge/context-rules', [
  auth, checkRole(['ADMIN']),
  body('name').notEmpty(),
  body('description').optional(),
  body('trigger_keywords').optional().isArray(),
  body('trigger_intents').optional().isArray(),
  body('knowledge_article_ids').optional().isArray(),
  body('priority').optional().isInt(),
  body('max_injections_per_conversation').optional().isInt()
], handleValidationErrors, async (req, res) => {
  try {
    const { name, description, trigger_keywords, trigger_intents, knowledge_article_ids, priority, max_injections_per_conversation } = req.body;
    const r = await pool.query(
      `INSERT INTO ai_context_rules (name, description, trigger_keywords, trigger_intents, knowledge_article_ids, priority, max_injections_per_conversation)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [name, description || null, trigger_keywords || [], trigger_intents || [], knowledge_article_ids || [], priority || 0, max_injections_per_conversation || 3]
    );
    res.status(201).json({ status: 'success', code: 201, data: { ruleId: r.rows[0].id }, message: 'Context rule created' });
  } catch (e) { console.error('create context rule:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;