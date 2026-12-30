import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock serverAuth antes de importar store routes
vi.mock('../services/serverAuth', () => ({
  getAdminFirestore: vi.fn(() => null),
}));

import express from 'express';
import request from 'supertest';
import { storeRoutes } from '../routes/store';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/store', storeRoutes());
  return app;
}

describe('Store Routes — seguridad', () => {
  let app: express.Application;

  beforeEach(() => {
    app = createApp();
    // Limpiar env
    delete process.env.CRON_SECRET_TOKEN;
  });

  it('GET /api/store/free-shipping-status ya no existe', async () => {
    // La promo del primer pedido del dia se reemplazo por el descuento del
    // taximetro, que se calcula en el front con settings/delivery.
    const res = await request(app).get('/api/store/free-shipping-status');
    expect(res.status).toBe(404);
  });

  it('GET /api/store/export-products rechaza sin token', async () => {
    process.env.CRON_SECRET_TOKEN = 'test-secret';
    const res = await request(app).get('/api/store/export-products');
    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
  });

  it('GET /api/store/export-products rechaza con token incorrecto', async () => {
    process.env.CRON_SECRET_TOKEN = 'test-secret';
    const res = await request(app)
      .get('/api/store/export-products')
      .set('x-cron-token', 'wrong-token');
    expect(res.status).toBe(401);
  });

  it('POST /api/store/patch-products rechaza sin token', async () => {
    process.env.CRON_SECRET_TOKEN = 'test-secret';
    const res = await request(app)
      .post('/api/store/patch-products')
      .send({ ids: ['1'], cat: 'test' });
    expect(res.status).toBe(401);
  });

  it('POST /api/store/fix-instock-defaults rechaza sin token', async () => {
    process.env.CRON_SECRET_TOKEN = 'test-secret';
    const res = await request(app)
      .post('/api/store/fix-instock-defaults');
    expect(res.status).toBe(401);
  });

  it('export-products con token válido pero sin Firebase Admin devuelve 500', async () => {
    process.env.CRON_SECRET_TOKEN = 'test-secret';
    const res = await request(app)
      .get('/api/store/export-products')
      .set('x-cron-token', 'test-secret');
    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Firebase Admin');
  });
});
