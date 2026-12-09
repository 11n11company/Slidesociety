import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { storageService } from '../src/services/storage.service.js';
import {
  renderInvoicePDFBuffer,
  createInvoiceForOrder,
  getInvoiceById
} from '../src/services/invoice.service.js';
import {
  createShipmentForOrder,
  updateShipmentDetails,
  updateShipmentStatus,
  getCustomerOrderTracking
} from '../src/services/shipping.service.js';
import { stub, makeUsers, makeToken, requestJson } from './helpers/testUtils.js';

test('Invoices: generates no-GST invoice for new orders and preserves historical taxAmount>0 invoices', async (t) => {
  const newOrderPdf = await renderInvoicePDFBuffer({
    invoiceNumber: 'INV-20261206-1001',
    order: {
      orderNumber: 'SLIDE-NEW-1',
      subtotal: 25000,
      taxAmount: 0,
      shippingAmount: 1500,
      totalAmount: 26500,
      createdAt: new Date(),
      items: [{ productName: 'Pedals', quantity: 1, unitPrice: 25000, lineTotal: 25000 }]
    },
    payment: { method: 'UPI', providerPaymentId: 'pay_test_1' },
    user: { fullName: 'Driver One', email: 'd@example.com' }
  });
  assert.ok(Buffer.isBuffer(newOrderPdf));
  assert.equal(newOrderPdf.subarray(0, 4).toString('ascii'), '%PDF');

  const histOrderPdf = await renderInvoicePDFBuffer({
    invoiceNumber: 'INV-20261127-1000',
    order: {
      orderNumber: 'SLIDE-HIST-1',
      subtotal: 50000,
      taxAmount: 9000,
      shippingAmount: 0,
      totalAmount: 59000,
      createdAt: new Date(),
      items: [{ productName: 'Cockpit', quantity: 1, unitPrice: 50000, lineTotal: 50000 }]
    },
    payment: { method: 'RAZORPAY', providerPaymentId: 'pay_hist_1' },
    user: { fullName: 'Driver Hist', email: 'h@example.com' }
  });
  assert.ok(Buffer.isBuffer(histOrderPdf));
  assert.equal(histOrderPdf.subarray(0, 4).toString('ascii'), '%PDF');

  // Verify createInvoiceForOrder stores taxRate: 0 for no-GST orders without touching disk
  let savedInvoiceData = null;
  stub(storageService, 'saveInvoicePDF', async (filename) => ({
    storageKey: `invoices/${filename}`,
    filePath: `/virtual/${filename}`
  }), t);

  stub(prisma.order, 'findUnique', async () => ({
    id: 'ord-new-inv',
    orderNumber: 'SLIDE-NEW-1',
    userId: 'u-1',
    subtotal: 25000,
    discountAmount: 0,
    taxAmount: 0,
    shippingAmount: 1500,
    totalAmount: 26500,
    currency: 'INR',
    createdAt: new Date(),
    user: { id: 'u-1', fullName: 'Driver One', email: 'd@example.com' },
    items: [{ productName: 'Pedals', quantity: 1, unitPrice: 25000, lineTotal: 25000 }],
    payments: [{ status: 'CAPTURED', method: 'UPI', providerPaymentId: 'pay_1' }],
    invoice: null
  }), t);

  stub(prisma.invoice, 'findFirst', async () => null, t);
  stub(prisma.invoice, 'count', async () => 0, t);
  stub(prisma.invoice, 'findUnique', async () => null, t);
  stub(prisma.invoice, 'create', async ({ data }) => {
    savedInvoiceData = data;
    return { id: 'inv-1', ...data };
  }, t);
  stub(prisma.invoice, 'update', async ({ data }) => ({ id: 'inv-1', ...data }), t);

  const created = await createInvoiceForOrder({ orderId: 'ord-new-inv', triggerSource: 'test' });
  assert.ok(created.invoice);
  assert.equal(savedInvoiceData.taxAmount, 0);
  assert.equal(savedInvoiceData.totalAmount, 26500);
  assert.deepEqual(JSON.parse(savedInvoiceData.taxBreakdown), { taxRate: 0, totalTax: '0.00' });
});

