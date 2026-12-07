/**
 * End-to-end smoke test.
 *
 * Unit tests prove the crypto is correct in a Node process. They cannot prove
 * that a Unicode password survives a real browser's input handling, a real
 * IndexedDB, and a real page reload -- which is where password managers
 * actually fail. This script does that, and nothing else.
 *
 *   npm i -D playwright && npx playwright install chromium
 *   npm run build && npm run preview &
 *   node e2e/smoke.mjs
 *
 * Set PLAYWRIGHT_MODULE to an absolute path if playwright lives elsewhere.
 */

const playwrightModule = process.env.PLAYWRIGHT_MODULE ?? 'playwright';
const { chromium } = await import(playwrightModule).then((m) => m.default ?? m);

const BASE = process.env.BASE ?? 'http://localhost:4173';
const MASTER = 'Zürich-Ω-master-2026';
const SHOTS = process.env.SHOT_DIR;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

const shot = (name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const step = (...args) => console.log('·', ...args);

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Choose a master password');
  step('create screen reached');
  await shot('01-create');

  // Create the vault.
  await page.getByPlaceholder('············').fill(MASTER);
  await page.locator('input.secret-input').nth(1).fill(MASTER);
  await page.getByText('I understand there is no recovery.').click();
  await page.getByRole('button', { name: 'Create vault' }).click();
  await page.waitForSelector('text=The vault is open', { timeout: 60000 });
  step('vault created and unlocked');

  // Generate a wide-Unicode password and carry it into an item.
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.waitForSelector('text=New item');
  await page.getByPlaceholder('Service name').fill('Крédit Ωmega 𝔅ank');
  await page.getByRole('button', { name: 'unicode-wide' }).click();
  await page.getByRole('button', { name: 'Regenerate' }).click();
  const generated = (await page.locator('div.secret-input').first().innerText()).trim();
  step('generated:', JSON.stringify(generated));
  await shot('02-generator');

  await page.getByRole('button', { name: 'Use this password' }).click();
  const inField = await page.locator('input.secret-input').first().inputValue();
  if (inField !== generated) {
    throw new Error(`generator to field mismatch:\n  ${JSON.stringify(generated)}\n  ${JSON.stringify(inField)}`);
  }
  step('password reached the field intact');

  await page.getByPlaceholder('example.com').fill('omega.example');
  await page.getByPlaceholder('Press Enter to add').fill('banking');
  await page.getByPlaceholder('Press Enter to add').press('Enter');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForSelector('text=Крédit Ωmega 𝔅ank');
  step('item saved');

  // The on-screen keyboard must insert exactly one code point per key.
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Service name').fill('Keyboard test');
  await page.getByRole('button', { name: 'Unicode keyboard' }).click();
  await page.getByRole('button', { name: 'Greek', exact: true }).click();
  for (const ch of ['α', 'β', 'γ']) {
    await page.locator('button[title^="U+"]', { hasText: new RegExp(`^${ch}$`) }).first().click();
  }
  const typed = await page.locator('input.secret-input').first().inputValue();
  if (typed !== 'αβγ') throw new Error(`on-screen keyboard produced ${JSON.stringify(typed)}`);
  step('on-screen keyboard inserts single code points');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForSelector('text=Keyboard test');

  // Lock, reload, and come back: the only persistence test that counts.
  await page.getByRole('button', { name: 'Lock' }).click();
  await page.waitForSelector('text=Unlock the vault on this device');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('text=Unlock the vault on this device');
  step('locked and reloaded');

  await page.getByPlaceholder('············').fill('definitely-not-it');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.waitForSelector('text=That is not the master password for this vault.', {
    timeout: 60000,
  });
  step('wrong master password rejected');

  // The NFD spelling of an NFC password must open the same vault.
  await page.getByPlaceholder('············').fill(MASTER.normalize('NFD'));
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.waitForSelector('text=The vault is open', { timeout: 60000 });
  step('unlocked with the NFD spelling of an NFC master password');

  await page.getByText('Крédit Ωmega 𝔅ank').click();
  const restored = await page.locator('input.secret-input').first().inputValue();
  if (restored !== generated) {
    throw new Error(`password did not survive the round trip:\n  ${JSON.stringify(generated)}\n  ${JSON.stringify(restored)}`);
  }
  step('Unicode password survived encrypt, IndexedDB, reload and decrypt');
  await shot('03-restored');

  // What an attacker with the device would actually find.
  const row = await page.evaluate(async () => {
    const request = indexedDB.open('unipass');
    const handle = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = handle.transaction('vaults', 'readonly').objectStore('vaults').getAll();
    const rows = await new Promise((resolve, reject) => {
      store.onsuccess = () => resolve(store.result);
      store.onerror = () => reject(store.error);
    });
    return JSON.stringify(rows);
  });
  for (const leak of [generated, 'Крédit', 'omega.example', 'banking', 'αβγ']) {
    if (row.includes(leak)) throw new Error(`plaintext leaked into IndexedDB: ${leak}`);
  }
  step(`IndexedDB row is ${row.length} bytes and holds none of the plaintext`);

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.waitForSelector('text=Master password');
  await shot('04-settings');

  if (consoleErrors.length > 0) {
    throw new Error(`console errors:\n${consoleErrors.join('\n')}`);
  }
  console.log('\nALL CHECKS PASSED');
} finally {
  await browser.close();
}
