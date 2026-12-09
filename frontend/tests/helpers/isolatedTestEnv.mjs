import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from '../../../backend/node_modules/dotenv/lib/main.js';
import bcrypt from '../../../backend/node_modules/bcryptjs/index.js';
import { PrismaClient } from '../../../node_modules/@prisma/client/default.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');
const FRONTEND_DIST = path.join(REPO_ROOT, 'frontend', 'dist');
const SEED_PRODUCTS_PATH = path.join(REPO_ROOT, 'database', 'seed_products.json');

export const TEST_PASSWORD = 'QaTestPassword!2026';
export const TEST_ACCOUNTS = {
  admin: { email: 'qa-admin@test.local', fullName: 'QA Admin', role: 'ADMIN' },
  customer: { email: 'qa-customer@test.local', fullName: 'QA Customer', role: 'CUSTOMER' },
  otherCustomer: { email: 'qa-other@test.local', fullName: 'QA Other Driver', role: 'CUSTOMER' },
  support: { email: 'qa-support@test.local', fullName: 'QA Support', role: 'SUPPORT' }
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

export function getIsolatedTestDatabaseUrl() {
  const parsed = dotenv.parse(fs.readFileSync(path.join(BACKEND_DIR, '.env'), 'utf8'));
  const baseUrl = parsed.DATABASE_URL;
  assert.ok(baseUrl && baseUrl.includes('/slidescoiety_db'), 'backend/.env must point to slidescoiety_db');
  const testDbUrl = baseUrl.replace('/slidescoiety_db', '/slidescoiety_test_db');
  assert.ok(testDbUrl.includes('/slidescoiety_test_db'), 'Test DB URL must target slidescoiety_test_db');
  assert.equal(testDbUrl.includes('/slidescoiety_db'), false, 'Test DB URL must NEVER target slidescoiety_db');
  return testDbUrl;
}

export async function cleanTestDatabase(prisma) {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "StockReservation",
      "OrderStatusHistory",
      "ShipmentStatusHistory",
      "Shipment",
      "ProcessedWebhookEvent",
      "Payment",
      "Invoice",
      "OrderItem",
      "Order",
      "ProductReview",
      "WishlistItem",
      "CartItem",
      "Cart",
      "Address",
      "Product",
      "User"
    RESTART IDENTITY CASCADE
  `);
}

export async function seedIsolatedTestData(prisma, invoiceStorageDir) {
  await prisma.$executeRawUnsafe('CREATE SEQUENCE IF NOT EXISTS order_number_seq START 1000');
  await cleanTestDatabase(prisma);

  const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);

  const adminUser = await prisma.user.create({
    data: { ...TEST_ACCOUNTS.admin, passwordHash, isVerified: true }
  });
  const customerUser = await prisma.user.create({
    data: { ...TEST_ACCOUNTS.customer, passwordHash, isVerified: true }
  });
  const otherUser = await prisma.user.create({
    data: { ...TEST_ACCOUNTS.otherCustomer, passwordHash, isVerified: true }
  });
  const supportUser = await prisma.user.create({
    data: { ...TEST_ACCOUNTS.support, passwordHash, isVerified: true }
  });

  const seedProducts = JSON.parse(fs.readFileSync(SEED_PRODUCTS_PATH, 'utf8'));
  for (const p of seedProducts) {
    await prisma.product.create({
      data: {
        id: p.id,
        name: p.name,
        category: p.category,
        priceInr: p.priceInr,
        priceEurDisplay: p.priceEurDisplay || '',
        specDescription: p.specDescription || '',
        compatibilityNotes: p.compatibilityNotes || '',
        rating: p.rating ?? 5.0,
        isAvailable: p.isAvailable ?? true,
        stockQuantity: Math.max(5, p.stockQuantity ?? 20),
        reservedQuantity: 0,
        imageUrl: p.imageUrl || '/hero-backdrop-hd.jpg'
      }
    });
  }

  const primaryProd = seedProducts[0];
  const secondaryProd = seedProducts[1];

  const custAddress = await prisma.address.create({
    data: {
      userId: customerUser.id,
      recipientName: 'QA Customer',
      phone: '9876543210',
      streetLine1: '101 Pit Lane',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      isDefault: true
    }
  });

  const otherAddress = await prisma.address.create({
    data: {
      userId: otherUser.id,
      recipientName: 'QA Other Driver',
      phone: '9988776655',
      streetLine1: '202 Chicane Ave',
      city: 'Mumbai',
      state: 'Maharashtra',
      postalCode: '400001',
      country: 'India',
      isDefault: true
    }
  });

  // Seed paid order + invoice + shipment + internal staff notes + pending review for qa-customer
  const custOrder = await prisma.order.create({
    data: {
      orderNumber: 'SLIDE-TEST-1001',
      userId: customerUser.id,
      shippingAddressId: custAddress.id,
      status: 'SHIPPED',
      subtotal: Number(primaryProd.priceInr),
      shippingAmount: 1500,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: Number(primaryProd.priceInr) + 1500,
      notes: 'Leave at reception desk',
      items: {
        create: {
          productId: primaryProd.id,
          productName: primaryProd.name,
          productImageUrl: primaryProd.imageUrl,
          quantity: 1,
          unitPrice: Number(primaryProd.priceInr),
          lineTotal: Number(primaryProd.priceInr)
        }
      },
      payments: {
        create: {
          provider: 'MANUAL',
          providerOrderId: 'manual_test_1001',
          amount: Number(primaryProd.priceInr) + 1500,
          status: 'CAPTURED'
        }
      }
    }
  });

  // Seed valid PDF file in isolated invoiceStorageDir
  fs.mkdirSync(invoiceStorageDir, { recursive: true });
  const custPdfFilename = 'INV-TEST-1001.pdf';
  const custPdfPath = path.join(invoiceStorageDir, custPdfFilename);
  const custPdfContent = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n% Slidesociety Invoice INV-TEST-1001 Order SLIDE-TEST-1001\n%%EOF\n`;
  fs.writeFileSync(custPdfPath, custPdfContent, 'utf8');

  const custInvoice = await prisma.invoice.create({
    data: {
      invoiceNumber: 'INV-TEST-1001',
      orderId: custOrder.id,
      userId: customerUser.id,
      subtotal: custOrder.subtotal,
      shippingAmount: custOrder.shippingAmount,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: custOrder.totalAmount,
      status: 'GENERATED',
      storageKey: custPdfFilename,
      pdfPath: custPdfPath
    }
  });

  const custShipment = await prisma.shipment.create({
    data: {
      orderId: custOrder.id,
      courierName: 'BlueDart Express',
      trackingNumber: 'BDTEST999',
      trackingUrl: 'https://www.bluedart.com/tracking?awb=BDTEST999',
      status: 'IN_TRANSIT',
      dispatchedAt: new Date(),
      notes: 'INTERNAL_STAFF_SECRET_NOTE_DO_NOT_EXPOSE',
      statusHistory: {
        create: {
          previousStatus: 'SHIPPED',
          newStatus: 'IN_TRANSIT',
          notes: 'INTERNAL_EVENT_SECRET_NOTE',
          changedByUserId: adminUser.id
        }
      }
    }
  });

  const pendingReview = await prisma.productReview.create({
    data: {
      productId: primaryProd.id,
      userId: customerUser.id,
      orderId: custOrder.id,
      rating: 5,
      title: 'Rock solid force feedback',
      comment: 'Zero flex and crisp telemetry response during endurance stints.',
      status: 'PENDING'
    }
  });

  // Seed separate order + invoice + shipment for qa-other (for IDOR isolation tests)
  const otherOrder = await prisma.order.create({
    data: {
      orderNumber: 'SLIDE-TEST-OTHER-2001',
      userId: otherUser.id,
      shippingAddressId: otherAddress.id,
      status: 'CONFIRMED',
      subtotal: Number(secondaryProd.priceInr),
      shippingAmount: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: Number(secondaryProd.priceInr),
      items: {
        create: {
          productId: secondaryProd.id,
          productName: secondaryProd.name,
          productImageUrl: secondaryProd.imageUrl,
          quantity: 1,
          unitPrice: Number(secondaryProd.priceInr),
          lineTotal: Number(secondaryProd.priceInr)
        }
      },
      payments: {
        create: {
          provider: 'MANUAL',
          providerOrderId: 'manual_test_2001',
          amount: Number(secondaryProd.priceInr),
          status: 'CAPTURED'
        }
      }
    }
  });

  const otherPdfFilename = 'INV-TEST-2001.pdf';
  const otherPdfPath = path.join(invoiceStorageDir, otherPdfFilename);
  fs.writeFileSync(otherPdfPath, '%PDF-1.4\n% Other Invoice\n%%EOF\n', 'utf8');

  const otherInvoice = await prisma.invoice.create({
    data: {
      invoiceNumber: 'INV-TEST-2001',
      orderId: otherOrder.id,
      userId: otherUser.id,
      subtotal: otherOrder.subtotal,
      shippingAmount: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: otherOrder.totalAmount,
      status: 'GENERATED',
      storageKey: otherPdfFilename,
      pdfPath: otherPdfPath
    }
  });

  return {
    users: { adminUser, customerUser, otherUser, supportUser },
    products: { primaryProd, secondaryProd, totalCount: seedProducts.length },
    customerOrder: custOrder,
    customerInvoice: custInvoice,
    customerShipment: custShipment,
    pendingReview,
    otherOrder,
    otherInvoice
  };
}

function proxyRequest(req, res, backendPort) {
  const targetReq = http.request(
    {
      hostname: '127.0.0.1',
      port: backendPort,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${backendPort}` }
    },
    (targetRes) => {
      res.writeHead(targetRes.statusCode || 500, targetRes.headers);
      targetRes.pipe(res);
    }
  );
  targetReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, message: `Proxy error: ${err.message}` }));
  });
  req.pipe(targetReq);
}

export async function startIsolatedTestEnvironment() {
  const testDbUrl = getIsolatedTestDatabaseUrl();
  const invoiceStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slidesociety-test-invoices-'));
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

  const seed = await seedIsolatedTestData(prisma, invoiceStorageDir);

  const backendPort = 5011;
  const frontendPort = 5511;
  const frontendUrl = `http://127.0.0.1:${frontendPort}`;

  const backendProc = spawn('node', ['src/server.js'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(backendPort),
      DATABASE_URL: testDbUrl,
      INVOICE_STORAGE_DIR: invoiceStorageDir,
      CORS_ORIGIN: frontendUrl,
      FRONTEND_URL: frontendUrl
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  // Wait for isolated backend /api/health
  const deadline = Date.now() + 15000;
  let healthy = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${backendPort}/api/health`);
      if (r.ok) {
        const j = await r.json();
        if (j?.data?.database?.connected) {
          healthy = true;
          break;
        }
      }
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(healthy, 'Isolated test backend failed to become healthy');

  // Static + /api proxy server serving frontend/dist
  const proxyServer = http.createServer((req, res) => {
    if (req.url.startsWith('/api')) {
      return proxyRequest(req, res, backendPort);
    }

    const reqPath = (req.url || '/').split('?')[0];
    let filePath = path.join(FRONTEND_DIST, reqPath === '/' ? 'index.html' : reqPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(FRONTEND_DIST, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve) => proxyServer.listen(frontendPort, '127.0.0.1', resolve));

  return {
    testDbUrl,
    prisma,
    seed,
    frontendUrl,
    backendUrl: `http://127.0.0.1:${backendPort}`,
    invoiceStorageDir,
    async cleanup() {
      await new Promise((resolve) => proxyServer.close(resolve));
      backendProc.kill('SIGTERM');
      await cleanTestDatabase(prisma);
      await prisma.$disconnect();
      fs.rmSync(invoiceStorageDir, { recursive: true, force: true });
    }
  };
}
