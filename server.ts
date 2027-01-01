import { logger } from "./src/services/logger";
// Primero de todo: carga el .env antes de que cualquier modulo lea process.env.
import 'dotenv/config';
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import firebaseConfig from "./firebase-applet-config.json";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import { getAdminFirestore } from "./src/services/serverAuth";

import { aiRoutes } from "./src/routes/ai";
import { facturadorRoutes } from "./src/routes/facturador";
import { storeRoutes } from "./src/routes/store";
import { starposRoutes } from "./src/routes/starpos";

// Initialize Firebase App SDK
const firebaseApp = initializeApp(firebaseConfig);
const firestoreDb = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);

// ERR-02: handlers globales para errores no capturados
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaughtException');
  setTimeout(() => process.exit(1), 1000);
});
process.on('unhandledRejection', (reason) => {
  logger.warn({ reason: reason instanceof Error ? reason.message : reason }, 'unhandledRejection');
});

async function startServer() {
  const app = express();
  // Railway / Render / Fly inyectan el puerto por entorno; 3000 en local.
  const PORT = Number(process.env.PORT) || 3000;

  // Railway (como Render, Fly o cualquier PaaS) sirve la app detras de su
  // proxy. Sin esto, req.ip es SIEMPRE la del proxy: express-rate-limit mete a
  // todos los clientes, al admin y a la tarea programada en un solo balde, y el
  // techo de 100 req/min se agota entre todos juntos. Con 1 se confia en el
  // primer salto nada mas (el proxy de Railway), que es lo correcto: confiar en
  // toda la cadena dejaria que cualquiera falsee su IP con X-Forwarded-For y
  // esquive el limite.
  app.set('trust proxy', 1);

  // ── Seguridad y performance ─────────────────────────────────────────
  const SUPABASE_ORIGIN = 'https://gajoyervuzjgmtepmbxe.supabase.co';

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // SEC-06: prevenir clickjacking
        frameAncestors: ["'none'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://apis.google.com', 'https://accounts.google.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        // Supabase sirve las fotos del catalogo: sin su origen no se ven.
        imgSrc: ["'self'", 'data:', 'blob:', SUPABASE_ORIGIN, 'https://images.unsplash.com', 'https://firebasestorage.googleapis.com', 'https://lh3.googleusercontent.com'],
        // Supabase (subida de fotos) + Firebase Auth/Firestore.
        connectSrc: ["'self'", SUPABASE_ORIGIN, 'https://*.googleapis.com', 'https://*.firebaseio.com', 'https://securetoken.googleapis.com', 'https://identitytoolkit.googleapis.com'],
        // El login de Google abre un iframe de accounts.google.com.
        frameSrc: ["'self'", 'https://accounts.google.com', 'https://*.firebaseapp.com'],
        workerSrc: ["'self'", 'blob:'],
      },
    },
    // 'same-origin' (default de helmet) rompe signInWithPopup de Google.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    // Las fotos vienen de Supabase: COEP estricto las bloquearia.
    crossOriginEmbedderPolicy: false,
  }));

  // CORS solo sobre /api/*: los assets estaticos no lo necesitan, y aplicarlo
  // globalmente hacia que cualquier Origin no listado recibiera un 500 en TODO
  // el sitio (CSS, JS, index), no solo en la API.
  const allowedOrigins = [
    process.env.APP_URL || 'https://origenes-kioscodelivery-production.up.railway.app',
    'http://localhost:3000',
  ].filter(Boolean);
  app.use('/api/', cors({
    origin: (origin, callback) => {
      // Sin origin = same-origin, curl o la app nativa.
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      // false, no throw: se niegan los headers CORS y el navegador bloquea,
      // en vez de devolver un 500 del servidor.
      return callback(null, false);
    },
    credentials: true,
  }));

  app.use(compression());

  // Techo global por IP sobre /api/*; los limitadores por ruta siguen vigentes.
  app.use('/api/', rateLimit({
    windowMs: 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Demasiadas solicitudes. Intentá de nuevo en un minuto.' },
  }));

  // SEC-05: body limit reducido; los uploads van por Supabase Storage, no por JSON.
  app.use(express.json({ limit: '1mb' }));

  // ── Health check (Railway, uptime monitors, etc.) ──────────────────
  // CQ-05: verifica dependencias críticas
  app.get('/health', async (_req, res) => {
    const checks: Record<string, string> = {};
    try {
      const adminDb = getAdminFirestore();
      if (adminDb) {
        await adminDb.collection('products').limit(1).get();
        checks.firestore = 'ok';
      } else {
        checks.firestore = 'not_configured';
      }
    } catch {
      checks.firestore = 'error';
    }
    const allOk = Object.values(checks).every(v => v === 'ok' || v === 'not_configured');
    res.status(allOk ? 200 : 503).json({ status: allOk ? 'ok' : 'degraded', timestamp: new Date().toISOString(), checks });
  });

  // ── Rutas por dominio ───────────────────────────────────────────────
  app.use('/api/ai', aiRoutes());
  app.use('/api/facturador', facturadorRoutes());
  app.use('/api/store', storeRoutes());
  app.use('/api/starpos', starposRoutes({ firestoreDb }));

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // dotfiles 'allow': sin esto /.well-known/assetlinks.json da 404 y falla
    // la verificacion del TWA en Google Play.
    app.use(express.static(distPath, {
      dotfiles: 'allow',
      // Assets con hash en el nombre se cachean 1 año (PERF-07)
      setHeaders(res, filePath) {
        if (/\.[a-f0-9]{8,}\.(js|css|woff2?|png|jpg|svg)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    }));

    // API 404: cualquier ruta /api/* que no matcheó arriba devuelve 404 JSON,
    // en vez de caer al catch-all del SPA que devuelve index.html (FE-02).
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'Endpoint no encontrado' });
    });

    // SPA catch-all: solo rutas que NO son /api/*
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    logger.info(`Server running on http://localhost:${PORT}`);
  });

  // ERR-04: graceful shutdown
  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Cerrando servidor...');
    server.close(() => {
      logger.info('Servidor cerrado.');
      process.exit(0);
    });
    setTimeout(() => { logger.error('Forzando cierre tras 10s'); process.exit(1); }, 10000);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  logger.fatal({ err }, 'Error fatal al iniciar el servidor');
  process.exit(1);
});
