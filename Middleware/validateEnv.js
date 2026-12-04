const Joi = require('joi');

const envSchema = Joi.object({
  PORT: Joi.number().default(3000),
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  APP_BASE_URL: Joi.string().required(),
  CORS_ORIGINS: Joi.string(),

  // Database configuration - PostgreSQL
  // Either DATABASE_URL (Render standard) or the individual DB_* vars.
  DATABASE_URL: Joi.string(),
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().default(5432),
  DB_NAME: Joi.string().when('DATABASE_URL', { is: Joi.exist(), then: Joi.optional(), otherwise: Joi.required() }),
  DB_USER: Joi.string().when('DATABASE_URL', { is: Joi.exist(), then: Joi.optional(), otherwise: Joi.required() }),
  DB_PASSWORD: Joi.string().when('DATABASE_URL', { is: Joi.exist(), then: Joi.optional(), otherwise: Joi.required() }),

  // JWT Authentication
  JWT_SECRET: Joi.string().required(),
  JWT_EXPIRES_IN: Joi.string().default('24h'),

  // Google Sign-In (optional). One or more OAuth client IDs, comma-separated.
  // When set, POST /api/auth/google-login verifies raw Google ID tokens against these audiences.
  GOOGLE_CLIENT_ID: Joi.string(),

  // Email (Nodemailer)
  SMTP_HOST: Joi.string().default('smtp.gmail.com'),
  SMTP_PORT: Joi.number().default(587),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_USER: Joi.string().required(),
  SMTP_PASS: Joi.string().required(),
  MAIL_FROM: Joi.string().required(),

  // NVIDIA AI API
  NVIDIA_API_KEY: Joi.string().required(),
  NVIDIA_BASE_URL: Joi.string().default('https://integrate.api.nvidia.com/v1'),
  NVIDIA_MODEL: Joi.string().required(),

  // Used when the configured model has been retired upstream (NVIDIA 404/410)
  // or too slow to answer before the timeout.
  AI_FALLBACK_MODEL: Joi.string().default('nvidia/nemotron-3.5-bolt-e4b'),
  AI_TIMEOUT_MS: Joi.number().default(30000),
  AI_SLOW_MODEL_COOLDOWN_MS: Joi.number().default(1800000),

  // AI chat history (optional tuning; defaults are used when unset)
  AI_CHAT_MAX_MESSAGE_CHARS: Joi.number().default(2000),
  AI_CHAT_CONTEXT_MESSAGES: Joi.number().default(20),
  AI_CHAT_CONTEXT_CHARS: Joi.number().default(12000),
  AI_CHAT_HISTORY_PAGE_SIZE: Joi.number().default(50),
  AI_CHAT_MAX_PAGE_SIZE: Joi.number().default(200),
  AI_CHAT_RATE_WINDOW_MS: Joi.number().default(60000),
  AI_CHAT_RATE_MAX: Joi.number().default(20),
  AI_HISTORY_RATE_MAX: Joi.number().default(120),

  // Admin credentials (used once by seed script)
  ADMIN_EMAIL: Joi.string().email().default('admin@eblood.example'),
  ADMIN_PASSWORD: Joi.string().default('admin123'),

  // Configuration
  MAX_UPLOAD_MB: Joi.number().default(10),
  DEFAULT_MATCH_RADIUS_KM: Joi.number().default(10),

  // Khalti Payment (optional)
  KHALTI_ENABLED: Joi.boolean().default(false),
  KHALTI_SECRET_KEY: Joi.string()
}).unknown();

const { error, value: envVars } = envSchema.validate(process.env);

if (error) {
  console.error('ERROR: Invalid environment variables:', error.details);
  process.exit(1);
}

// Write validated values (including defaults, e.g. JWT_EXPIRES_IN, SMTP_PORT)
// so every module that reads process.env sees a usable value.
for (const [key, value] of Object.entries(envVars)) {
  if (process.env[key] === undefined && value !== undefined) {
    process.env[key] = String(value);
  }
}

module.exports = {
  env: envVars,
  validate: (extraSchema) => {
    if (extraSchema) {
      const { error: extraError } = envSchema.validate(extraSchema);
      if (extraError) {
        console.error('ERROR: Extra environment validation failed:', extraError.details);
        process.exit(1);
      }
    }
    return true;
  }
};