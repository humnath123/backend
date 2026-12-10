/**
 * Jest global setup - loads test environment variables
 * This runs before all test suites
 */

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

// Load .env.test before any other module imports
const testEnvPath = path.resolve(__dirname, '.env.test');
if (fs.existsSync(testEnvPath)) {
  dotenv.config({ path: testEnvPath, override: true });
} else {
  console.warn('Warning: .env.test not found, using defaults');
}

// Set test-specific defaults that might not be in .env.test
process.env.NODE_ENV = 'test';
process.env.PORT = '0';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'test-password';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-testing-only';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-jwt-refresh-secret-key-for-testing-only';
process.env.NVIDIA_API_KEY = process.env.NVIDIA_API_KEY || 'test-nvidia-key';
process.env.SMTP_USER = process.env.SMTP_USER || 'test@example.com';
process.env.SMTP_PASS = process.env.SMTP_PASS || 'test-password';
process.env.MAIL_FROM = process.env.MAIL_FROM || 'test@example.com';