require('dotenv').config();

process.on('unhandledRejection', (e) => console.error('UnhandledRejection:', (e && e.message) || e));
process.on('uncaughtException', (e) => console.error('UncaughtException:', (e && e.message) || e));

const express = require('express');
const Joi = require('joi');
const { initDatabase, closePool } = require('../Database/pg.js');

// Environment validation
const validateResult = require('../Middleware/validateEnv').validate(process.env);
if (validateResult !== true) {
  console.error('Invalid environment variables', validateResult);
  process.exit(1);
}

const env = validateResult;

// Oracle connection string format validated in validateEnv middleware
// No duplicate check needed here

const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const swaggerDocument = require('../swagger.json');
const { initializeFirebase } = require('./firebase');

const { healthCheck: healthCheckHandler } = require('../Middleware/healthCheck');
const authRouter = require('../routes/auth');
const hospitalRouter = require('../routes/hospitals');
const adminRouter = require('../routes/admin');
const bloodRequestRouter = require('../routes/blood-requests');
const donorMatchRouter = require('../routes/donor-matching');
const certificateRouter = require('../routes/certificates');
const transportationRouter = require('../routes/transportation');
const eventsRouter = require('../routes/events');
const inventoryRouter = require('../routes/inventory');
const aiRouter = require('../routes/ai');
const customerRouter = require('../routes/customer');
const hospitalAdminRouter = require('../routes/hospital-admin');
const orgsRouter = require('../routes/orgs');
const locationsRouter = require('../routes/locations');
const forgotPasswordRouter = require('../routes/forgot-password');
const donorRouter = require('../routes/donor');
const notificationsRouter = require('../routes/notifications');
const adminAnalyticsRouter = require('../routes/adminAnalytics');
const aiKnowledgeRouter = require('../routes/aiKnowledge');
const localizationRouter = require('../routes/localization');
const emailRouter = require('../routes/email');
const adminPromoCodesRouter = require('../routes/adminPromoCodes');
const emailService = require('../services/email');
const availabilityRouter = require('../routes/availability');
const deliveriesRouter = require('../routes/deliveries');
const businessRouter = require('../routes/business');
const patientRouter = require('../routes/patient');
const supportRouter = require('../routes/support');
const hospitalDashboardRouter = require('../routes/hospital');
const bloodBankRouter = require('../routes/bloodbank');
const ngoRouter = require('../routes/ngo');
const organizationRouter = require('../routes/organization');
const adminPlatformRouter = require('../routes/adminPlatform');
const differentiatorsRouter = require('../routes/differentiators');
const preferencesRouter = require('../routes/preferences');

const app = express();

// Trust the first proxy (Render) so express-rate-limit sees the real client IP
app.set('trust proxy', 1);

