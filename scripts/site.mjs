// Builds the browser version into dist-site/. Publish that folder on any static host.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import './vendor.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'dist-site');
const at = (...parts) => path.join(out, ...parts);
rmSync(out, { recursive: true, force: true });
cpSync(path.join(root, 'app'), out, { recursive: true });
// The phone page sits at the top so its links work whether or not the host trims ".html".
cpSync(at('phone/index.html'), at('phone.html'));
cpSync(at('phone/phone.js'), at('phone.js'));
cpSync(at('ui/icons.js'), at('icons.js'));
rmSync(at('phone'), { recursive: true });
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) cpSync(path.join(root, file), at(file));
// Only the website may contact the service that introduces the phone and the laptop.
const service = "connect-src 'self' https://0.peerjs.com wss://0.peerjs.com", page = readFileSync(at('index.html'), 'utf8');
if (!page.includes("connect-src 'self'")) throw new Error('index.html has no connect-src rule');
writeFileSync(at('index.html'), page.replace("connect-src 'self'", service));
writeFileSync(at('phone.html'), readFileSync(at('phone.html'), 'utf8').replace('<title>',
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src blob:; ${service}; base-uri 'none'">\n<title>`));
console.log('Built dist-site/');
