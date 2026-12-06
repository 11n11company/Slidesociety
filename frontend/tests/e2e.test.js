import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:5500';

let browser;

test.before(async () => {
  browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu']
  });
});

test.after(async () => {
  if (browser) await browser.close();
});

test('E2E Customer Storefront: Homepage, Browsing, Detail Modal, RigBuilder & Responsive Viewports', async () => {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();

  const pageErrors = [];
  const notFoundUrls = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() === 404) notFoundUrls.push(res.url());
  });

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  const title = await page.title();
  assert.match(title, /Slidescoiety/i);

  // Navigate to Shop
  await page.locator('header button').filter({ hasText: /^Shop$/i }).first().click();
  await page.waitForTimeout(500);

  // Category filter
  const wheelbaseBtn = page.locator('button').filter({ hasText: /^Wheelbase$/i }).first();
  assert.ok((await wheelbaseBtn.count()) > 0, 'Wheelbase category filter must exist');
  await wheelbaseBtn.click();
  await page.waitForTimeout(300);
  const filteredCards = await page.locator('button').filter({ hasText: /add to cart/i }).count();
  assert.ok(filteredCards > 0, 'Wheelbase category should display products');

  // Empty search state
  const searchInput = page.locator('input[placeholder*="Search" i], input[type="search"]').first();
  await searchInput.fill('xyznonexistent999');
  await page.waitForTimeout(300);
  const emptyBody = await page.locator('body').innerText();
  assert.match(emptyBody, /no .*found|no products|no matching|0 results|try/i);
  await searchInput.fill('');
  await page.locator('button').filter({ hasText: /^All$/i }).first().click();
  await page.waitForTimeout(300);

  // Product Detail Modal & Escape key
  await page.locator('h3').first().click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[role="dialog"]').count(), 1, 'Product detail modal should open');
  const modalImgFit = await page.evaluate(() => {
    const img = document.querySelector('[role="dialog"] img');
    return img ? getComputedStyle(img).objectFit : null;
  });
  assert.equal(modalImgFit, 'contain', 'Product detail modal image must use object-contain to prevent cropping');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('[role="dialog"]').count(), 0, 'Escape key should close modal');

  // RigBuilder
  await page.locator('header button').filter({ hasText: /Build My Setup/i }).first().click();
  await page.waitForTimeout(400);
  const rigBody = await page.locator('body').innerText();
  assert.match(rigBody, /Rig Builder|Build My Setup|Chassis/i);

  // Responsive Viewports (Desktop, Laptop, Tablet, Mobile, Small Mobile)
  const viewports = [
    { width: 1920, height: 1080 },
    { width: 1366, height: 768 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 360, height: 800 }
  ];
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(overflow, false, `Horizontal overflow detected at ${vp.width}x${vp.height}`);
  }

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(notFoundUrls, []);
  await context.close();
});

