/**
 * POST /api/store/reservar-numero-pedido
 *
 * El numero de pedido salía de max(orders)+1 calculado en el cliente. Como la
 * regla `list` de orders es solo para el admin, cada cliente veía únicamente
 * sus propios pedidos: el primero de cualquier persona nueva era el #1000 y
 * dos clientes del mismo día se llevaban el mismo número.
 *
 * Acá se prueba el contador con un Firestore simulado: que serialice, que
 * arranque en 1000, que no se saltee números y que falle de forma limpia.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/** Firestore de mentira con el mínimo que usa el endpoint. */
function firestoreFalso(inicial?: { ultimo?: unknown }) {
  const estado: { doc?: { ultimo?: unknown; actualizadoEn?: string } } = {
    doc: inicial ? { ...inicial } : undefined,
  };
  let transacciones = 0;

  const ref = { __ref: true };
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => {
        expect(name).toBe('counters');
        expect(id).toBe('orders');
        return ref;
      },
    }),
    runTransaction: async (fn: (tx: unknown) => Promise<number>) => {
      transacciones++;
      const tx = {
        get: async () => ({
          exists: estado.doc !== undefined,
          data: () => estado.doc,
        }),
        set: (_r: unknown, data: { ultimo: number; actualizadoEn: string }) => {
          estado.doc = { ...estado.doc, ...data };
        },
      };
      return fn(tx);
    },
    __estado: estado,
    __transacciones: () => transacciones,
  };
  return db;
}

let dbActual: ReturnType<typeof firestoreFalso> | null = null;

vi.mock('../src/services/serverAuth', () => ({
  getAdminFirestore: vi.fn(() => dbActual),
}));

const { storeRoutes } = await import('../src/routes/store');

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/store', storeRoutes());
  return a;
}

describe('reservar-numero-pedido', () => {
  beforeEach(() => { dbActual = null; });

  it('arranca en 1000 cuando el contador no existe', async () => {
    dbActual = firestoreFalso(undefined);
    const res = await request(app()).post('/api/store/reservar-numero-pedido');
    expect(res.status).toBe(200);
    expect(res.body.numero).toBe(1000);
    expect(dbActual.__estado.doc?.ultimo).toBe(1000);
  });

  it('sigue desde el último número guardado', async () => {
    dbActual = firestoreFalso({ ultimo: 1009 });
    const res = await request(app()).post('/api/store/reservar-numero-pedido');
    expect(res.body.numero).toBe(1010);
  });

  it('nunca repite un número: 5 pedidos seguidos dan 5 números distintos', async () => {
    dbActual = firestoreFalso({ ultimo: 1009 });
    const numeros: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await request(app()).post('/api/store/reservar-numero-pedido');
      numeros.push(res.body.numero);
    }
    expect(numeros).toEqual([1010, 1011, 1012, 1013, 1014]);
    expect(new Set(numeros).size).toBe(5);
  });

  it('cada reserva corre dentro de una transacción', async () => {
    dbActual = firestoreFalso({ ultimo: 1 });
    await request(app()).post('/api/store/reservar-numero-pedido');
    await request(app()).post('/api/store/reservar-numero-pedido');
    expect(dbActual.__transacciones()).toBe(2);
  });

  it('un contador corrupto no rompe: vuelve a arrancar en 1000', async () => {
    for (const basura of [null, 'mil', {}, NaN, undefined]) {
      dbActual = firestoreFalso({ ultimo: basura });
      const res = await request(app()).post('/api/store/reservar-numero-pedido');
      expect(res.status).toBe(200);
      expect(res.body.numero).toBe(1000);
    }
  });

  it('sin Firebase Admin devuelve 503 y no inventa un número', async () => {
    dbActual = null;
    const res = await request(app()).post('/api/store/reservar-numero-pedido');
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty('error');
    expect(res.body.numero).toBeUndefined();
  });

  it('si la transacción falla devuelve 500, no un número cualquiera', async () => {
    dbActual = {
      collection: () => ({ doc: () => ({}) }),
      runTransaction: async () => { throw new Error('UNAVAILABLE'); },
      __estado: { doc: undefined },
      __transacciones: () => 0,
    } as unknown as ReturnType<typeof firestoreFalso>;
    const res = await request(app()).post('/api/store/reservar-numero-pedido');
    expect(res.status).toBe(500);
    expect(res.body.numero).toBeUndefined();
    expect(res.body.error).toContain('número de pedido');
  });

  it('no atiende GET (solo POST)', async () => {
    dbActual = firestoreFalso({ ultimo: 1 });
    const res = await request(app()).get('/api/store/reservar-numero-pedido');
    expect(res.status).toBe(404);
  });
});
