/**
 * Progressive web app checks.
 *
 * Verifies the three claims an installable, local-only password manager makes:
 * that it declares itself installable, that it genuinely runs with the network
 * removed, and that the vault is still there on the other side.
 *
 *   npm run build && npm run preview &
 *   node e2e/pwa.mjs
 */

const playwrightModule = process.env.PLAYWRIGHT_MODULE ?? 'playwright';
const { chromium } = await import(playwrightModule).then((m) => m.default ?? m);

const BASE = process.env.BASE ?? 'http://localhost:4173';
const MASTER = 'Zürich-Ω-master-2026';
const SHOTS = process.env.SHOT_DIR;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();

const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

const shot = (name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const step = (...args) => console.log('·', ...args);

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });

  // --- the manifest must exist, parse, and point at icons that resolve ---
  const manifestHref = await page.getAttribute('link[rel="manifest"]', 'href');
  if (!manifestHref) throw new Error('no manifest link in the document');
  const manifest = await page.evaluate(async (href) => {
    const response = await fetch(href);
    return { ok: response.ok, body: await response.json() };
  }, manifestHref);
  if (!manifest.ok) throw new Error('manifest did not load');

  for (const field of ['name', 'short_name', 'start_url', 'display', 'icons']) {
    if (!manifest.body[field]) throw new Error(`manifest is missing ${field}`);
  }
  if (manifest.body.display !== 'standalone') {
    throw new Error(`display is ${manifest.body.display}, expected standalone`);
  }
  const purposes = manifest.body.icons.map((icon) => icon.purpose);
  if (!purposes.includes('maskable')) throw new Error('no maskable icon declared');
  step(`manifest declares ${manifest.body.icons.length} icons, one maskable`);

  for (const icon of manifest.body.icons) {
    const status = await page.evaluate(async (src) => (await fetch(src)).status, icon.src);
    if (status !== 200) throw new Error(`icon ${icon.src} returned ${status}`);
  }
  const appleStatus = await page.evaluate(
    async () => (await fetch('/apple-touch-icon.png')).status,
  );
  if (appleStatus !== 200) throw new Error('apple-touch-icon is missing');
  step('every declared icon resolves, apple-touch-icon included');

  // --- the service worker must install and precache ---
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null || true);
  const registered = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.state ?? 'none';
  });
  if (registered !== 'activated') throw new Error(`service worker state: ${registered}`);
  step('service worker activated');

  // --- create a vault while online ---
  await page.getByPlaceholder('············').fill(MASTER);
  await page.locator('input.secret-input').nth(1).fill(MASTER);
  await page.getByText('I understand there is no recovery.').click();
  await page.getByRole('button', { name: 'Create vault' }).click();
  await page.waitForSelector('text=The vault is open', { timeout: 60000 });

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Service name').fill('Offline Ωmega');
  await page.getByRole('button', { name: 'Use this password' }).click();
  const password = await page.locator('input.secret-input').first().inputValue();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForSelector('text=Offline Ωmega');
  step('vault created with one item while online');

  // Durability: Chromium grants this silently to engaged or installed origins.
  const persisted = await page.evaluate(() => navigator.storage.persisted());
  step(`persistent storage: ${persisted ? 'granted' : 'not granted (best-effort)'}`);

  // Reload once so the service worker is controlling this page.
  await page.reload({ waitUntil: 'networkidle' });
  const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null);
  if (!controlled) throw new Error('page is not controlled by the service worker');
  step('page is under service worker control');

  // --- pull the network out ---
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Unlock the vault on this device', { timeout: 30000 });
  step('app loaded from cache with the network offline');
  await shot('pwa-01-offline-locked');

  await page.getByPlaceholder('············').fill(MASTER);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.waitForSelector('text=Offline Ωmega', { timeout: 60000 });
  step('vault unlocked offline — Argon2id ran from cache');

  await page.getByText('Offline Ωmega').click();
  const restored = await page.locator('input.secret-input').first().inputValue();
  if (restored !== password) throw new Error('the item did not survive the offline reload');
  step('item intact offline');
  await shot('pwa-02-offline-unlocked');

  // Adding an item offline must also work: there is no server to be absent.
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Service name').fill('Written while offline');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForSelector('text=Written while offline');
  step('wrote a new item with no network at all');

  await context.setOffline(false);

  // --- the install offer ---
  // Headless Chromium never fires beforeinstallprompt, so the event is
  // synthesised. This exercises our handler, not the browser's heuristics.
  const accepted = await page.evaluate(() => {
    let promptCalled = false;
    const event = new Event('beforeinstallprompt');
    Object.assign(event, {
      prompt: () => {
        promptCalled = true;
        return Promise.resolve();
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(event);
    Object.defineProperty(window, '__promptCalled', { get: () => promptCalled });
    return true;
  });
  if (!accepted) throw new Error('could not synthesise the install event');

  await page.waitForSelector('text=Install UniPass to keep it on this device', {
    timeout: 5000,
  });
  step('install offer appeared when the browser made one available');
  await shot('pwa-03-install-offer');

  await page.getByRole('button', { name: 'Install', exact: true }).click();
  if (!(await page.evaluate(() => window.__promptCalled))) {
    throw new Error('the Install button did not call the browser prompt');
  }
  step('Install button triggers the browser prompt');

  // --- durability is reported in Settings, whatever the answer is ---
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.waitForSelector('text=STORAGE DURABILITY');
  const durability = await page
    .locator('text=/persistent|best-effort|durability unknown/')
    .first()
    .innerText();
  step(`Settings reports durability as: ${durability.trim()}`);
  await shot('pwa-04-settings-storage');

  if (consoleErrors.length > 0) {
    throw new Error(`console errors:\n${consoleErrors.join('\n')}`);
  }
  console.log('\nALL PWA CHECKS PASSED');
} finally {
  await browser.close();
}
