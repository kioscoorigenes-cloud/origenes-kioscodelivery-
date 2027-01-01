/**
 * PRUEBA LAS REGLAS SIN ESCRIBIR NADA.
 *
 *   npx tsx scripts/probar-reglas.ts
 *
 * Manda firestore.rules a la API de test de Firebase (firebaserules.googleapis.com
 * projects/{p}:test) y evalua cada caso contra el codigo FUENTE de las reglas.
 * No toca la base ni necesita el emulador (que pide Java).
 *
 * Es el complemento rapido de tests/reglas.test.ts: esos corren contra el
 * emulador y prueban el comportamiento completo; este prueba la misma fuente en
 * 3 segundos y sirve para no volver a desplegar una regla que niegue todo.
 *
 * SOLO LECTURA sobre la base. Lo unico que manda a Google es el texto de las
 * reglas y peticiones simuladas.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';

type Esperado = 'ALLOW' | 'DENY';

interface Caso {
  nombre: string;
  espera: Esperado;
  path: string;
  method: 'get' | 'list' | 'create' | 'update' | 'delete';
  data?: Record<string, unknown>;
  auth?: Record<string, unknown> | null;
}

/** Pedido valido minimo: lo que manda hoy el checkout sin cupon ni efectivo declarado. */
const PEDIDO_MINIMO = {
  id: 1010,
  timestamp: '2026-12-31T14:26:00.000Z',
  items: [{ id: 1, name: 'Coca 2,25', qty: 1, price: 3500 }],
  subtotal: 28700,
  delivery: 'envio',
  shipping: 3200,
  shippingBruto: 4000,
  total: 31900,
  status: 'pendiente',
  customerName: 'PRUEBA - no preparar',
  customerPhone: '92901000000',
  customerLocation: 'Zona: Centro, San Martín 1230',
  paymentMethod: 'Efectivo',
  paymentStatus: 'pendiente',
  deliveryDay: 'same',
  scheduledDate: '2026-12-31',
  qrDiscountAmount: 0,
};

