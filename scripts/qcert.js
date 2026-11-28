require('dotenv').config();
const p = require('../Database/pg.js').getPool();
p.query('SELECT certificate_id, donor_id, revoked, qr FROM certificates ORDER BY issued_date DESC LIMIT 3')
  .then(r => { console.log(JSON.stringify(r.rows, null, 2)); p.end(); })
  .catch(e => { console.error(e.message); p.end(); });