const { Pool } = require('pg');
require('dotenv').config();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const tables = ['user_profiles', 'donor_profiles', 'hospitals', 'blood_banks', 'ngos', 'donations', 'certificates', 'donation_camps', 'camp_registrations', 'rewards', 'reward_transactions', 'notifications', 'notification_preferences', 'audit_logs', 'device_tokens', 'blood_bank_stock', 'org_documents', 'org_accounts', 'stock_alerts', 'event_reminders', 'email_unsubscribe', 'email_queue', 'ai_conversations', 'ai_messages', 'donor_matches', 'blood_request_status_history', 'blood_inventory_transactions', 'drivers', 'transport_deliveries', 'delivery_tracking'];

pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)", [tables])
  .then(r => console.log(r.rows.map(t => t.table_name).sort().join(', ')))
  .finally(() => pool.end());