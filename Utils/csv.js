/**
 * Minimal CSV writer for the downloadable report endpoints.
 *
 * Values are quoted when they contain a comma, quote, newline or leading /
 * trailing space, and embedded quotes are doubled, which is what spreadsheet
 * applications expect.
 */

/**
 * @param {Array<Object>} rows
 * @param {Array<{ key: string, header: string }>|null} [columns] explicit order
 * @returns {string}
 */
function toCsv(rows, columns = null) {
  if (!rows || !rows.length) return '';

  const cols = columns || Object.keys(rows[0]).map((key) => ({ key, header: key }));

  const escape = (value) => {
    if (value === null || value === undefined) return '';
    let text = value instanceof Date ? value.toISOString() : String(value);

    // Prevent spreadsheet formula injection from user supplied text.
    if (/^[=+\-@]/.test(text)) text = `'${text}`;

    if (/[",\n\r]/.test(text) || text !== text.trim()) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  };

  const header = cols.map((c) => escape(c.header)).join(',');
  const lines = rows.map((row) => cols.map((c) => escape(row[c.key])).join(','));
  return [header, ...lines].join('\r\n');
}

/**
 * Send a CSV download.
 * @param {import('express').Response} res
 * @param {string} filename
 * @param {string} csv
 */
function sendCsv(res, filename, csv) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(csv);
}

module.exports = { toCsv, sendCsv };
