import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { env } from './config/env.js';
import apiRoutes from './routes/index.js';
import { notFoundHandler } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { csrfProtection, isOriginAllowed } from './middleware/csrf.middleware.js';
import { realtimeMutationMiddleware } from './utils/realtime.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.resolve(__dirname, '../../frontend/dist');

const app = express();

// Trust Railway / reverse proxy headers so HTTPS & secure cookies work properly
app.set('trust proxy', 1);

// 1. Security Headers via Helmet
app.use(
  helmet({
    contentSecurityPolicy: false, // Allows flexible integration during local dev
    crossOriginEmbedderPolicy: false
  })
);

// 2. CORS Configuration (Restricted to configured frontend origins; wildcards disabled in production)
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server)
      if (!origin || isOriginAllowed(origin)) {
        return callback(null, true);
      }
      const err = new Error(`CORS blocked request from origin: ${origin}`);
      err.statusCode = 403;
      err.isOperational = true;
      return callback(err);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
  })
);

// 3. HTTP Request Logging
if (env.NODE_ENV !== 'test') {
  app.use(morgan(env.LOG_FORMAT));
}

// 4. Body & Cookie Parsers
app.use(cookieParser(env.COOKIE_SECRET));
app.use(
  express.json({
    limit: '10mb',
    verify: (req, res, buf) => {
      // Preserve raw request body buffer for signed webhook verification (Razorpay)
      req.rawBody = buf;
    }
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 5. Realtime Broadcast, CSRF Origin/Referer Protection & API Routes
app.use('/api', realtimeMutationMiddleware, csrfProtection, apiRoutes);

// 6. Serve static production frontend if built, otherwise API root greeting
if (fs.existsSync(distPath) && fs.existsSync(path.join(distPath, 'index.html'))) {
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(distPath, 'index.html'));
  });
} else {
  // Root greeting / meta when running in standalone API mode
  app.get('/', (req, res) => {
    res.json({
      name: 'Slidesociety Sim Racing Store Backend API',
      version: '1.0.0',
      documentation: '/api/health',
      endpoints: {
        health: '/api/health',
        products: '/api/v1/products',
        categories: '/api/v1/categories'
      }
    });
  });
}

// 7. Handle 404 for undefined routes
app.use(notFoundHandler);

// 8. Centralized Global Error Handler
app.use(errorHandler);

export default app;

