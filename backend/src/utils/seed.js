import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { prisma, checkDatabaseConnection } from '../config/db.js';
import { FALLBACK_PRODUCTS } from '../services/product.service.js';
import { hashPassword } from './security.js';
import { logger } from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadSeedProducts() {
  const seedFile = path.resolve(__dirname, '../../../database/seed_products.json');
  if (fs.existsSync(seedFile)) {
    const raw = fs.readFileSync(seedFile, 'utf8');
    return JSON.parse(raw);
  }
  return FALLBACK_PRODUCTS;
}

async function seed() {
  logger.info('Starting PostgreSQL database seed...');
  const connected = await checkDatabaseConnection();
  if (!connected) {
    logger.error('Cannot seed: PostgreSQL database is not reachable.');
    process.exit(1);
  }

  const productsToSeed = loadSeedProducts();

  try {
    for (const p of productsToSeed) {
      await prisma.product.upsert({
        where: { id: p.id },
        update: {
          name: p.name,
          category: p.category,
          priceInr: p.priceInr,
          priceEurDisplay: p.priceEurDisplay,
          specDescription: p.specDescription,
          compatibilityNotes: p.compatibilityNotes,
          rating: p.rating,
          isAvailable: p.isAvailable,
          stockQuantity: p.stockQuantity,
          imageUrl: p.imageUrl
        },
        create: {
          id: p.id,
          name: p.name,
          category: p.category,
          priceInr: p.priceInr,
          priceEurDisplay: p.priceEurDisplay,
          specDescription: p.specDescription,
          compatibilityNotes: p.compatibilityNotes,
          rating: p.rating,
          isAvailable: p.isAvailable,
          stockQuantity: p.stockQuantity,
          imageUrl: p.imageUrl
        }
      });
    }
    logger.info(`Successfully seeded ${productsToSeed.length} products into PostgreSQL.`);

    // Seed Default Admin User for Production/Staging Access
    const adminEmail = process.env.ADMIN_DEFAULT_EMAIL || 'admin@slidescoiety.com';
    const adminPassword = process.env.ADMIN_DEFAULT_PASSWORD || 'Admin@123456';
    const passwordHash = await hashPassword(adminPassword);

    await prisma.user.upsert({
      where: { email: adminEmail },
      update: { role: 'ADMIN' },
      create: {
        email: adminEmail,
        fullName: 'Slidescoiety Admin',
        passwordHash,
        role: 'ADMIN',
        isVerified: true
      }
    });
    logger.info(`Successfully seeded default administrator account: [${adminEmail}]`);
  } catch (err) {
    logger.error('Error during database seed:', err);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  seed();
}

