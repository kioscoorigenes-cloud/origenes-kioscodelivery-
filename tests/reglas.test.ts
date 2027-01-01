/**
 * TESTS DE firestore.rules CONTRA EL EMULADOR.
 *
 * Para correrlos hace falta Java (el emulador de Firestore corre en la JVM):
 *
 *   npx firebase emulators:exec --only firestore "npx vitest run tests/reglas.test.ts"
 *
 * Sin emulador a la vista, el archivo se SALTEA en vez de fallar, así
 * `npm test` sigue verde en una máquina sin Java. Ojo: saltearse no es pasar
 * — antes de tocar las reglas, corré la suite de verdad, o como mínimo
 * `npx tsx scripts/probar-reglas.ts`, que evalúa las mismas reglas sin Java.
 *
 * Qué se prueba: el bug del 31/12/2026, donde NINGÚN pedido se podía crear.
 * isValidOrder leía los campos opcionales como `o.couponCode == null`. En las
 * reglas de Firestore, leer una clave que no existe NO devuelve null: tira un
 * error y la escritura entera se deniega. Como el checkout dejó de mandar los
 * coupon* vacíos, todo pedido sin cupón moría con permission-denied.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, deleteDoc, getDocs, collection } from 'firebase/firestore';
import { readFileSync } from 'fs';

const HOST = '127.0.0.1';
const PORT = 8080;

/** ¿Hay un emulador escuchando? Si no, se saltea todo el archivo. */
async function hayEmulador(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    await fetch(`http://${HOST}:${PORT}/`, { signal: ctrl.signal });
    clearTimeout(t);
    return true;
  } catch {
    return false;
  }
}

const EMULADOR = await hayEmulador();

const ADMIN = { email: 'cam01back@gmail.com', email_verified: true };

/** Pedido válido mínimo: exactamente lo que manda hoy el checkout sin cupón. */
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

const PRODUCTO_MINIMO = {
  id: 42,
  name: 'Coca Cola 2,25',
  name_lower: 'coca cola 2,25',
  brand: 'Coca Cola',
  price: 3500,
  cat: 'gaseosas',
  desc: 'Gaseosa',
  inStock: true,
};

