import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import {
  startIsolatedTestEnvironment,
  TEST_ACCOUNTS,
  TEST_PASSWORD
} from './helpers/isolatedTestEnv.mjs';

const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

let env;
let browser;

test.before(async () => {
  env = await startIsolatedTestEnvironment();
  browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu']
  });
});

test.after(async () => {
  if (browser) await browser.close();
  if (env) await env.cleanup();
});

test('Phase 6I E2E 1: RigBuilder full interaction (select, calculate total, remove component, add to cart without duplicates)', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  await page.goto(env.frontendUrl, { waitUntil: 'networkidle' });
  await page.locator('header button').filter({ hasText: /Build My Setup/i }).first().click();
  await page.waitForTimeout(500);

  // Click a non-skip product card (cards with an <img>)
  const productButtons = page.locator('section [role="button"]').filter({ has: page.locator('img') });
  const pCount = await productButtons.count();
  assert.ok(pCount >= 2, `Expected >= 2 RigBuilder product cards, got ${pCount}`);

  await productButtons.nth(0).click();
  await page.waitForTimeout(250);
  await productButtons.nth(1).click();
  await page.waitForTimeout(250);

  // Verify summary aside shows Add Build to Cart enabled with non-zero total
  const addBuildBtn = page.locator('aside button').filter({ hasText: /ADD BUILD TO CART/i }).first();
  assert.equal(await addBuildBtn.isEnabled(), true, 'Add Build to Cart button must be enabled');
  const btnTextBeforeRemove = await addBuildBtn.innerText();
  assert.match(btnTextBeforeRemove, /₹/);

  // Remove first selected item if remove button is present
  const removeBtns = page.locator('aside button[title="Remove item"]');
  const removeCountBefore = await removeBtns.count();
  assert.ok(removeCountBefore >= 1, 'Selected item(s) must appear in RigBuilder summary');
  if (removeCountBefore >= 2) {
    await removeBtns.first().click();
    await page.waitForTimeout(250);
    assert.equal(await removeBtns.count(), removeCountBefore - 1, 'Removing item should update summary count');
  }

  const expectedRemaining = await removeBtns.count();
  await addBuildBtn.click();
  await page.waitForTimeout(400);

  // Verify cart badge matches expected remaining count (no duplicate entries)
  const badgeText = await page.locator('header button').filter({ hasText: new RegExp(`^${expectedRemaining}$`) }).count();
  assert.ok(badgeText >= 1, `Cart badge should show ${expectedRemaining} item(s)`);

  await context.close();
});

test('Phase 6I E2E 2: Customer order history, timeline, tracking (no staff notes), PDF invoice download, and IDOR protection', async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  const page = await context.newPage();

  // 1. Unauthenticated request to protected orders API must return 401
  const unauthRes = await page.request.get(`${env.frontendUrl}/api/v1/orders`);
  assert.equal(unauthRes.status(), 401);

  await page.goto(env.frontendUrl, { waitUntil: 'networkidle' });

  // 2. Sign in via real Account modal UI as qa-customer@test.local
  await page.locator('header button').filter({ hasText: /Account/i }).first().click();
  await page.waitForTimeout(300);
  await page.locator('input[type="email"]').first().fill(TEST_ACCOUNTS.customer.email);
  await page.locator('input[type="password"]').first().fill(TEST_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(800);

  // 3. Re-open Account modal if closed on login, then open My Orders tab and inspect SLIDE-TEST-1001
  const myOrdersTab = page.locator('button').filter({ hasText: /My Orders/i }).first();
  if ((await myOrdersTab.count()) === 0) {
    await page.locator('header button').filter({ hasText: /^QA$|QA Customer|Account/i }).first().click();
    await page.waitForTimeout(300);
  }
  await myOrdersTab.click();
  await page.waitForTimeout(600);

  const ordersText = await page.locator('body').innerText();
  assert.match(ordersText, /SLIDE-TEST-1001/);

  await page.locator('button, div').filter({ hasText: /SLIDE-TEST-1001/ }).first().click();
  await page.waitForTimeout(600);

  const detailText = await page.locator('body').innerText();
  assert.match(detailText, /BlueDart Express/);
  assert.match(detailText, /BDTEST999/);
  assert.equal(detailText.includes('INTERNAL_STAFF_SECRET_NOTE_DO_NOT_EXPOSE'), false, 'Staff notes must NEVER appear in customer UI');
  assert.equal(detailText.includes('INTERNAL_EVENT_SECRET_NOTE'), false, 'Staff event notes must NEVER appear in customer UI');

  // Verify tracking API response also strips internal notes
  const trackRes = await page.request.get(`${env.frontendUrl}/api/v1/orders/${env.seed.customerOrder.id}/tracking`);
  assert.equal(trackRes.status(), 200);
  const trackJson = await trackRes.text();
  assert.equal(trackJson.includes('INTERNAL_STAFF_SECRET_NOTE'), false);
  assert.equal(trackJson.includes('INTERNAL_EVENT_SECRET_NOTE'), false);

  // 4. Download Invoice PDF through customer UI
  const downloadPromise = page.waitForEvent('download');
  const dlBtn = page.locator('button').filter({ hasText: /Download Invoice|Download PDF/i }).first();
  await dlBtn.click();
  const download = await downloadPromise;
  const dlPath = await download.path();
  const pdfBytes = fs.readFileSync(dlPath, 'utf8');
  assert.match(pdfBytes, /^%PDF-1\.4/);
  assert.match(pdfBytes, /SLIDE-TEST-1001/);

  // 5. IDOR checks: qa-customer cannot access qa-other's order, tracking, or invoice
  const otherOrdRes = await page.request.get(`${env.frontendUrl}/api/v1/orders/${env.seed.otherOrder.id}`);
  assert.ok([403, 404].includes(otherOrdRes.status()), `Expected 403/404 for other customer order, got ${otherOrdRes.status()}`);

  const otherTrackRes = await page.request.get(`${env.frontendUrl}/api/v1/orders/${env.seed.otherOrder.id}/tracking`);
  assert.ok([403, 404].includes(otherTrackRes.status()), `Expected 403/404 for other customer tracking, got ${otherTrackRes.status()}`);

  const otherInvRes = await page.request.get(`${env.frontendUrl}/api/v1/invoices/${env.seed.otherInvoice.id}/download`);
  assert.ok([403, 404].includes(otherInvRes.status()), `Expected 403/404 for other customer invoice, got ${otherInvRes.status()}`);

  await context.close();
});

