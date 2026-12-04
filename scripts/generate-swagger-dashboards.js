/**
 * Adds the dashboard routers to swagger.json.
 *
 * The routers are loaded directly (no database connection is opened at require
 * time) and their routes are turned into OpenAPI path entries, so the docs can
 * never drift from the code. Re-runnable: existing entries are replaced.
 *
 * Run: node scripts/generate-swagger-dashboards.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SWAGGER_PATH = path.join(ROOT, 'swagger.json');

/** mount prefix -> { file, tag, description } */
const ROUTERS = [
  {
    prefix: '/api',
    file: '../routes/patient.js',
    tag: 'Patient and Donor',
    description: 'Saved hospitals, emergency contacts, donation appointments, privacy, activity, donor responses, nearby centres and eligibility.',
  },
  {
    prefix: '/api',
    file: '../routes/support.js',
    tag: 'Support',
    description: 'Support tickets, feedback and the FAQ.',
  },
  {
    prefix: '/api/hospital',
    file: '../routes/hospital.js',
    tag: 'Hospital Dashboard',
    description: 'Profile, analytics, branches, staff and permissions, appointments, transfers, stock alerts, reports and audit logs.',
  },
  {
    prefix: '/api/bloodbank',
    file: '../routes/bloodbank.js',
    tag: 'Blood Bank Dashboard',
    description: 'Unit level stock with barcode/QR, status transitions, cold chain, crossmatch, reservations, supply requests and shortage forecast.',
  },
  {
    prefix: '/api/ngo',
    file: '../routes/ngo.js',
    tag: 'NGO Dashboard',
    description: 'Camps, volunteers, attendance, targets, partnerships, campaign analytics and financial transparency.',
  },
  {
    prefix: '/api/organization',
    file: '../routes/organization.js',
    tag: 'Organization Dashboard',
    description: 'Members, campaigns, participation, impact and CSR reports, bulk invitations and announcements.',
  },
  {
    prefix: '/api/admin',
    file: '../routes/adminPlatform.js',
    tag: 'Platform Admin',
    description: 'Accounts, notification templates, platform settings, complaints queue, escalations and system health.',
  },
  {
    prefix: '/api',
    file: '../routes/differentiators.js',
    tag: 'Differentiators',
    description: 'Scored donor matching, connected stock network, signed donor identity, demand forecasts and emergency broadcasts.',
  },
  {
    prefix: '/api',
    file: '../routes/preferences.js',
    tag: 'Preferences and Profile',
    description: 'Shared appearance (dark/light mode), language, accessibility preferences and profile updates across all roles.',
  },
];

const { ok: _unused } = { ok: null };

const swagger = JSON.parse(fs.readFileSync(SWAGGER_PATH, 'utf8'));
swagger.paths = swagger.paths || {};
swagger.tags = swagger.tags || [];
swagger.components = swagger.components || {};
swagger.components.securitySchemes = swagger.components.securitySchemes || {
  bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
};

let added = 0;

for (const router of ROUTERS) {
  if (!swagger.tags.some((t) => t.name === router.tag)) {
    swagger.tags.push({ name: router.tag, description: router.description });
  }

  const expressRouter = require(path.join(__dirname, router.file));
  const routes = (expressRouter.stack || []).filter((layer) => layer.route);

  for (const layer of routes) {
    const openApiPath = router.prefix + layer.route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    swagger.paths[openApiPath] = swagger.paths[openApiPath] || {};

    const paramNames = [...layer.route.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]);

    for (const method of Object.keys(layer.route.methods)) {
      swagger.paths[openApiPath][method] = {
        tags: [router.tag],
        summary: `${method.toUpperCase()} ${router.prefix}${layer.route.path}`,
        security: [{ bearerAuth: [] }],
        parameters: paramNames.map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        })),
        responses: {
          200: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' } } } },
          400: { description: 'Validation error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          401: { description: 'Not authenticated', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          403: { description: 'Wrong role or not the owner', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          404: { description: 'Not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      };
      added += 1;
    }
  }
}

fs.writeFileSync(SWAGGER_PATH, `${JSON.stringify(swagger, null, 2)}\n`, 'utf8');
console.log(`swagger.json updated: ${added} operation(s), ${Object.keys(swagger.paths).length} path(s) total`);
