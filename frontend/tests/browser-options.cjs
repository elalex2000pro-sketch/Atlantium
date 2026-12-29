const path = require('node:path');
const { chromium } = require('playwright-core');
const auditDir = process.env.SMOKE_AUDIT_DIR;
const webDirectory = auditDir ? path.join(auditDir, 'web') : path.resolve(__dirname, '..');

// Usa el mismo navegador para los contextos normales y para el perfil instalable de la PWA.
function browserOptions({ defaultChannel = 'chrome', persistent = false, executablePath = process.env.SMOKE_BROWSER_EXECUTABLE_PATH } = {}) {
  if (executablePath) return { executablePath };
  const channel = process.env.SMOKE_BROWSER_CHANNEL || defaultChannel;
  return channel === 'chromium' && !persistent ? {} : { channel };
}

async function launchBrowser(options) {
  const browser = await chromium.launch({ headless: true, ...browserOptions(options) });
  return auditDir ? require('./audit/probe.cjs').auditBrowser(browser, auditDir) : browser;
}

module.exports = { browserOptions, launchBrowser, webDirectory };
