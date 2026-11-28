const fs = require('fs');
const f = 'routes/certificates.js';
let s = fs.readFileSync(f, 'utf8');
s = s.replace(/router\.(get|post|put|delete)\('\/certificates/g, "router.$1('/");
fs.writeFileSync(f, s);
console.log('done');