// Prints the Chrome extension ID derived from the "key" in extension/manifest.json.
// ID = first 32 hex chars of sha256(DER public key), each hex digit 0-f mapped to a-p.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const manifestPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'manifest.json');
const { key } = JSON.parse(readFileSync(manifestPath, 'utf8'));
const hex = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
const id = [...hex].map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
console.log(id);
