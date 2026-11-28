const fs = require('fs');
const f = 'routes/certificates.js';
let s = fs.readFileSync(f, 'utf8');
s = s.replace(/\('\/\/ /g, "('/").replace(/\('\/\//g, "('/");
fs.writeFileSync(f, s);
console.log('done');