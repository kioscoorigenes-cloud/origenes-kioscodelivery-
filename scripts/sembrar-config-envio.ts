/**
 * Siembra settings/delivery con el taximetro del envio y la hora de corte.
 *
 *   npx tsx scripts/sembrar-config-envio.ts            (muestra que haria)
 *   npx tsx scripts/sembrar-config-envio.ts --aplicar
 *
 * El documento no existia: hasta ahora el envio se calculaba con los defaults
 * del codigo (CONFIG_ENVIO_DEFAULT en src/utils/envio.ts). Con el documento
 * creado, German puede cambiar los valores desde el admin sin tocar el codigo
 * ni esperar un deploy.
 *
 * Con --aplicar hace un merge: si el documento ya tiene valores cargados a
 * mano, solo completa lo que falta y no pisa nada.
 */
import 'dotenv/config';

const APLICAR = process.argv.includes('--aplicar');

/** La hora a partir de la cual no se toman envios. Es el valor que ya usa el front. */
const HORA_CORTE = 21;

async function main() {
  const { getAdminFirestore } = await import('../src/services/serverAuth');
  const { CONFIG_ENVIO_DEFAULT } = await import('../src/utils/envio');
  const db = getAdminFirestore();
  if (!db) { console.error('Falta FIREBASE_SERVICE_ACCOUNT_JSON.'); process.exit(1); }

  const ref = db.collection('settings').doc('delivery');
  const snap = await ref.get();
  const actual = snap.exists ? snap.data() ?? {} : null;

  const deseado: Record<string, number> = {
    deliveryCutoffHour: HORA_CORTE,
    ...CONFIG_ENVIO_DEFAULT,
  };

  console.log('settings/delivery ' + (snap.exists ? 'YA EXISTE' : 'NO EXISTE'));
  if (actual) console.log('  actual:  ' + JSON.stringify(actual));
  console.log('  a poner: ' + JSON.stringify(deseado));

  // Con merge no se pisa lo que ya este cargado, solo se completa.
  const faltantes = Object.keys(deseado).filter(k => !actual || typeof actual[k] !== 'number');
  if (faltantes.length === 0) {
    console.log('\nNo falta ningun campo. No hay nada que hacer.');
    return;
  }
  console.log('\nCampos que faltan: ' + faltantes.join(', '));

  if (!APLICAR) {
    console.log('\nEn seco. Para escribir: npx tsx scripts/sembrar-config-envio.ts --aplicar');
    return;
  }

  const aEscribir: Record<string, number> = {};
  for (const k of faltantes) aEscribir[k] = deseado[k];
  await ref.set(aEscribir, { merge: true });
  const verif = await ref.get();
  console.log('\nEscrito. Quedo: ' + JSON.stringify(verif.data()));
}

main().catch(e => { console.error(e); process.exit(1); });
