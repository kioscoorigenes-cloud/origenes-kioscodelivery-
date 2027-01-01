/**
 * Deteccion de alcohol para el age-gate +18 (politica de Google Play).
 *
 * Los productos se reconocen por categoria (ALCOHOL_CATS). Los combos no
 * tienen categoria —solo nombre y un detalle en texto—, asi que se los
 * reconoce por palabra clave. Un falso positivo solo agrega una confirmacion
 * de edad de mas; un falso negativo deja vender alcohol sin preguntar, que es
 * el lado caro del error. Por eso la lista es amplia a proposito.
 *
 * Archivo puro (no toca React ni Firestore) para poder testearlo.
 */

/** Palabras que delatan alcohol en el nombre o el detalle de un combo. */
export const PALABRAS_ALCOHOL = [
  'cerveza', 'birra', 'fernet', 'vino', 'vodka', 'whisky', 'whiskey', 'gin',
  'ron', 'tequila', 'aperitivo', 'aperol', 'campari', 'gancia', 'licor',
  'champagne', 'champan', 'espumante', 'sidra', 'branca', 'quilmes', 'stella',
  'heineken', 'corona', 'andes', 'brahma', 'smirnoff', 'absolut', 'jagermeister',
  'baileys', 'malbec', 'cabernet', 'tinto', 'beagle', 'patagonia', 'schneider',
  'isenbeck', 'budweiser', 'imperial', 'cinzano', 'martini', 'johnnie',
  'ballantine', 'skyy', 'bombay',
];

/**
 * Si un texto libre (nombre + detalle de un combo) menciona alcohol.
 *
 * Se busca con limites de palabra —admitiendo el plural— para que 'cerveza'
 * matchee 'cervezas' pero 'ron' no matchee 'ronda' ni 'corona' 'coronadas'.
 * Acentos y mayusculas no importan.
 */
export function textoTieneAlcohol(texto: unknown): boolean {
  if (typeof texto !== 'string' || texto.trim() === '') return false;
  const limpio = texto
    .toLowerCase()
    .normalize('NFD')
    // eslint-disable-next-line no-misleading-character-class
    .replace(/[\u0300-\u036f]/g, '');
  return PALABRAS_ALCOHOL.some(w =>
    new RegExp(`(^|[^a-z0-9])${w}(s|es)?([^a-z0-9]|$)`).test(limpio));
}
