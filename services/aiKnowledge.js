const pool = require('../Database/pg.js').getPool();

/**
 * Search knowledge base articles by keywords
 */
async function searchKnowledgeArticles(query, options = {}) {
  const {
    category,
    limit = 5,
    language = 'en',
    onlyPublished = true,
    featuredOnly = false
  } = options;

  let whereConditions = [];
  let params = [];
  let paramCount = 0;

  // These conditions take no placeholder, so they must not advance paramCount —
  // doing so shifted LIMIT to an unbound $n and made every search fail.
  if (onlyPublished) {
    whereConditions.push(`aka.is_published = true`);
  }

  if (featuredOnly) {
    whereConditions.push(`aka.is_featured = true`);
  }

  if (category) {
    paramCount++;
    whereConditions.push(`category_id = (SELECT id FROM ai_knowledge_categories WHERE name = $${paramCount})`);
    params.push(category);
  }

  // Text search on keywords, title, content
  if (query && query.trim()) {
    paramCount++;
    const searchTerm = `%${query.trim().toLowerCase()}%`;
    whereConditions.push(`(
      LOWER(title) LIKE $${paramCount} OR
      LOWER(title_nepali) LIKE $${paramCount} OR
      LOWER(content) LIKE $${paramCount} OR
      LOWER(content_nepali) LIKE $${paramCount} OR
      EXISTS (SELECT 1 FROM unnest(keywords) k WHERE LOWER(k) LIKE $${paramCount})
    )`);
    params.push(searchTerm);
  }

  const whereSql = whereConditions.length ? 'WHERE ' + whereConditions.join(' AND ') : '';

  paramCount++;
  params.push(limit);

  const titleCol = language === 'ne' ? 'title_nepali' : 'title';
  const contentCol = language === 'ne' ? 'content_nepali' : 'content';

  const sql = `
    SELECT 
      aka.id, aka.category_id, aka.${titleCol} as title, aka.${contentCol} as content,
      aka.keywords, aka.tags, aka.is_featured, aka.view_count, aka.helpful_count,
      akc.name as category_name, akc.name_nepali as category_name_nepali, akc.icon as category_icon
    FROM ai_knowledge_articles aka
    JOIN ai_knowledge_categories akc ON akc.id = aka.category_id
    ${whereSql}
    ORDER BY aka.is_featured DESC, aka.view_count DESC, aka.helpful_count DESC
    LIMIT $${paramCount}
  `;

  const result = await pool.query(sql, params);
  return result.rows;
}

/**
 * Get knowledge articles by category
 */
async function getArticlesByCategory(categoryName, options = {}) {
  const { limit = 10, language = 'en', onlyPublished = true } = options;

  const titleCol = language === 'ne' ? 'title_nepali' : 'title';
  const contentCol = language === 'ne' ? 'content_nepali' : 'content';

  let whereSql = 'WHERE akc.name = $1';
  const params = [categoryName];

  if (onlyPublished) {
    whereSql += ' AND aka.is_published = true';
  }

  const sql = `
    SELECT 
      aka.id, aka.category_id, aka.${titleCol} as title, aka.${contentCol} as content,
      aka.keywords, aka.tags, aka.is_featured, aka.view_count, aka.helpful_count,
      akc.name as category_name, akc.name_nepali as category_name_nepali, akc.icon as category_icon
    FROM ai_knowledge_articles aka
    JOIN ai_knowledge_categories akc ON akc.id = aka.category_id
    ${whereSql}
    ORDER BY aka.is_featured DESC, aka.view_count DESC
    LIMIT $2
  `;
  params.push(limit);

  const result = await pool.query(sql, params);
  return result.rows;
}

/**
 * Get all categories
 */
async function getCategories(language = 'en') {
  const nameCol = language === 'ne' ? 'name_nepali' : 'name';
  const descCol = language === 'ne' ? 'description' : 'description'; // We only have description in English for now

  const sql = `
    SELECT id, ${nameCol} as name, description, icon, display_order
    FROM ai_knowledge_categories
    WHERE is_active = true
    ORDER BY display_order ASC
  `;

  const result = await pool.query(sql);
  return result.rows;
}

/**
 * Get context injection rules matching keywords/intents
 */
async function getMatchingContextRules(userMessage, detectedIntents = []) {
  const lowerMessage = userMessage.toLowerCase();

  const sql = `
    SELECT id, name, trigger_keywords, trigger_intents, knowledge_article_ids, priority
    FROM ai_context_rules
    WHERE is_active = true
    ORDER BY priority DESC
  `;

  const result = await pool.query(sql);

  const matchedRules = [];
  for (const rule of result.rows) {
    let matched = false;

    // Check keyword triggers
    if (rule.trigger_keywords && rule.trigger_keywords.length > 0) {
      for (const keyword of rule.trigger_keywords) {
        if (lowerMessage.includes(keyword.toLowerCase())) {
          matched = true;
          break;
        }
      }
    }

    // Check intent triggers
    if (!matched && rule.trigger_intents && rule.trigger_intents.length > 0 && detectedIntents.length > 0) {
      for (const intent of rule.trigger_intents) {
        if (detectedIntents.includes(intent)) {
          matched = true;
          break;
        }
      }
    }

    if (matched) {
      matchedRules.push(rule);
    }
  }

  return matchedRules;
}

/**
 * Get knowledge articles by IDs
 */