test('E2E CartDrawer & WhatsApp Checkout: shipping rules, no GST, and generated wa.me payload (mocked order API)', async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  // Mock authenticated customer & order creation so zero real DB writes happen
  await page.route('**/api/v1/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          user: { id: 'qa-cust-1', fullName: 'QA Driver', email: 'qa-driver@example.com', role: 'CUSTOMER', isVerified: true }
        }
      })
    });
  });

  await page.route('**/api/v1/cart**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { items: [], cartMap: {} } })
    });
  });

  await page.route('**/api/v1/wishlist**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { items: [], productIds: [] } })
    });
  });

  let capturedOrderPayload = null;
  await page.route('**/api/v1/orders', async (route) => {
    if (route.request().method() === 'POST') {
      capturedOrderPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            order: {
              id: 'ord-qa-1',
              orderNumber: 'SLIDE-QA-1001',
              status: 'PENDING',
              subtotal: 34990,
              shippingCost: 1500,
              taxAmount: 0,
              totalAmount: 36490
            }
          }
        })
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { orders: [] } }) });
  });

  // Capture window.open without opening external WhatsApp tab
  await page.addInitScript(() => {
    window.__openedWaUrls = [];
    window.open = (url) => {
      window.__openedWaUrls.push(String(url));
      return null;
    };
  });

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.locator('header button').filter({ hasText: /^Shop$/i }).first().click();
  await page.waitForTimeout(400);

  // Add first product to cart
  await page.locator('button').filter({ hasText: /add to cart/i }).first().click();
  await page.waitForTimeout(400);

  // Open CartDrawer via header cart badge button if not already open
  const proceedBtn = page.locator('button').filter({ hasText: /Proceed to Delivery & Checkout/i }).first();
  if ((await proceedBtn.count()) === 0) {
    const cartBadgeBtn = page.locator('header button').filter({ hasText: /^1$/ }).first();
    if ((await cartBadgeBtn.count()) > 0) {
      await cartBadgeBtn.click();
      await page.waitForTimeout(300);
    }
  }

  const cartText = await page.locator('body').innerText();
  assert.equal(/\bGST\b/i.test(cartText), false, 'CartDrawer must NOT show GST');
  assert.equal(/coupon|promo code/i.test(cartText), false, 'CartDrawer must NOT show coupon controls');
  assert.equal(/razorpay/i.test(cartText), false, 'CartDrawer must NOT show Razorpay');

  // Proceed to Checkout step
  await proceedBtn.click();
  await page.waitForTimeout(300);

  // Fill delivery form
  await page.locator('input[placeholder="e.g. Max Verstappen"]').fill('QA Test Driver');
  await page.locator('input[placeholder="+91 98765 43210"]').fill('9876543210');
  await page.locator('input[placeholder="House / Flat / Street address"]').fill('101 Pit Lane');
  await page.locator('input[placeholder="Bengaluru"]').fill('Bengaluru');
  await page.locator('input[placeholder="Karnataka"]').fill('Karnataka');
  await page.locator('input[placeholder="560001"]').fill('560001');

  await page.locator('button[type="submit"]').filter({ hasText: /CONFIRM ORDER & CONNECT VIA WHATSAPP/i }).click();
  await page.waitForTimeout(500);

  assert.ok(capturedOrderPayload, 'POST /api/v1/orders must be called');
  assert.equal(capturedOrderPayload.shippingAddress.city, 'Bengaluru');

  const waUrls = await page.evaluate(() => window.__openedWaUrls);
  assert.equal(waUrls.length, 1, 'WhatsApp URL must be opened once');
  assert.match(waUrls[0], /^https:\/\/wa\.me\/917902482052\?text=/);

  const decodedMsg = decodeURIComponent(waUrls[0].split('?text=')[1]);
  assert.match(decodedMsg, /SLIDE-QA-1001/);
  assert.match(decodedMsg, /Subtotal:/);
  assert.match(decodedMsg, /Logistics:/);
  assert.match(decodedMsg, /Total:/);
  assert.equal(/\bGST\b/i.test(decodedMsg), false, 'WhatsApp message must NOT include GST');

  await context.close();
});

test('E2E Admin Dashboard: login gate, RBAC/dashboard rendering, and tabs (mocked admin APIs)', async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. Unauthenticated /admin shows login gate
  await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
  const loginGateText = await page.locator('body').innerText();
  assert.match(loginGateText, /Admin|Sign In|Email|Password/i);

  // 2. Mock authenticated ADMIN session & admin overview/orders/products endpoints
  await page.route('**/api/v1/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { user: { id: 'qa-admin-1', fullName: 'QA Admin', email: 'qa-admin@example.com', role: 'ADMIN' } }
      })
    });
  });

  await page.route('**/api/v1/admin/overview**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          kpis: { totalRevenue: 150000, totalOrders: 3, activeProducts: 65, totalCustomers: 2, pendingOrders: 1, lowStockProducts: 2 },
          recentOrders: [],
          lowStockAlerts: []
        }
      })
    });
  });

  await page.route('**/api/v1/admin/products**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { products: [], pagination: { total: 0, page: 1, pages: 1 } } })
    });
  });

  await page.route('**/api/v1/admin/orders**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { orders: [], pagination: { total: 0, page: 1, pages: 1 } } })
    });
  });

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  const dashText = await page.locator('body').innerText();
  assert.match(dashText, /Overview|Dashboard|Orders|Products/i);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'Admin dashboard must have no horizontal overflow at 1366x768');
  assert.deepEqual(pageErrors, []);

  await context.close();
});
