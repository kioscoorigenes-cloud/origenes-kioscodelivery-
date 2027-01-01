/**
 * VERIFICA LAS REGLAS YA DESPLEGADAS, con el SDK CLIENTE y SIN SESION.
 *
 *   npx tsx scripts/verificar-reglas-produccion.ts            (solo los DENY)
 *   npx tsx scripts/verificar-reglas-produccion.ts --con-escritura
 *
 * Es el mismo camino que recorre el checkout de un cliente: SDK web, sin auth,
 * contra la base real. Es la prueba definitiva de que un pedido se puede crear.
 *
 * Por defecto corre SOLO los casos que esperan DENY, que no escriben nada.
 * Con --con-escritura agrega UN pedido de prueba (id 9999, nombre bien visible)
 * para comprobar el camino feliz. Ese documento queda en la base: los pedidos
 * no se borran nunca. Cancelalo desde el panel o con el script de cancelacion.
 */
import 'dotenv/config';
import { initializeApp, deleteApp } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc, getDocs, collection, deleteDoc } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const CON_ESCRITURA = process.argv.includes('--con-escritura');

const PEDIDO_PRUEBA = {
  id: 9999,
  timestamp: new Date().toISOString(),
  items: [{ id: 1, name: 'PRUEBA DE REGLAS', qty: 1, price: 100 }],
  subtotal: 100,
  delivery: 'retiro' as const,
  shipping: 0,
  total: 100,
  status: 'pendiente' as const,
  customerName: 'PRUEBA REGLAS - NO PREPARAR',
  customerPhone: '0000000000',
  customerLocation: null,
  paymentMethod: 'Efectivo',
  paymentStatus: 'pendiente',
  deliveryDay: 'same',
  scheduledDate: new Date().toISOString().slice(0, 10),
  qrDiscountAmount: 0,
};

async function main() {
  const app = initializeApp(firebaseConfig, 'verificacion-reglas');
  const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

  let ok = 0, mal = 0;
  const probar = async (nombre: string, espera: 'ALLOW' | 'DENY', fn: () => Promise<unknown>) => {
    let paso: boolean;
    let detalle = '';
    try {
      await fn();
      paso = espera === 'ALLOW';
      if (!paso) detalle = 'la operación fue PERMITIDA y no debía';
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      paso = espera === 'DENY';
      if (!paso) detalle = msg;
    }
    if (paso) ok++; else mal++;
    console.log((paso ? '  ok  ' : ' FALLA') + `  [${espera}]  ${nombre}` + (detalle ? '\n          ' + detalle : ''));
  };

  console.log('=== Reglas DESPLEGADAS, SDK cliente, sin sesión ===\n');

  console.log('-- lo que tiene que estar permitido --');
  await probar('leer el catálogo', 'ALLOW', () => getDocs(collection(db, 'products')));
  await probar('leer settings/delivery', 'ALLOW', () => getDoc(doc(db, 'settings', 'delivery')));
  await probar('leer las zonas de envío', 'ALLOW', () => getDocs(collection(db, 'delivery_zones')));
  await probar('seguir UN pedido por su id', 'ALLOW', () => getDoc(doc(db, 'orders', '1000')));

  console.log('\n-- lo que tiene que estar prohibido --');
  await probar('listar todos los pedidos', 'DENY', () => getDocs(collection(db, 'orders')));
  await probar('leer las credenciales de StarPOS', 'DENY', () => getDoc(doc(db, 'settings', 'starpos')));
  await probar('leer la configuración de facturación', 'DENY', () => getDoc(doc(db, 'settings', 'billing')));
  await probar('listar los administradores', 'DENY', () => getDocs(collection(db, 'admins')));
  await probar('escribir un producto', 'DENY', () =>
    setDoc(doc(db, 'products', '42'), { id: 42, name: 'H', name_lower: 'h', brand: '', price: 1, cat: 'x', desc: '', inStock: true }));
  await probar('borrar un pedido', 'DENY', () => deleteDoc(doc(db, 'orders', '1000')));
  await probar('crear un pedido con un campo fuera de la whitelist', 'DENY', () =>
    setDoc(doc(db, 'orders', 'rechazado-1'), { ...PEDIDO_PRUEBA, bypassedAdmin: true }));
  await probar('crear un pedido ya "entregado"', 'DENY', () =>
    setDoc(doc(db, 'orders', 'rechazado-2'), { ...PEDIDO_PRUEBA, status: 'entregado' }));
  await probar('crear un pedido sin artículos', 'DENY', () =>
    setDoc(doc(db, 'orders', 'rechazado-3'), { ...PEDIDO_PRUEBA, items: [] }));
  await probar('crear un pedido con total negativo', 'DENY', () =>
    setDoc(doc(db, 'orders', 'rechazado-4'), { ...PEDIDO_PRUEBA, total: -1 }));
  await probar('crear un pedido con cupón del 150%', 'DENY', () =>
    setDoc(doc(db, 'orders', 'rechazado-5'), { ...PEDIDO_PRUEBA, couponCode: 'X', couponPercent: 150, couponDiscountAmount: 0 }));
  await probar('listar todos los cupones', 'DENY', () => getDocs(collection(db, 'coupons')));
  await probar('crear un cupón', 'DENY', () =>
    setDoc(doc(db, 'coupons', 'TRUCHO'), { type: 'discount', value: 0.9 }));
  await probar('leer el contador de pedidos', 'DENY', () => getDoc(doc(db, 'counters', 'orders')));
  await probar('escribir el contador de pedidos', 'DENY', () =>
    setDoc(doc(db, 'counters', 'orders'), { ultimo: 1 }));
  await probar('escribir favoritos (se sacó la sincronización)', 'DENY', () =>
    setDoc(doc(db, 'favorites', 'cualquiera'), { ids: [1] }));

  // El canje de cupón por código sí tiene que andar: el cliente escribe el
  // código en el checkout y la app lee ese documento puntual.
  console.log('\n-- canje de cupón por código --');
  await probar('leer UN cupón por su código', 'ALLOW', () => getDoc(doc(db, 'coupons', 'BIENVENIDO')));

  if (CON_ESCRITURA) {
    console.log('\n-- camino feliz (ESCRIBE un pedido de prueba) --');
    const id = 'PRUEBA-REGLAS-' + Date.now();
    await probar('crear un pedido sin cupón ni cashAmount (el que fallaba)', 'ALLOW', () =>
      setDoc(doc(db, 'orders', id), PEDIDO_PRUEBA));
    console.log('          documento creado: orders/' + id);
  } else {
    console.log('\n-- camino feliz: no se probó (sin --con-escritura) --');
  }

  console.log('\n=== ' + ok + ' ok, ' + mal + ' fallas ===');
  await deleteApp(app);
  process.exit(mal > 0 ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