test('Invoices: enforces ownership and download authorization (owner + ADMIN allowed, other customer blocked)', async (t) => {
  const { customer, otherCustomer, admin } = makeUsers();

  stub(prisma.invoice, 'findFirst', async () => ({
    id: 'inv-owned',
    invoiceNumber: 'INV-1001',
    userId: customer.id,
    order: { id: 'ord-1', userId: customer.id, orderNumber: 'SLIDE-1' }
  }), t);

  const own = await getInvoiceById('inv-owned', { userId: customer.id, isAdmin: false });
  assert.equal(own.id, 'inv-owned');

  const adm = await getInvoiceById('inv-owned', { userId: admin.id, isAdmin: true });
  assert.equal(adm.id, 'inv-owned');

  await assert.rejects(
    () => getInvoiceById('inv-owned', { userId: otherCustomer.id, isAdmin: false }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
  );

  // HTTP download route blocks unauthorized user with 403
  const server = app.listen(0);
  t.after(() => server.close());
  stub(prisma.user, 'findUnique', async ({ where }) => {
    if (where.id === otherCustomer.id) return otherCustomer;
    return null;
  }, t);

  const dlForbidden = await requestJson(server, 'GET', '/api/v1/invoices/inv-owned/download', {
    cookie: `slidesociety_session=${makeToken(otherCustomer)}`
  });
  assert.equal(dlForbidden.status, 403);
});

test('Shipping: creates shipment only for paid orders, updates tracking, enforces transitions, and hides internal notes from customers', async (t) => {
  const { customer, otherCustomer } = makeUsers();

  // Rejects unpaid order
  stub(prisma.order, 'findUnique', async () => ({
    id: 'ord-unpaid',
    orderNumber: 'SLIDE-U',
    status: 'PENDING',
    payments: [],
    reservations: [],
    shipment: null
  }), t);

  await assert.rejects(
    () => createShipmentForOrder('ord-unpaid', { courierName: 'BlueDart', trackingNumber: 'BD12345' }, 'admin-1'),
    (err) => err.statusCode === 400 && err.code === 'PAYMENT_REQUIRED'
  );

  // Creates shipment for CAPTURED order
  let createdShip = null;
  stub(prisma.order, 'findUnique', async () => ({
    id: 'ord-paid',
    orderNumber: 'SLIDE-P',
    status: 'CONFIRMED',
    payments: [{ status: 'CAPTURED' }],
    reservations: [],
    shipment: null
  }), t);

  stub(prisma, '$transaction', async (fn) => {
    const tx = {
      stockReservation: { findMany: async () => [] },
      shipment: {
        create: async ({ data }) => { createdShip = { id: 'ship-1', ...data }; return createdShip; }
      },
      shipmentStatusHistory: { create: async () => ({}) },
      order: { update: async () => ({}) },
      orderStatusHistory: { create: async () => ({}) }
    };
    return fn(tx);
  }, t);

  const ship = await createShipmentForOrder(
    'ord-paid',
    { courierName: 'BlueDart', trackingNumber: 'BD998877', notes: 'INTERNAL STAFF SECRET NOTE' },
    'admin-1'
  );
  assert.equal(ship.trackingNumber, 'BD998877');
  assert.equal(ship.status, 'READY_FOR_DISPATCH');

  // Update tracking details
  stub(prisma.shipment, 'findUnique', async () => ({
    id: 'ship-1',
    orderId: 'ord-paid',
    courierName: 'BlueDart',
    trackingNumber: 'BD998877',
    status: 'READY_FOR_DISPATCH',
    order: { id: 'ord-paid', status: 'CONFIRMED' }
  }), t);
  stub(prisma, '$transaction', async (fn) => {
    const tx = {
      shipment: { update: async ({ data }) => ({ id: 'ship-1', ...data }) },
      shipmentStatusHistory: { create: async () => ({}) },
      order: { update: async () => ({}) },
      orderStatusHistory: { create: async () => ({}) }
    };
    return fn(tx);
  }, t);

  const updated = await updateShipmentDetails('ship-1', { trackingNumber: 'BD998877-NEW' }, 'admin-1');
  assert.equal(updated.trackingNumber, 'BD998877-NEW');

  // Invalid shipment status transition: DELIVERED -> SHIPPED blocked
  stub(prisma.shipment, 'findUnique', async () => ({
    id: 'ship-deliv',
    status: 'DELIVERED',
    order: { id: 'ord-paid', status: 'DELIVERED' }
  }), t);

  await assert.rejects(
    () => updateShipmentStatus('ship-deliv', { status: 'SHIPPED' }, 'admin-1'),
    (err) => err.statusCode === 400 && err.message.includes('Invalid shipment status transition')
  );

  // Customer tracking: strips internal notes and blocks other customers
  stub(prisma.order, 'findFirst', async ({ where }) => {
    if (where.id === 'ord-paid' && where.userId === customer.id) {
      return {
        id: 'ord-paid',
        orderNumber: 'SLIDE-P',
        status: 'SHIPPED',
        createdAt: new Date(),
        shipment: {
          id: 'ship-1',
          courierName: 'BlueDart',
          trackingNumber: 'BD998877-NEW',
          trackingUrl: 'https://track.example.com/BD998877',
          status: 'SHIPPED',
          notes: 'INTERNAL STAFF SECRET NOTE',
          dispatchedAt: new Date(),
          estimatedDeliveryAt: null,
          deliveredAt: null,
          failureReason: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          statusHistory: [{ id: 'h-1', previousStatus: 'READY_FOR_DISPATCH', newStatus: 'SHIPPED', createdAt: new Date() }]
        }
      };
    }
    return null;
  }, t);

  const tracking = await getCustomerOrderTracking(customer.id, 'ord-paid');
  assert.equal(tracking.hasShipment, true);
  assert.equal(tracking.shipment.notes, undefined);
  assert.equal(JSON.stringify(tracking).includes('INTERNAL STAFF SECRET NOTE'), false);

  await assert.rejects(
    () => getCustomerOrderTracking(otherCustomer.id, 'ord-paid'),
    (err) => err.statusCode === 404 && err.code === 'ORDER_NOT_FOUND'
  );
});