describe.skipIf(!EMULADOR)('firestore.rules', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: 'origenes-reglas-test',
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: HOST, port: PORT },
    });
  });

  afterAll(async () => { await env?.cleanup(); });
  beforeEach(async () => { await env.clearFirestore(); });

  const anonimo = () => env.unauthenticatedContext().firestore();
  const admin = () => env.authenticatedContext('admin1', ADMIN).firestore();
  const cliente = () => env.authenticatedContext('user1', { email: 'juan@gmail.com', email_verified: true }).firestore();

  describe('crear pedidos — el bug que bloqueaba todas las ventas', () => {
    it('acepta un pedido sin cupón ni cashAmount (el caso que fallaba)', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n1'), PEDIDO_MINIMO));
    });

    it('acepta un pedido sin NINGÚN campo opcional', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n2'), {
        id: 1011,
        timestamp: '2026-12-31T14:30:00.000Z',
        items: [{ id: 1, name: 'x', qty: 1, price: 100 }],
        subtotal: 100, delivery: 'retiro', shipping: 0, total: 100,
        status: 'pendiente', customerName: 'Ana', customerPhone: '2901123456',
      }));
    });

    it('acepta un pedido de retiro con customerLocation en null', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n3'), {
        ...PEDIDO_MINIMO, delivery: 'retiro', shipping: 0, customerLocation: null,
      }));
    });

    it('acepta un pedido con cupón de descuento', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n4'), {
        ...PEDIDO_MINIMO, couponCode: 'VERANO10', couponPercent: 10, couponDiscountAmount: 2870,
      }));
    });

    it('acepta un pedido con TODOS los campos de la whitelist', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n5'), {
        ...PEDIDO_MINIMO,
        couponCode: 'ENVIOGRATIS', couponPercent: 0, couponDiscountAmount: 0,
        cashAmount: 40000, modificaciones: [],
      }));
    });

    it('acepta un pedido programado para mañana', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n6'), {
        ...PEDIDO_MINIMO, status: 'pending_confirmation', deliveryDay: 'next',
      }));
    });

    it('acepta el monto con el que abona en efectivo', async () => {
      await assertSucceeds(setDoc(doc(anonimo(), 'orders/n7'), { ...PEDIDO_MINIMO, cashAmount: 40000 }));
    });
  });

  describe('crear pedidos — lo que tiene que seguir rechazando', () => {
    it('rechaza un campo fuera de la whitelist', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/m1'), { ...PEDIDO_MINIMO, bypassedAdmin: true }));
    });

    it('rechaza un status privilegiado desde el cliente', async () => {
      for (const status of ['confirmado', 'en_preparacion', 'en_camino', 'listo', 'entregado', 'cancelado']) {
        await assertFails(setDoc(doc(anonimo(), 'orders/m2'), { ...PEDIDO_MINIMO, status }));
      }
    });

    it('rechaza un pedido sin artículos', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/m3'), { ...PEDIDO_MINIMO, items: [] }));
    });

    it('rechaza montos negativos', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/m4'), { ...PEDIDO_MINIMO, total: -100 }));
      await assertFails(setDoc(doc(anonimo(), 'orders/m5'), { ...PEDIDO_MINIMO, subtotal: -1 }));
      await assertFails(setDoc(doc(anonimo(), 'orders/m6'), { ...PEDIDO_MINIMO, shipping: -1 }));
      await assertFails(setDoc(doc(anonimo(), 'orders/m7'), { ...PEDIDO_MINIMO, cashAmount: -5000 }));
      await assertFails(setDoc(doc(anonimo(), 'orders/m8'), { ...PEDIDO_MINIMO, shippingBruto: -1 }));
    });

    it('rechaza un cupón de más del 100%', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/m9'), {
        ...PEDIDO_MINIMO, couponCode: 'X', couponPercent: 150, couponDiscountAmount: 0,
      }));
    });

    it('rechaza un pedido sin nombre o sin teléfono', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/m10'), { ...PEDIDO_MINIMO, customerName: '' }));
      await assertFails(setDoc(doc(anonimo(), 'orders/m11'), { ...PEDIDO_MINIMO, customerPhone: '' }));
    });

    it('rechaza una modalidad de entrega inventada', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/m12'), { ...PEDIDO_MINIMO, delivery: 'drone' }));
    });

    it('rechaza un historial de más de 20 ediciones', async () => {
      const muchas = Array.from({ length: 21 }, () => ({
        fecha: '2026-12-31T00:00:00.000Z', admin: 'a', totalAnterior: 1, totalNuevo: 2,
      }));
      await assertFails(setDoc(doc(anonimo(), 'orders/m13'), { ...PEDIDO_MINIMO, modificaciones: muchas }));
    });
  });

  describe('leer y modificar pedidos', () => {
    beforeEach(async () => {
      await env.withSecurityRulesDisabled(async ctx => {
        await setDoc(doc(ctx.firestore(), 'orders/1000'), PEDIDO_MINIMO);
      });
    });

    it('cualquiera puede seguir UN pedido por su id (link de seguimiento)', async () => {
      await assertSucceeds(getDoc(doc(anonimo(), 'orders/1000')));
    });

    it('nadie que no sea admin puede listar los pedidos', async () => {
      await assertFails(getDocs(collection(anonimo(), 'orders')));
      await assertFails(getDocs(collection(cliente(), 'orders')));
    });

    it('el admin sí puede listarlos', async () => {
      await assertSucceeds(getDocs(collection(admin(), 'orders')));
    });

    it('el cliente no puede cambiar el estado de un pedido', async () => {
      await assertFails(setDoc(doc(anonimo(), 'orders/1000'), { ...PEDIDO_MINIMO, status: 'entregado' }));
    });

    it('el admin sí puede cambiar el estado', async () => {
      await assertSucceeds(setDoc(doc(admin(), 'orders/1000'), { ...PEDIDO_MINIMO, status: 'confirmado' }));
    });

    it('los pedidos no se borran, ni siquiera siendo admin', async () => {
      await assertFails(deleteDoc(doc(admin(), 'orders/1000')));
      await assertFails(deleteDoc(doc(anonimo(), 'orders/1000')));
    });
  });

  describe('productos', () => {
    it('cualquiera lee el catálogo', async () => {
      await assertSucceeds(getDocs(collection(anonimo(), 'products')));
    });

    it('el admin guarda un producto con los campos mínimos', async () => {
      await assertSucceeds(setDoc(doc(admin(), 'products/42'), PRODUCTO_MINIMO));
    });

    it('el admin guarda un producto con todos los campos', async () => {
      await assertSucceeds(setDoc(doc(admin(), 'products/42'), {
        ...PRODUCTO_MINIMO,
        orig: 4000, image: 'https://x/y.png', featured: false, neww: false,
        stockQty: 12, keywords: 'coca gaseosa', barcode: '7790895000123',
        sku: 'SKU1', taxId: 5, taxPct: 21, duplicadosDescartados: ['7790895000999'],
        manualStockOverride: false, manualStockOverrideAt: '',
        manualPriceOverride: false, manualPriceOverrideAt: '',
      }));
    });

    it('ningún cliente escribe productos', async () => {
      await assertFails(setDoc(doc(anonimo(), 'products/42'), PRODUCTO_MINIMO));
      await assertFails(setDoc(doc(cliente(), 'products/42'), PRODUCTO_MINIMO));
    });

    it('rechaza un producto con precio negativo o sin nombre', async () => {
      await assertFails(setDoc(doc(admin(), 'products/42'), { ...PRODUCTO_MINIMO, price: -1 }));
      await assertFails(setDoc(doc(admin(), 'products/42'), { ...PRODUCTO_MINIMO, name: '' }));
    });

    it('rechaza más de 50 códigos descartados', async () => {
      const muchos = Array.from({ length: 51 }, (_, i) => String(i));
      await assertFails(setDoc(doc(admin(), 'products/42'), { ...PRODUCTO_MINIMO, duplicadosDescartados: muchos }));
    });
  });

  describe('configuración', () => {
    it('la tienda lee settings/delivery (necesita el costo de envío)', async () => {
      await assertSucceeds(getDoc(doc(anonimo(), 'settings/delivery')));
    });

    it('nadie sin sesión lee las credenciales de StarPOS ni de facturación', async () => {
      await assertFails(getDoc(doc(anonimo(), 'settings/starpos')));
      await assertFails(getDoc(doc(anonimo(), 'settings/billing')));
      await assertFails(getDoc(doc(cliente(), 'settings/starpos')));
    });

    it('ningún cliente escribe la configuración de envío', async () => {
      await assertFails(setDoc(doc(anonimo(), 'settings/delivery'), { precioBase: 1 }));
    });
  });

  describe('cupones', () => {
    const CUPON = { type: 'discount', value: 0.15, active: true };

    it('el cliente puede canjear un cupón si sabe el código', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'coupons/BIENVENIDO'), CUPON);
      });
      await assertSucceeds(getDoc(doc(anonimo(), 'coupons/BIENVENIDO')));
    });

    it('nadie puede listar los cupones (si no, se los copian todos)', async () => {
      await assertFails(getDocs(collection(anonimo(), 'coupons')));
      await assertFails(getDocs(collection(cliente(), 'coupons')));
    });

    it('el admin sí puede listarlos', async () => {
      await assertSucceeds(getDocs(collection(admin(), 'coupons')));
    });

    it('ningún cliente crea ni edita un cupón', async () => {
      await assertFails(setDoc(doc(anonimo(), 'coupons/TRUCHO'), CUPON));
      await assertFails(setDoc(doc(cliente(), 'coupons/TRUCHO'), CUPON));
    });

    it('el admin crea un cupón de descuento y uno de envío gratis', async () => {
      await assertSucceeds(setDoc(doc(admin(), 'coupons/DESC10'), { type: 'discount', value: 0.1 }));
      await assertSucceeds(setDoc(doc(admin(), 'coupons/ENVIOGRATIS'), { type: 'shipping_free', value: 0 }));
    });

    it('rechaza un cupón con un tipo inventado o un valor fuera de rango', async () => {
      await assertFails(setDoc(doc(admin(), 'coupons/RARO'), { type: 'dos_por_uno', value: 0.5 }));
      await assertFails(setDoc(doc(admin(), 'coupons/GRATIS'), { type: 'discount', value: 1.5 }));
      await assertFails(setDoc(doc(admin(), 'coupons/NEG'), { type: 'discount', value: -0.2 }));
    });
  });

  describe('contador de números de pedido', () => {
    // Lo maneja el endpoint con el Admin SDK, que no pasa por las reglas.
    it('desde el cliente no se lee ni se escribe', async () => {
      await assertFails(getDoc(doc(anonimo(), 'counters/orders')));
      await assertFails(getDoc(doc(cliente(), 'counters/orders')));
      await assertFails(getDoc(doc(admin(), 'counters/orders')));
      await assertFails(setDoc(doc(anonimo(), 'counters/orders'), { ultimo: 1 }));
      await assertFails(setDoc(doc(admin(), 'counters/orders'), { ultimo: 99999 }));
    });
  });

  describe('favoritos', () => {
    // La sincronización a Firestore se sacó: los favoritos viven en
    // localStorage. La colección no tiene regla propia, así que cae en el
    // catch-all y queda cerrada. Este test avisa si alguien vuelve a escribir
    // favoritos desde el cliente sin agregar la regla.
    it('la colección favorites está cerrada', async () => {
      await assertFails(setDoc(doc(cliente(), 'favorites/user1'), { ids: [1, 2] }));
      await assertFails(getDoc(doc(cliente(), 'favorites/user1')));
    });
  });
});
