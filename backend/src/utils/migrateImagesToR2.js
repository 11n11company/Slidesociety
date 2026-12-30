import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { prisma } from '../config/db.js';
import { logger } from './logger.js';
import {
  parseProductImages,
  serializeProductImages,
  isDataUri
} from './productImages.js';
import {
  isR2Configured,
  uploadDataUriToR2
} from '../services/r2Storage.service.js';

/**
 * Moves inline base64 product images from PostgreSQL (`Product.imageUrl`)
 * into Cloudflare R2 and replaces them with lightweight public HTTPS URLs.
 *
 * Safe and idempotent:
 * - Uses deterministic SHA-256 content-hash keys (`products/<id>/<hash>.<ext>`).
 * - Processes one product at a time to keep memory usage low.
 * - Leaves a product unchanged if any image upload fails.
 */
export async function migrateInlineProductImagesToR2({ dryRun = false } = {}) {
  if (!isR2Configured()) {
    return {
      skipped: true,
      reason: 'R2 not configured',
      productsScanned: 0,
      productsMigrated: 0,
      imagesUploaded: 0,
      bytesMoved: 0,
      failures: 0
    };
  }

  // Only select IDs first so we never load all base64 blobs into RAM at once
  const candidates = await prisma.product.findMany({
    where: {
      imageUrl: { contains: 'data:' }
    },
    select: { id: true }
  });

  if (candidates.length === 0) {
    return {
      skipped: false,
      productsScanned: 0,
      productsMigrated: 0,
      imagesUploaded: 0,
      bytesMoved: 0,
      failures: 0
    };
  }

  logger.info(
    `[R2 Migration] Found ${candidates.length} product(s) with inline base64 images${dryRun ? ' (DRY RUN)' : ''}.`
  );

  let productsMigrated = 0;
  let imagesUploaded = 0;
  let bytesMoved = 0;
  let failures = 0;

  for (const { id } of candidates) {
    try {
      const product = await prisma.product.findUnique({
        where: { id },
        select: { id: true, name: true, imageUrl: true }
      });
      if (!product || !product.imageUrl || !product.imageUrl.includes('data:')) {
        continue;
      }

      const rawImages = parseProductImages(product.imageUrl);
      const hasInline = rawImages.some(isDataUri);
      if (!hasInline) continue;

      const nextImages = [];
      let uploadedForProduct = 0;
      let bytesForProduct = 0;

      for (const img of rawImages) {
        if (isDataUri(img)) {
          if (dryRun) {
            bytesForProduct += Math.floor((img.length * 3) / 4);
            uploadedForProduct += 1;
            nextImages.push(img);
          } else {
            const res = await uploadDataUriToR2(img, product.id);
            nextImages.push(res.url);
            uploadedForProduct += 1;
            bytesForProduct += res.byteLength;
          }
        } else {
          nextImages.push(img);
        }
      }

      if (!dryRun && uploadedForProduct > 0) {
        const serialized = serializeProductImages(nextImages);
        await prisma.product.update({
          where: { id: product.id },
          data: { imageUrl: serialized }
        });

        // Update any OrderItem snapshots that still hold inline base64 for this product
        if (nextImages[0] && !isDataUri(nextImages[0])) {
          await prisma.orderItem.updateMany({
            where: {
              productId: product.id,
              productImageUrl: { contains: 'data:' }
            },
            data: {
              productImageUrl: nextImages[0]
            }
          });
        }
      }

      productsMigrated += 1;
      imagesUploaded += uploadedForProduct;
      bytesMoved += bytesForProduct;

      const mb = (bytesForProduct / (1024 * 1024)).toFixed(2);
      logger.info(
        `[R2 Migration] ${dryRun ? 'Would migrate' : 'Migrated'} [${product.id}] (${uploadedForProduct} image(s), ${mb} MB)`
      );
    } catch (err) {
      failures += 1;
      logger.error(`[R2 Migration] Failed migrating product [${id}]: ${err.message}`);
    }
  }

  const totalMb = (bytesMoved / (1024 * 1024)).toFixed(2);
  logger.info(
    `[R2 Migration] Complete: ${productsMigrated}/${candidates.length} product(s), ${imagesUploaded} image(s), ${totalMb} MB${failures ? `, ${failures} failure(s)` : ''}.`
  );

  return {
    skipped: false,
    productsScanned: candidates.length,
    productsMigrated,
    imagesUploaded,
    bytesMoved,
    failures
  };
}

// Allow running directly as CLI: `node src/utils/migrateImagesToR2.js [--dry-run]`
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const dryRun = process.argv.includes('--dry-run');
  migrateInlineProductImagesToR2({ dryRun })
    .then(async (result) => {
      if (result.skipped) {
        logger.warn(`[R2 Migration] Skipped: ${result.reason}.`);
      }
      await prisma.$disconnect();
      process.exit(result.failures > 0 ? 1 : 0);
    })
    .catch(async (err) => {
      logger.error('[R2 Migration] Fatal error:', err.message);
      await prisma.$disconnect().catch(() => {});
      process.exit(1);
    });
}
