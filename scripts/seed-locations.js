/**
 * Seed Nepal location data from a verifiable public dataset.
 * Source: sagautam5/local-states-nepal (dataset/alldataset/en.json)
 *   Nested Province -> District -> Municipality -> Wards.
 * Verifies totals: 7 provinces, 77 districts, 753 municipalities, 6743 wards.
 * Run: node scripts/seed-locations.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const toArr = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
const SOURCE = 'https://raw.githubusercontent.com/sagautam5/local-states-nepal/master/dataset/alldataset/en.json';
const CATEGORY = { 1: 'Metropolitan City', 2: 'Sub Metropolitan City', 3: 'Municipality', 4: 'Rural Municipality' };

(async () => {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error('Dataset download failed: ' + res.status);
  const provinces = toArr(await res.json());

  let nProv = 0, nDist = 0, nMun = 0, nWard = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const p of provinces) {
      await client.query('INSERT INTO provinces (id, name) VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name', [p.id, p.name]);
      nProv++;
      for (const d of toArr(p.districts)) {
        await client.query('INSERT INTO districts (id, province_id, name) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET province_id = EXCLUDED.province_id, name = EXCLUDED.name', [d.id, d.province_id, d.name]);
        nDist++;
        for (const m of toArr(d.municipalities)) {
          const wards = Array.isArray(m.wards) ? m.wards : [];
          await client.query(
            `INSERT INTO municipalities (id, district_id, name, type, ward_count)
             VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (id) DO UPDATE SET district_id = EXCLUDED.district_id, name = EXCLUDED.name, type = EXCLUDED.type, ward_count = EXCLUDED.ward_count`,
            [m.id, m.district_id, m.name, CATEGORY[m.category_id] || 'Local Level', wards.length]
          );
          nMun++;
          nWard += wards.length;
        }
      }
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  const counts = await pool.query(
    `SELECT (SELECT COUNT(*) FROM provinces) p,
            (SELECT COUNT(*) FROM districts) d,
            (SELECT COUNT(*) FROM municipalities) m,
            (SELECT COALESCE(SUM(ward_count),0) FROM municipalities) w`
  );
  const c = counts.rows[0];
  console.log('Inserted -> provinces', nProv, 'districts', nDist, 'municipalities', nMun, 'wards', nWard);
  console.log('DB totals ->', c);
  const expected = { p: 7, d: 77, m: 753, w: 6743 };
  const ok = c.p == expected.p && c.d == expected.d && c.m == expected.m && c.w == expected.w;
  console.log(ok ? 'VERIFIED: totals match 7/77/753/6743. Source: ' + SOURCE : 'MISMATCH vs expected ' + JSON.stringify(expected));
  await pool.end();
})().catch((e) => { console.error('SEED ERROR:', e.message); process.exit(1); });