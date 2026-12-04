const { query } = require('../Database/pg.js');
const differentiators = require('../Models/differentiators');

/**
 * Blood demand forecasting.
 *
 * Deliberately arithmetic rather than a black box: demand for a group over the
 * next N days is the recent daily average adjusted by the month-over-month
 * trend, with the current available supply subtracted to show the likely
 * shortfall. Every number that goes in is stored in `basis`, so any prediction
 * can be explained on screen.
 *
 * Where history is too thin to say anything useful the row is marked
 * insufficientData instead of pretending to be a prediction.
 */

const MIN_HISTORY_DAYS = parseInt(process.env.FORECAST_MIN_HISTORY_DAYS, 10) || 30;

/**
 * @param {{ horizonDays?: number, district?: string|null }} options
 * @returns {Promise<{ forecasts: Array, generatedAt: string, district: string }>}
 */
async function computeForecasts({ horizonDays = 7, district = null } = {}) {
  // Request demand per group over the last 90 days.
  let history;
  let districtApplied = false;

  const baseSql = `
    SELECT br.blood_group,
           COUNT(*) FILTER (WHERE br.created_at >= CURRENT_DATE - 30)::int AS last_30,
           COUNT(*) FILTER (WHERE br.created_at >= CURRENT_DATE - 60
                              AND br.created_at < CURRENT_DATE - 30)::int AS prev_30,
           COUNT(*) FILTER (WHERE br.created_at >= CURRENT_DATE - 90)::int AS last_90,
           MIN(br.created_at) AS first_request_at
    FROM blood_requests br
    %JOIN%
    WHERE br.created_at >= CURRENT_DATE - 90
    GROUP BY br.blood_group
  `;

  if (district) {
    try {
      history = await query(baseSql.replace('%JOIN%', 'JOIN hospitals h ON h.id = br.hospital_id AND h.district = $1'), [district]);
      districtApplied = true;
    } catch (err) {
      // hospitals.district may not exist in this deployment; fall back to all.
      history = await query(baseSql.replace('%JOIN%', ''));
      districtApplied = false;
    }
  } else {
    history = await query(baseSql.replace('%JOIN%', ''));
  }

  // What is available right now, per group.
  const supply = await query(
    `SELECT blood_group, COUNT(*)::int AS available_units
     FROM blood_units WHERE status = 'AVAILABLE'
     GROUP BY blood_group`
  ).catch(() => ({ rows: [] }));

  const supplyByGroup = Object.fromEntries(supply.rows.map((r) => [r.blood_group, r.available_units]));

  const groups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
  const historyByGroup = Object.fromEntries(history.rows.map((r) => [r.blood_group, r]));

  const rows = groups.map((bloodGroup) => {
    const row = historyByGroup[bloodGroup] || { last_30: 0, prev_30: 0, last_90: 0, first_request_at: null };

    const historyDays = row.first_request_at
      ? Math.min(90, Math.ceil((Date.now() - new Date(row.first_request_at).getTime()) / 864e5))
      : 0;

    const dailyRate = row.last_30 / 30;
    const trend = row.prev_30 > 0 ? row.last_30 / row.prev_30 : 1;
    const clampedTrend = Math.max(0.5, Math.min(2, trend));

    const predictedUnits = Number((dailyRate * clampedTrend * horizonDays).toFixed(1));
    const availableUnits = supplyByGroup[bloodGroup] || 0;

    const confidence = Number(
      Math.min(0.95, Math.max(0.05, (historyDays / 90) * 0.8 + (row.last_30 > 0 ? 0.15 : 0))).toFixed(2)
    );

    const insufficientData = historyDays < MIN_HISTORY_DAYS;

    return {
      district: districtApplied ? district : 'ALL',
      bloodGroup,
      horizonDays,
      predictedUnits,
      confidence,
      basis: {
        requestsLast30Days: row.last_30,
        requestsPrevious30Days: row.prev_30,
        requestsLast90Days: row.last_90,
        historyDays,
        dailyRate: Number(dailyRate.toFixed(3)),
        trendFactor: Number(clampedTrend.toFixed(2)),
        availableUnits,
        projectedShortfallUnits: Number(Math.max(0, predictedUnits - availableUnits).toFixed(1)),
        districtApplied,
        insufficientData,
        minHistoryDays: MIN_HISTORY_DAYS,
      },
    };
  });

  const saved = await differentiators.saveForecasts(rows);

  return {
    district: districtApplied ? district : 'ALL',
    horizonDays,
    generatedAt: new Date().toISOString(),
    saved,
    forecasts: rows.sort((a, b) => b.basis.projectedShortfallUnits - a.basis.projectedShortfallUnits),
  };
}

/**
 * Shortage view for one stock holder: predicted need vs what is on the shelf.
 * @param {{ available: Record<string, number>, horizonDays?: number }} params
 */
async function shortageForStock({ available = {}, horizonDays = 7 } = {}) {
  const { forecasts } = await computeForecasts({ horizonDays });

  return forecasts
    .map((f) => ({
      bloodGroup: f.bloodGroup,
      horizonDays,
      predictedUnits: f.predictedUnits,
      availableUnits: available[f.bloodGroup] ?? f.basis.availableUnits,
      shortfallUnits: Number(
        Math.max(0, f.predictedUnits - (available[f.bloodGroup] ?? f.basis.availableUnits)).toFixed(1)
      ),
      confidence: f.confidence,
      insufficientData: f.basis.insufficientData,
    }))
    .filter((row) => row.shortfallUnits > 0)
    .sort((a, b) => b.shortfallUnits - a.shortfallUnits);
}

module.exports = { computeForecasts, shortageForStock, MIN_HISTORY_DAYS };