const CASOS: Caso[] = [
  // ── El caso que rompia todo ────────────────────────────────────────
  {
    nombre: 'pedido sin cupon ni cashAmount (el que fallaba)',
    espera: 'ALLOW', path: 'orders/nuevo1', method: 'create', data: PEDIDO_MINIMO,
  },
  {
    nombre: 'pedido de retiro con customerLocation null',
    espera: 'ALLOW', path: 'orders/nuevo2', method: 'create',
    data: { ...PEDIDO_MINIMO, delivery: 'retiro', shipping: 0, customerLocation: null },
  },
  {
    nombre: 'pedido sin NINGUN campo opcional',
    espera: 'ALLOW', path: 'orders/nuevo3', method: 'create',
    data: {
      id: 1011, timestamp: '2026-12-31T14:30:00.000Z',
      items: [{ id: 1, name: 'x', qty: 1, price: 100 }],
      subtotal: 100, delivery: 'retiro', shipping: 0, total: 100,
      status: 'pendiente', customerName: 'Ana', customerPhone: '2901123456',
    },
  },
  {
    nombre: 'pedido con cupon de descuento',
    espera: 'ALLOW', path: 'orders/nuevo4', method: 'create',
    data: { ...PEDIDO_MINIMO, couponCode: 'VERANO10', couponPercent: 10, couponDiscountAmount: 2870 },
  },
  {
    nombre: 'pedido con TODOS los campos',
    espera: 'ALLOW', path: 'orders/nuevo5', method: 'create',
    data: {
      ...PEDIDO_MINIMO, couponCode: 'ENVIOGRATIS', couponPercent: 0, couponDiscountAmount: 0,
      cashAmount: 40000, modificaciones: [],
    },
  },
  {
    nombre: 'pedido programado para mañana (pending_confirmation)',
    espera: 'ALLOW', path: 'orders/nuevo6', method: 'create',
    data: { ...PEDIDO_MINIMO, status: 'pending_confirmation', deliveryDay: 'next' },
  },
  {
    nombre: 'pedido con cashAmount sin efectivo declarado',
    espera: 'ALLOW', path: 'orders/nuevo7', method: 'create',
    data: { ...PEDIDO_MINIMO, cashAmount: 40000 },
  },

  // ── Lo que tiene que seguir rechazando ─────────────────────────────
  {
    nombre: 'campo fuera de la whitelist (bypassedAdmin)',
    espera: 'DENY', path: 'orders/malo1', method: 'create',
    data: { ...PEDIDO_MINIMO, bypassedAdmin: true },
  },
  {
    nombre: 'status privilegiado (entregado) desde el cliente',
    espera: 'DENY', path: 'orders/malo2', method: 'create',
    data: { ...PEDIDO_MINIMO, status: 'entregado' },
  },
  {
    nombre: 'status confirmado desde el cliente',
    espera: 'DENY', path: 'orders/malo3', method: 'create',
    data: { ...PEDIDO_MINIMO, status: 'confirmado' },
  },
  {
    nombre: 'pedido sin artículos',
    espera: 'DENY', path: 'orders/malo4', method: 'create',
    data: { ...PEDIDO_MINIMO, items: [] },
  },
  {
    nombre: 'total negativo',
    espera: 'DENY', path: 'orders/malo5', method: 'create',
    data: { ...PEDIDO_MINIMO, total: -100 },
  },
  {
    nombre: 'cashAmount negativo',
    espera: 'DENY', path: 'orders/malo6', method: 'create',
    data: { ...PEDIDO_MINIMO, cashAmount: -5000 },
  },
  {
    nombre: 'couponPercent mayor a 100',
    espera: 'DENY', path: 'orders/malo7', method: 'create',
    data: { ...PEDIDO_MINIMO, couponPercent: 150, couponCode: 'X', couponDiscountAmount: 0 },
  },
  {
    nombre: 'sin nombre de cliente',
    espera: 'DENY', path: 'orders/malo8', method: 'create',
    data: { ...PEDIDO_MINIMO, customerName: '' },
  },
  {
    nombre: 'delivery con un valor inventado',
    espera: 'DENY', path: 'orders/malo9', method: 'create',
    data: { ...PEDIDO_MINIMO, delivery: 'drone' },
  },
  {
    nombre: 'borrar un pedido (nunca, ni el admin)',
    espera: 'DENY', path: 'orders/1000', method: 'delete',
    auth: { uid: 'admin1', token: { email: 'cam01back@gmail.com', email_verified: true } },
  },
  {
    nombre: 'un cliente sin sesión cambia el estado de un pedido',
    espera: 'DENY', path: 'orders/1000', method: 'update',
    data: { ...PEDIDO_MINIMO, status: 'entregado' },
  },
  {
    nombre: 'un cliente sin sesión lista todos los pedidos',
    espera: 'DENY', path: 'orders', method: 'list',
  },
  {
    nombre: 'seguir UN pedido por su id (link de seguimiento)',
    espera: 'ALLOW', path: 'orders/1000', method: 'get',
  },

  // ── Productos: el admin tiene que poder guardar ────────────────────
  {
    nombre: 'admin guarda un producto con los campos mínimos',
    espera: 'ALLOW', path: 'products/42', method: 'update',
    auth: { uid: 'admin1', token: { email: 'cam01back@gmail.com', email_verified: true } },
    data: {
      id: 42, name: 'Coca Cola 2,25', name_lower: 'coca cola 2,25', brand: 'Coca Cola',
      price: 3500, cat: 'gaseosas', desc: 'Gaseosa', inStock: true,
    },
  },
  {
    nombre: 'admin guarda un producto con todos los campos',
    espera: 'ALLOW', path: 'products/42', method: 'update',
    auth: { uid: 'admin1', token: { email: 'cam01back@gmail.com', email_verified: true } },
    data: {
      id: 42, name: 'Coca Cola 2,25', name_lower: 'coca cola 2,25', brand: 'Coca Cola',
      price: 3500, orig: 4000, cat: 'gaseosas', desc: 'Gaseosa', inStock: true,
      image: 'https://x/y.png', featured: false, neww: false, stockQty: 12,
      keywords: 'coca gaseosa', barcode: '7790895000123', sku: 'SKU1',
      taxId: 5, taxPct: 21, duplicadosDescartados: ['7790895000999'],
      manualStockOverride: false, manualStockOverrideAt: '',
      manualPriceOverride: false, manualPriceOverrideAt: '',
    },
  },
  {
    nombre: 'un cliente sin sesión escribe un producto',
    espera: 'DENY', path: 'products/42', method: 'update',
    data: { id: 42, name: 'Hackeado', name_lower: 'hackeado', brand: '', price: 1, cat: 'x', desc: '', inStock: true },
  },
  {
    nombre: 'cualquiera puede leer el catálogo',
    espera: 'ALLOW', path: 'products/42', method: 'get',
  },

  // ── Configuración ──────────────────────────────────────────────────
  {
    nombre: 'la tienda lee la configuración de envío',
    espera: 'ALLOW', path: 'settings/delivery', method: 'get',
  },
  {
    nombre: 'un cliente lee las credenciales de StarPOS',
    espera: 'DENY', path: 'settings/starpos', method: 'get',
  },
];

