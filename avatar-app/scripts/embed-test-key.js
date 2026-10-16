const fs = require('node:fs');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const sourcePath = path.join(appRoot, '.local-openai-key.backup');
const outputPath = path.join(appRoot, 'src', 'embeddedKey.generated.ts');

if (!fs.existsSync(sourcePath)) {
  throw new Error('Missing .local-openai-key.backup. Add OPENAI_API_KEY to that ignored file before building the internal APK.');
}

const entries = fs.readFileSync(sourcePath, 'utf8').split(/\r?\n/);
function readValue(name) {
  const line = entries.find((entry) => new RegExp(`^\\s*${name}\\s*=`).test(entry));
  let value = line?.replace(new RegExp(`^\\s*${name}\\s*=\\s*`), '').trim();
  if (value?.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  if (value?.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
  return value;
}

const primaryKey = readValue('OPENAI_API_KEY');
const legacyValue = readValue('AVATAR_ACCESS_TOKENS');
const key = primaryKey?.startsWith('sk-') ? primaryKey : legacyValue?.startsWith('sk-') ? legacyValue : null;
if (!key || /\s|[,;]/.test(key)) {
  throw new Error('OPENAI_API_KEY is missing or invalid in .local-openai-key.backup.');
}

fs.writeFileSync(outputPath, `// Generated locally for internal testing. Do not commit this file.\nexport const EMBEDDED_API_KEY = ${JSON.stringify(key)};\n`);
console.log('Prepared the internal testing key for the Android build.');
