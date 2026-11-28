const fs = require('fs');
const dir = 'Models';
const re = /const \{ Pool \} = require\('pg'\);\s*const pool = new Pool\(\{[\s\S]*?\}\);/;
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.js')) continue;
  const fp = dir + '/' + f;
  let s = fs.readFileSync(fp, 'utf8');
  if (re.test(s)) {
    s = s.replace(re, "const pool = require('../Database/pg.js').getPool();");
    fs.writeFileSync(fp, s);
    console.log('updated', f);
  } else {
    console.log('skip', f);
  }
}