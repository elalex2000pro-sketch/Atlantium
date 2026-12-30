const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { inventory } = require('./inventory.cjs');

const frontend = path.resolve(__dirname, '../..');
const local = {
  SMOKE_API: 'http://127.0.0.1:8000',
  SMOKE_WEB: 'http://localhost:3000',
  NEXT_PUBLIC_API_URL: 'http://127.0.0.1:8000',
  NEXT_TELEMETRY_DISABLED: '1',
  SMOKE_WEB_MODE: 'start',
  STORAGE_BACKEND: 'local',
  ENABLE_SCHEDULER: 'false',
  GOOGLE_SHEETS_CREDENTIALS_JSON: '',
  GOOGLE_SHEETS_SPREADSHEET_ID: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  ADMIN_EMAILS: '',
  ENVIRONMENT: 'development',
};

function build() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlantium-audit-'));
  console.log('Directorio de auditoría:', dir);
  const web = path.join(dir, 'web');
  fs.mkdirSync(web);
  // Copia explícita. No copiar archivos .env, la caché ni datos de prueba anteriores.
  for (const name of [
    'src', 'public', 'next.config.mjs', 'package.json', 'package-lock.json',
    'tsconfig.json', 'postcss.config.mjs', 'tailwind.config.ts', '.eslintrc.json',
  ]) fs.cpSync(path.join(frontend, name), path.join(web, name), { recursive: true });
  fs.symlinkSync(path.join(frontend, 'node_modules'), path.join(web, 'node_modules'), 'junction');
  const data = inventory(path.join(frontend, 'src'), path.join(web, 'src'));
  assert.ok(data.routes.length && data.controls.length);
  fs.writeFileSync(path.join(dir, 'inventory.json'), JSON.stringify(data, null, 2));
  console.log('Rutas:', data.routes.length, 'Controles JSX:', data.controls.length);
  execFileSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build'], {
    cwd: web, stdio: 'inherit', env: { ...process.env, ...local },
  });
  return dir;
}

if (require.main === module) build();
module.exports = { build, frontend, local };
