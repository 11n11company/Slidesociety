import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from server root
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT, 10) || 5000,
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5500',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5500',
  DATABASE_URL: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/slidescoiety_db?schema=public',
  LOG_FORMAT: process.env.LOG_FORMAT || 'dev',

  // Authentication & Security
  JWT_SECRET: process.env.JWT_SECRET || 'dev_insecure_jwt_secret_must_change_in_production_slidesociety_2026',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  COOKIE_SECRET: process.env.COOKIE_SECRET || 'dev_cookie_secret_slidesociety_2026',
  GOOGLE_CLIENT_ID: (process.env.GOOGLE_CLIENT_ID || '').trim() || null,

  // Transactional Email Service
  EMAIL_HOST: process.env.EMAIL_HOST || null,
  EMAIL_PORT: parseInt(process.env.EMAIL_PORT, 10) || 587,
  EMAIL_SECURE: process.env.EMAIL_SECURE === 'true',
  EMAIL_USER: process.env.EMAIL_USER || null,
  EMAIL_PASS: process.env.EMAIL_PASSWORD || process.env.EMAIL_PASS || null,
  EMAIL_FROM: process.env.EMAIL_FROM || 'Slidesociety Sim Racing Store <support@slidesociety.com>',
  ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL || 'orders@slidesociety.com',

  // Seller & Business Information (Controlled Settings)
  SELLER_NAME: process.env.SELLER_NAME || 'Slidesociety Sim Racing Store',
  SELLER_TAGLINE: 'Professional Sim Racing Cockpits & Hardware',
  SELLER_EMAIL: process.env.SELLER_EMAIL || 'support@slidesociety.com',
  SELLER_PHONE: process.env.SELLER_PHONE || '+91 98765 43210',
  SELLER_ADDRESS: process.env.SELLER_ADDRESS || null,
  SELLER_GSTIN: process.env.SELLER_GSTIN || null,

  // Private Invoice Storage Configuration
  INVOICE_STORAGE_DIR: process.env.INVOICE_STORAGE_DIR || path.resolve(__dirname, '../../storage/invoices'),

  // Cloudflare R2 Object Storage (Product Images)
  R2_ACCOUNT_ID: (process.env.R2_ACCOUNT_ID || '').trim() || null,
  R2_ACCESS_KEY_ID: (process.env.R2_ACCESS_KEY_ID || '').trim() || null,
  R2_SECRET_ACCESS_KEY: (process.env.R2_SECRET_ACCESS_KEY || '').trim() || null,
  R2_BUCKET_NAME: (process.env.R2_BUCKET_NAME || '').trim() || null,
  R2_PUBLIC_URL: (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '') || null,

  // Razorpay Payment Gateway Configuration
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder_key',
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || 'rzp_test_placeholder_secret',
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET || 'rzp_webhook_secret_placeholder',

  // Inventory Reservation Settings
  RESERVATION_EXPIRY_MINUTES: parseInt(process.env.RESERVATION_EXPIRY_MINUTES, 10) || 30,
  RESERVATION_CLEANUP_INTERVAL_MS: parseInt(process.env.RESERVATION_CLEANUP_INTERVAL_MS, 10) || (5 * 60 * 1000)
};

/**
 * Validates critical environment configuration at startup.
 * Halts startup in production if secrets are missing or insecure.
 */
export function validateEnv() {
  const isProd = (process.env.NODE_ENV || env.NODE_ENV) === 'production';

  if (isProd) {
    const missing = [];
    const jwtSecret = process.env.JWT_SECRET;
    const cookieSecret = process.env.COOKIE_SECRET;

    if (
      !jwtSecret ||
      jwtSecret.includes('dev_') ||
      jwtSecret.includes('replace_with_') ||
      jwtSecret.length < 32
    ) {
      missing.push('JWT_SECRET (required in production; must be at least 32 characters and not a dev/placeholder value)');
    }

    if (
      !cookieSecret ||
      cookieSecret.includes('dev_') ||
      cookieSecret.includes('replace_with_') ||
      cookieSecret.length < 32
    ) {
      missing.push('COOKIE_SECRET (required in production; must be at least 32 characters and not a dev/placeholder value)');
    }

    if (!process.env.DATABASE_URL) {
      missing.push('DATABASE_URL');
    }

    // Only strictly require Razorpay credentials if live payments are explicitly enforced
    if (process.env.REQUIRE_PAYMENT_GATEWAY === 'true') {
      if (!process.env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID.includes('placeholder')) {
        missing.push('RAZORPAY_KEY_ID');
      }
      if (!process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET.includes('placeholder')) {
        missing.push('RAZORPAY_KEY_SECRET');
      }
      if (!process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_WEBHOOK_SECRET.includes('placeholder')) {
        missing.push('RAZORPAY_WEBHOOK_SECRET');
      }
    }

    if (missing.length > 0) {
      const msg = `FATAL: Production environment validation failed. The following required variables are missing or insecure:\n  - ${missing.join('\n  - ')}`;
      console.error(msg);
      throw new Error(msg);
    }
  }
}