test('Phase 6I E2E 3: Admin workflow on isolated test DB (login, dashboard, products, order status, review moderation, RBAC, logout)', async () => {
  // 1. Verify CUSTOMER & SUPPORT cannot access ADMIN endpoints
  for (const acct of [TEST_ACCOUNTS.customer, TEST_ACCOUNTS.support]) {
    const ctx = await browser.newContext();
    const loginRes = await ctx.request.post(`${env.frontendUrl}/api/v1/auth/login`, {
      data: { email: acct.email, password: TEST_PASSWORD }
    });
    assert.equal(loginRes.status(), 200);
    const adminRes = await ctx.request.get(`${env.frontendUrl}/api/v1/admin/overview`);
    assert.equal(adminRes.status(), 403, `${acct.role} must be blocked from /admin/overview`);
    await ctx.close();
  }

  // 2. Admin UI login on /admin
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  await page.goto(`${env.frontendUrl}/admin`, { waitUntil: 'networkidle' });
  await page.locator('input[type="email"]').first().fill(TEST_ACCOUNTS.admin.email);
  await page.locator('input[type="password"]').first().fill(TEST_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(900);

  const dashText = await page.locator('body').innerText();
  assert.match(dashText, /SLIDE-TEST-1001/);

  // 3. Products tab
  await page.locator('nav button, aside button').filter({ hasText: /^Products$/i }).first().click();
  await page.waitForTimeout(600);
  const prodText = await page.locator('body').innerText();
  assert.match(prodText, /Hardware Catalog/);
  assert.match(prodText, /MOZA HGP Shifter|Handbrake & shifter mount/i);

  // 4. Orders tab + update status (SHIPPED -> OUT_FOR_DELIVERY) and verify in isolated DB
  await page.locator('nav button, aside button').filter({ hasText: /^Orders$/i }).first().click();
  await page.waitForTimeout(600);
  assert.match(await page.locator('body').innerText(), /SLIDE-TEST-1001/);

  const statusRes = await page.request.patch(`${env.frontendUrl}/api/v1/admin/orders/${env.seed.customerOrder.id}/status`, {
    headers: { Origin: env.frontendUrl },
    data: { status: 'OUT_FOR_DELIVERY', notes: 'QA courier out for delivery' }
  });
  assert.equal(statusRes.status(), 200);

  const dbOrder = await env.prisma.order.findUnique({ where: { id: env.seed.customerOrder.id } });
  assert.equal(dbOrder.status, 'OUT_FOR_DELIVERY');

  // 5. Reviews tab + moderate PENDING review -> APPROVED and verify in isolated DB
  await page.locator('nav button, aside button').filter({ hasText: /^Reviews$/i }).first().click();
  await page.waitForTimeout(600);
  assert.match(await page.locator('body').innerText(), /Rock solid force feedback/);

  const approveBtn = page.locator('button').filter({ hasText: /^Approve$/i }).first();
  if ((await approveBtn.count()) > 0) {
    await approveBtn.click();
    await page.waitForTimeout(600);
    const dbRev = await env.prisma.productReview.findUnique({ where: { id: env.seed.pendingReview.id } });
    assert.equal(dbRev.status, 'APPROVED');
  }

  // 6. Logout
  await page.locator('aside button').filter({ hasText: /Sign Out|Logout/i }).first().click();
  await page.waitForTimeout(500);
  assert.match(page.url(), /\/admin\/login/);

  await context.close();
});

test('Phase 6I E2E 4: WhatsApp checkout handoff, URL encoding, failure cart retention, and success cart clear on test DB', async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  await page.addInitScript(() => {
    window.__openedWaUrls = [];
    window.open = (url) => {
      window.__openedWaUrls.push(String(url));
      return null;
    };
  });

  await page.goto(env.frontendUrl, { waitUntil: 'networkidle' });

  // Sign in as qa-customer
  await page.locator('header button').filter({ hasText: /Account/i }).first().click();
  await page.waitForTimeout(300);
  await page.locator('input[type="email"]').first().fill(TEST_ACCOUNTS.customer.email);
  await page.locator('input[type="password"]').first().fill(TEST_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(700);

  // Close modal if still open
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // Add first product to cart
  await page.locator('header button').filter({ hasText: /^Shop$/i }).first().click();
  await page.waitForTimeout(400);
  await page.locator('button').filter({ hasText: /add to cart/i }).first().click();
  await page.waitForTimeout(300);

  // Open CartDrawer
  const proceedBtn = page.locator('button').filter({ hasText: /Proceed to Delivery & Checkout/i }).first();
  if ((await proceedBtn.count()) === 0) {
    await page.locator('header button').filter({ hasText: /^1$/ }).first().click();
    await page.waitForTimeout(300);
  }
  await proceedBtn.click();
  await page.waitForTimeout(300);

  // Fill delivery form including special characters in notes
  await page.locator('#checkout-recipient-name').fill('QA Checkout Driver');
  await page.locator('#checkout-phone').fill('9876543210');
  await page.locator('#checkout-street-line1').fill('42 Apex Corner');
  await page.locator('#checkout-city').fill('Bengaluru');
  await page.locator('#checkout-state').fill('Karnataka');
  await page.locator('#checkout-postal-code').fill('560001');
  await page.locator('#checkout-customer-notes').fill('Rig & Pedals + 100% check');

  // 1. Simulate failed order creation -> cart MUST be retained
  let failOnce = true;
  await page.route('**/api/v1/orders', async (route) => {
    if (failOnce && route.request().method() === 'POST') {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: { message: 'Simulated transient order failure' } })
      });
      return;
    }
    await route.continue();
  });

  await page.locator('button[type="submit"]').filter({ hasText: /CONFIRM ORDER & CONNECT VIA WHATSAPP/i }).click();
  await page.waitForTimeout(500);
  assert.match(await page.locator('body').innerText(), /Simulated transient order failure/i);
  assert.equal((await page.evaluate(() => window.__openedWaUrls)).length, 0, 'WhatsApp must NOT open on failed order');

  // 2. Submit again -> hits real isolated test backend & slidescoiety_test_db
  await page.locator('button[type="submit"]').filter({ hasText: /CONFIRM ORDER & CONNECT VIA WHATSAPP/i }).click();
  await page.waitForTimeout(900);

  const waUrls = await page.evaluate(() => window.__openedWaUrls);
  assert.equal(waUrls.length, 1, 'WhatsApp URL must open once after successful order');
  assert.match(waUrls[0], /^https:\/\/wa\.me\/918138003977\?text=/);
  assert.ok(waUrls[0].includes(encodeURIComponent('Rig & Pedals + 100% check')), 'Special characters must be URL-encoded');

  const decodedMsg = decodeURIComponent(waUrls[0].split('?text=')[1]);
  assert.match(decodedMsg, /SLIDE-/);
  assert.match(decodedMsg, /Subtotal:/);
  assert.match(decodedMsg, /Logistics:/);
  assert.match(decodedMsg, /Total:/);
  assert.equal(/\bGST\b/i.test(decodedMsg), false, 'WhatsApp message must NOT contain GST');

  // Verify persisted order in slidescoiety_test_db has taxAmount = 0
  const createdOrder = await env.prisma.order.findFirst({
    where: { userId: env.seed.users.customerUser.id, id: { not: env.seed.customerOrder.id } },
    orderBy: { createdAt: 'desc' }
  });
  assert.ok(createdOrder, 'Order must be persisted in isolated test DB');
  assert.equal(Number(createdOrder.taxAmount), 0, 'New order taxAmount must be 0');

  // Verify cart cleared
  assert.equal(await page.locator('header button').filter({ hasText: /^0$/ }).count(), 1, 'Cart badge must clear to 0');
  assert.equal(await page.evaluate(() => localStorage.getItem('slidesociety_guest_cart_v1')), null);

  await context.close();
});