// Security middleware - allow inline scripts for admin panel (served from public/admin.html)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
}));
const corsOrigin = (origin, cb) => {
  // Requests without an Origin header (mobile apps, Postman, curl, health checks) are allowed
  if (!origin) return cb(null, true);
  // Allow any http://localhost or http://localhost:port (Flutter Web local testing)
  if (/^https?:\/\/localhost(:\d+)?$/.test(origin)) return cb(null, true);
  // In production, allow explicit CORS_ORIGINS (e.g., https://your-flutter-web.firebaseapp.com)
  if (process.env.NODE_ENV === 'production') {
    const allowed = (process.env.CORS_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
    if (allowed.includes(origin)) return cb(null, true);
  } else {
    // In development, allow any origin
    return cb(null, true);
  }
  const err = new Error('Not allowed by CORS');
  err.status = 403;
  cb(err);
};
app.use(cors({ origin: corsOrigin, credentials: true }));
// Handle OPTIONS preflight for all routes
app.options('*', (req, res) => res.sendStatus(204));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per window
});
app.use(limiter);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// API routes
app.use('/api/auth', authRouter);
app.use('/api/hospitals', hospitalRouter);
app.use('/api/admin', adminRouter);
app.use('/api/blood-requests', bloodRequestRouter);
app.use('/api/donor-matching', donorMatchRouter);
app.use('/api/certificates', certificateRouter);
app.use('/api/transportation', transportationRouter);
app.use('/api/events', eventsRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/ai', aiRouter);
app.use('/api', customerRouter);
app.use('/api/donor', donorRouter);
app.use('/api', notificationsRouter);
app.use('/api/admin', adminAnalyticsRouter);
app.use('/api', aiKnowledgeRouter);
app.use('/api', localizationRouter);
app.use('/api/hospitals', hospitalAdminRouter);
app.use('/api', orgsRouter);
app.use('/api', locationsRouter);
app.use('/api/auth', forgotPasswordRouter);
app.use('/api', emailRouter);
app.use('/api/admin', adminPromoCodesRouter);
app.use('/api', availabilityRouter);
app.use('/api', deliveriesRouter);
app.use('/api', businessRouter);

// Dashboard routers (patient/donor, support, hospital, blood bank, NGO,
// organization, platform admin and the differentiators).
app.use('/api/hospital', hospitalDashboardRouter);
app.use('/api/bloodbank', bloodBankRouter);
app.use('/api/ngo', ngoRouter);
app.use('/api/organization', organizationRouter);
app.use('/api/admin', adminPlatformRouter);
app.use('/api', patientRouter);
app.use('/api', supportRouter);
app.use('/api', differentiatorsRouter);
app.use('/api', preferencesRouter);

// Root route
app.get('/', (req, res) => {
  res.json({
    status: 'success',
    message: 'e-Blood Backend API',
    docs: '/api-docs',
    health: '/health'
  });
});

// Health check route
app.get('/health', healthCheckHandler);
app.get('/api/health', healthCheckHandler);

// API docs
// The "Servers" dropdown is rebuilt per request from the host actually being
// served, so "Try it out" targets the same origin the docs were opened on
// (localhost:3000, localhost:3002, or the Render host) instead of a hard-coded
// port that only matches one environment.
const swaggerBaseDocument = {
  ...swaggerDocument,
  servers: (swaggerDocument.servers || []).length
    ? swaggerDocument.servers
    : [{ url: '/', description: 'This server' }],
};

app.use('/api-docs', swaggerUi.serve, (req, res, next) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  const document = {
    ...swaggerBaseDocument,
    servers: [
      { url: origin, description: 'This server' },
      ...(swaggerDocument.servers || []),
    ],
  };

  return swaggerUi.setup(document)(req, res, next);
});

// Admin panel
const logoPath = require('path').join(__dirname, '..', 'assets', 'eblood-logo.png');
app.get('/logo.png', (req, res) => res.sendFile(logoPath));

// Browsers request this automatically. Served from a purpose-built 64x64 icon
// (5.6 KB) rather than the full-size logo, which is 488 KB.
const faviconPath = require('path').join(__dirname, '..', 'assets', 'favicon-64.png');
app.get('/favicon.ico', (req, res) => {
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'public, max-age=604800');
  res.sendFile(faviconPath);
});
app.get('/admin', (req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(require('path').join(__dirname, '..', 'public', 'admin.html')); });

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    status: 'error',
    message: 'Not found'
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  const status = err.status || 500;
  res.status(status).json({
    status: 'error',
    message: err.message || 'Internal server error'
  });
});

const PORT = process.env.PORT || 3000;

let server;

initDatabase()
  .then(() => {
    console.log('Database pool initialized successfully');
    initializeFirebase();
    setTimeout(() => emailService.startWorker(), 2000);
    if (process.env.NODE_ENV === 'test') return;
    server = app.listen(PORT, () => {
      console.log(`e-Blood backend running on port ${PORT}`);
      console.log(`Environment: ${process.env.NODE_ENV}`);
    });
    server.timeout = 120000;
    server.keepAliveTimeout = 120000;
    server.headersTimeout = 125000;
  })
  .catch(err => {
    console.error('Failed to initialize database pool', err);
    process.exit(1);
  });

// Graceful shutdown
const shutdown = async (signal) => {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  
  try {
    await closePool();
    console.log('Database pool closed');
  } catch (err) {
    console.error('Error closing pool', err);
  }

  if (!server) {
    process.exit(0);
  }

  // Force exit after 10 seconds
  setTimeout(() => {
    console.error('Forced exit after timeout');
    process.exit(1);
  }, 10000).unref();

  server.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });

};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = app;