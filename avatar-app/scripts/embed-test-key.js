const fs = require('node:fs');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const sourcePath = path.join(appRoot, '.local-voice-service-token');
const outputPath = path.join(appRoot, 'src', 'embeddedVoiceService.generated.ts');

const entries = fs.existsSync(sourcePath)
  ? fs.readFileSync(sourcePath, 'utf8').split(/\r?\n/)
  : [];
function readValue(name) {
  const line = entries.find((entry) => new RegExp(`^\\s*${name}\\s*=`).test(entry));
  let value = line?.replace(new RegExp(`^\\s*${name}\\s*=\\s*`), '').trim();
  if (value?.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  if (value?.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
  return value;
}

const token = process.env.VOICE_SERVICE_TOKEN?.trim() || readValue('VOICE_SERVICE_TOKEN');
if (!token || /\s|[,;]/.test(token)) {
  throw new Error('VOICE_SERVICE_TOKEN is missing. Set it in the environment or in .local-voice-service-token.');
}

fs.writeFileSync(outputPath, `// Generated locally for internal testing. Do not commit this file.\nexport const EMBEDDED_VOICE_SERVICE_TOKEN = ${JSON.stringify(token)};\n`);
console.log('Prepared the internal voice service token for the Android build.');