async function main() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) { console.error('Falta FIREBASE_SERVICE_ACCOUNT_JSON en el .env.'); process.exit(1); }
  const svc = JSON.parse(raw) as { project_id: string };

  const admin = await import('firebase-admin');
  const app = admin.default.apps.length
    ? admin.default.app()
    : admin.default.initializeApp({ credential: admin.default.credential.cert(JSON.parse(raw)) }, 'reglas-test');
  const token = await app.options.credential!.getAccessToken();

  const source = readFileSync('firestore.rules', 'utf8');
  const base = `/databases/(default)/documents`;

  const testCases = CASOS.map(c => {
    const req: Record<string, unknown> = {
      path: `${base}/${c.path}`,
      method: c.method,
      auth: c.auth ?? null,
    };
    if (c.data) req.resource = { data: c.data };
    return { expectation: `${c.espera}`, request: req };
  });

  const res = await fetch(
    `https://firebaserules.googleapis.com/v1/projects/${svc.project_id}:test`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: { files: [{ name: 'firestore.rules', content: source }] },
        testSuite: { testCases },
      }),
    },
  );

  const body = await res.json() as {
    error?: { message: string };
    testResults?: { state: string; debugMessages?: string[]; errorPosition?: { line: number } }[];
    issues?: { description: string; sourcePosition?: { line: number } }[];
  };

  if (body.error) { console.error('API: ' + body.error.message); process.exit(1); }

  if (body.issues?.length) {
    console.log('=== PROBLEMAS DE COMPILACION ===');
    body.issues.forEach(i => console.log('  linea ' + (i.sourcePosition?.line ?? '?') + ': ' + i.description));
  }

  const results = body.testResults || [];
  let fallados = 0;
  console.log('=== ' + results.length + ' casos ===');
  results.forEach((r, i) => {
    const c = CASOS[i];
    const ok = r.state === 'SUCCESS';
    if (!ok) fallados++;
    const marca = ok ? '  ok  ' : ' FALLA';
    console.log(`${marca}  [espera ${c.espera}]  ${c.nombre}`);
    if (!ok) {
      if (r.errorPosition) console.log('          la regla reventó en la línea ' + r.errorPosition.line);
      (r.debugMessages || []).slice(0, 3).forEach(m => console.log('          ' + m));
    }
  });

  console.log('=== ' + (results.length - fallados) + '/' + results.length + ' pasaron ===');
  process.exit(fallados > 0 ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
