const fs = require('node:fs');
const path = require('node:path');

const apiBaseUrl = process.env.APP_API_BASE_URL || 'http://localhost:4001/api';
const filePath = path.join(process.cwd(), 'public', 'runtime-config.js');

const content = `window.__LOCK_AND_EARN_CONFIG__ = ${JSON.stringify({ apiBaseUrl }, null, 2)};\n`;

fs.mkdirSync(path.dirname(filePath), { recursive: true });
fs.writeFileSync(filePath, content);

console.log(`Wrote runtime config with APP_API_BASE_URL=${apiBaseUrl}`);
