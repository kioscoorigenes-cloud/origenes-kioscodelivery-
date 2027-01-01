/**
 * Siembra counters/orders con el ultimo numero de pedido realmente usado.
 *
 *   npx tsx scripts/sembrar-contador-pedidos.ts            (muestra que haria)
 *   npx tsx scripts/sembrar-contador-pedidos.ts --aplicar
 *
 * Solo hace falta una vez. Si el documento no existe, el endpoint arranca en
 * 1000 igual, pero eso repetiria los numeros de los pedidos de prueba que ya
 * estan en la base. Los pedidos de prueba (id 9999) se ignoran a proposito.
 */
import 'dotenv/config';

const APLICAR = process.argv.includes('--aplicar');
/** Los ids de prueba no cuentan para el maximo. */
const IGNORAR = new Set([9999]);

async function main() {
  const { getAdminFirestore } = await import('../src/services/serverAuth');
  const db = getAdminFirestore();
  if (!db) { console.error('Falta FIREBASE_SERVICE_ACCOUNT_JSON.'); process.exit(1); }

  const snap = await db.collection('orders').get();
  const ids = snap.docs
    .map(d => (d.data() as { id?: unknown }).id)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && !IGNORAR.has(n));
  const maximo = ids.length ? Math.max(...ids) : 999;

  const ref = db.collection('counters').doc('orders');
  const actual = await ref.get();
  console.log('pedidos en la base: ' + snap.size + ' (ids validos: ' + ids.length + ')');
  console.log('ultimo numero usado: ' + maximo);
  console.log('counters/orders: ' + (actual.exists ? JSON.stringify(actual.data()) : 'NO EXISTE'));
  console.log('=> el proximo pedido seria el #' + (maximo + 1));

  if (!APLICAR) { console.log('\n(simulacion: nada se escribio. Corré con --aplicar)'); return; }

  await ref.set({ ultimo: maximo, actualizadoEn: new Date().toISOString() }, { merge: true });
  const despues = await ref.get();
  console.log('\nescrito: ' + JSON.stringify(despues.data()));
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