async function getArticlesByIds(articleIds, language = 'en') {
  if (!articleIds || articleIds.length === 0) return [];

  const titleCol = language === 'ne' ? 'title_nepali' : 'title';
  const contentCol = language === 'ne' ? 'content_nepali' : 'content';

  const placeholders = articleIds.map((_, i) => `$${i + 1}`).join(',');
  const sql = `
    SELECT 
      aka.id, aka.category_id, aka.${titleCol} as title, aka.${contentCol} as content,
      aka.keywords, aka.tags, aka.is_featured,
      akc.name as category_name, akc.icon as category_icon
    FROM ai_knowledge_articles aka
    JOIN ai_knowledge_categories akc ON akc.id = aka.category_id
    WHERE aka.id IN (${placeholders})
      AND aka.is_published = true
  `;

  const result = await pool.query(sql, articleIds);
  return result.rows;
}

/**
 * Build context injection for AI chat
 */
async function buildKnowledgeContext(userMessage, detectedIntents = [], language = 'en') {
  const rules = await getMatchingContextRules(userMessage, detectedIntents);

  if (rules.length === 0) return null;

  // Collect unique article IDs from matched rules (respecting max_injections_per_conversation)
  const articleIds = new Set();
  for (const rule of rules) {
    if (rule.knowledge_article_ids) {
      for (const id of rule.knowledge_article_ids) {
        articleIds.add(id);
      }
    }
  }

  if (articleIds.size === 0) return null;

  const articles = await getArticlesByIds(Array.from(articleIds), language);

  if (articles.length === 0) return null;

  // Format for context injection
  const contextParts = articles.map(a => 
    `[KNOWLEDGE: ${a.category_name}${a.category_icon ? ` ${a.category_icon}` : ''}] ${a.title}\n${a.content}`
  );

  return {
    articles: articles.map(a => ({
      id: a.id,
      title: a.title,
      category: a.category_name,
      categoryIcon: a.category_icon
    })),
    contextText: contextParts.join('\n\n---\n\n')
  };
}

/**
 * Record article view
 */
async function recordArticleView(articleId) {
  await pool.query(
    'UPDATE ai_knowledge_articles SET view_count = view_count + 1 WHERE id = $1',
    [articleId]
  );
}

/**
 * Record article feedback (helpful/not helpful)
 */
async function recordArticleFeedback(articleId, userId, isHelpful, comment = null) {
  await pool.query(
    `INSERT INTO ai_knowledge_feedback (article_id, user_id, is_helpful, comment)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (article_id, user_id) 
     DO UPDATE SET is_helpful = $3, comment = $4, created_at = CURRENT_TIMESTAMP`,
    [articleId, userId, isHelpful, comment]
  );

  // Update counters
  if (isHelpful) {
    await pool.query('UPDATE ai_knowledge_articles SET helpful_count = helpful_count + 1 WHERE id = $1', [articleId]);
  } else {
    await pool.query('UPDATE ai_knowledge_articles SET not_helpful_count = not_helpful_count + 1 WHERE id = $1', [articleId]);
  }
}

/**
 * Get article with feedback for a user
 */
async function getArticleWithFeedback(articleId, userId, language = 'en') {
  const titleCol = language === 'ne' ? 'title_nepali' : 'title';
  const contentCol = language === 'ne' ? 'content_nepali' : 'content';

  const sql = `
    SELECT 
      aka.id, aka.category_id, aka.${titleCol} as title, aka.${contentCol} as content,
      aka.keywords, aka.tags, aka.is_featured, aka.view_count, aka.helpful_count, aka.not_helpful_count,
      akc.name as category_name, akc.name_nepali as category_name_nepali, akc.icon as category_icon,
      akf.is_helpful as user_feedback, akf.comment as user_comment
    FROM ai_knowledge_articles aka
    JOIN ai_knowledge_categories akc ON akc.id = aka.category_id
    LEFT JOIN ai_knowledge_feedback akf ON akf.article_id = aka.id AND akf.user_id = $2
    WHERE aka.id = $1 AND aka.is_published = true
  `;

  const result = await pool.query(sql, [articleId, userId]);
  return result.rows[0] || null;
}

/**
 * Detect intents from user message (simple keyword-based)
 */
function detectIntents(message) {
  const lower = message.toLowerCase();
  const intents = [];

  const intentKeywords = {
    donation_process: ['how to donate', 'donation process', 'steps to donate', 'procedure', 'first time donor'],
    eligibility: ['can i donate', 'am i eligible', 'eligibility', 'requirements', 'who can donate', 'criteria'],
    preparation: ['before donating', 'prepare for', 'what to eat', 'what to do before', 'preparation tips'],
    recovery: ['after donating', 'recovery', 'post donation', 'care after', 'feel better', 'side effects'],
    blood_compatibility: ['blood type', 'compatible', 'compatibility', 'who can receive', 'universal donor', 'universal recipient', 'blood group'],
    emergency: ['emergency', 'urgent blood', 'need blood now', 'SOS', 'urgently', 'critical'],
    myths_facts: ['myth', 'is it true', 'heard that', 'rumor', 'misconception'],
    health_benefits: ['benefits', 'why donate', 'good for health', 'advantage', 'healthy'],
    app_help: ['how to use', 'app feature', 'digital id', 'qr code', 'certificate', 'history', 'profile']
  };

  for (const [intent, keywords] of Object.entries(intentKeywords)) {
    for (const keyword of keywords) {
      if (lower.includes(keyword)) {
        intents.push(intent);
        break;
      }
    }
  }

  return intents;
}

module.exports = {
  searchKnowledgeArticles,
  getArticlesByCategory,
  getCategories,
  getMatchingContextRules,
  getArticlesByIds,
  buildKnowledgeContext,
  recordArticleView,
  recordArticleFeedback,
  getArticleWithFeedback,
  detectIntents
};