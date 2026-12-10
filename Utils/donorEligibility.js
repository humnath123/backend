/**
 * Shared donor eligibility utilities.
 * Centralizes the donation interval logic used across the application.
 */

const pool = require('../Database/pg.js').getPool();

/**
 * Default donation interval in days (whole blood).
 * Can be overridden via DONATION_INTERVAL_DAYS environment variable.
 */
const DEFAULT_DONATION_INTERVAL_DAYS = parseInt(process.env.DONATION_INTERVAL_DAYS, 10) || 56;

/**
 * Get the donation interval for a specific component.
 * Whole blood: 56 days (8 weeks)
 * Platelets: 7 days (can donate more frequently)
 * Plasma: 28 days (4 weeks)
 * RBC (double red cells): 112 days (16 weeks)
 *
 * @param {string} component - Blood component type
 * @returns {number} Interval in days
 */
function getDonationIntervalDays(component) {
  const intervals = {
    WHOLE_BLOOD: 56,
    PLATELETS: 7,
    PLASMA: 28,
    RBC: 112,
    'RED_CELLS': 112,
  };
  return intervals[component?.toUpperCase()] ?? DEFAULT_DONATION_INTERVAL_DAYS;
}

/**
 * Check if a donor is eligible to donate based on their last donation date.
 * Uses the component-specific interval if provided, otherwise uses the default.
 *
 * @param {Date|null} lastDonationDate - Date of last donation (null if never donated)
 * @param {string} [component] - Blood component type for component-specific interval
 * @param {number} [customIntervalDays] - Custom interval override
 * @returns {boolean} True if eligible to donate
 */
function isDonorEligible(lastDonationDate, component = null, customIntervalDays = null) {
  if (!lastDonationDate) return true;

  const intervalDays = customIntervalDays ?? getDonationIntervalDays(component);
  const lastDonation = new Date(lastDonationDate);
  const nextEligibleDate = new Date(lastDonation);
  nextEligibleDate.setDate(nextEligibleDate.getDate() + intervalDays);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return today >= nextEligibleDate;
}

/**
 * Get the next eligible donation date for a donor.
 *
 * @param {Date|null} lastDonationDate - Date of last donation (null if never donated)
 * @param {string} [component] - Blood component type for component-specific interval
 * @param {number} [customIntervalDays] - Custom interval override
 * @returns {Date|null} Next eligible date, or null if never donated
 */
function getNextEligibleDate(lastDonationDate, component = null, customIntervalDays = null) {
  if (!lastDonationDate) return null;

  const intervalDays = customIntervalDays ?? getDonationIntervalDays(component);
  const lastDonation = new Date(lastDonationDate);
  const nextEligibleDate = new Date(lastDonation);
  nextEligibleDate.setDate(nextEligibleDate.getDate() + intervalDays);

  return nextEligibleDate;
}

/**
 * Get the next eligible donation date from database for a user.
 * Uses the GREATEST of:
 * 1. User's last_donation_date + interval
 * 2. donor_profiles.next_eligible_date (if exists)
 *
 * @param {import('pg').PoolClient} client - Database client (for transaction support)
 * @param {number} userId - User ID
 * @param {number} [intervalDays] - Custom interval override (default from env)
 * @returns {Promise<Date|null>} Next eligible date
 */
async function getNextEligibleDateFromDb(client, userId, intervalDays = DEFAULT_DONATION_INTERVAL_DAYS) {
  const runner = client || pool;
  const r = await runner.query(
    `SELECT GREATEST(
              u.last_donation_date + ($2 || ' days')::interval,
              COALESCE(dp.next_eligible_date, u.last_donation_date + ($2 || ' days')::interval)
            ) AS next_eligible
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       WHERE u.user_id = $1`,
    [userId, intervalDays]
  );
  return r.rows.length ? r.rows[0].next_eligible : null;
}

/**
 * Check if a donor is eligible to donate on a specific date.
 *
 * @param {Date} scheduledDate - Date to check eligibility for
 * @param {number} userId - User ID
 * @param {import('pg').PoolClient} [client] - Optional transaction client
 * @returns {Promise<{eligible: boolean, nextEligibleDate: Date|null}>}
 */
async function checkEligibilityForDate(scheduledDate, userId, client = null) {
  const runner = client || pool;
  const nextEligible = await getNextEligibleDateFromDb(runner, userId);
  const scheduled = new Date(scheduledDate);
  scheduled.setHours(0, 0, 0, 0);

  if (!nextEligible) return { eligible: true, nextEligibleDate: null };

  const nextEligibleDay = new Date(nextEligible);
  nextEligibleDay.setHours(0, 0, 0, 0);

  return {
    eligible: scheduled >= nextEligibleDay,
    nextEligibleDate: nextEligibleDay,
  };
}

/**
 * SQL fragment for filtering eligible donors in queries.
 * Usage: add to WHERE clause in donor matching queries.
 *
 * @param {string} [alias] - Table alias for users table (default 'u')
 * @param {number} [intervalDays] - Custom interval (default from env)
 * @returns {string} SQL WHERE fragment
 */
function getEligibilitySqlFragment(alias = 'u', intervalDays = DEFAULT_DONATION_INTERVAL_DAYS) {
  return `(${alias}.last_donation_date IS NULL OR ${alias}.last_donation_date <= CURRENT_DATE - INTERVAL '${intervalDays} days')`;
}

/**
 * Validate appointment scheduling against donor eligibility.
 * Throws an error if the donor is not eligible.
 *
 * @param {import('pg').PoolClient} client - Transaction client
 * @param {number} userId - Donor user ID
 * @param {Date|string} scheduledAt - Proposed appointment date
 * @throws {Error} With status 409 if not eligible
 */
async function validateDonorEligibility(client, userId, scheduledAt) {
  const { eligible, nextEligibleDate } = await checkEligibilityForDate(scheduledAt, userId, client);

  if (!eligible) {
    const err = new Error(`You can donate again from ${nextEligibleDate.toISOString().slice(0, 10)}.`);
    err.status = 409;
    err.code = 'NOT_ELIGIBLE';
    err.nextEligibleDate = nextEligibleDate.toISOString();
    throw err;
  }
}

module.exports = {
  DEFAULT_DONATION_INTERVAL_DAYS,
  getDonationIntervalDays,
  isDonorEligible,
  getNextEligibleDate,
  getNextEligibleDateFromDb,
  checkEligibilityForDate,
  getEligibilitySqlFragment,
  validateDonorEligibility,
};