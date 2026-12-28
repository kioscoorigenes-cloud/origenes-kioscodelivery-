/**
 * Comparación de precios app vs StarPOS, compartida por el servidor y por la
 * pantalla de confirmación de código.
 *
 * Vive en utils/ y no en services/starpos.ts a propósito: ese módulo es de
 * servidor (firebase-admin, fetch con credenciales) y no puede entrar al
 * bundle del navegador.
 */

/** Por encima de esta diferencia relativa se avisa que puede ser otro producto. */
export const UMBRAL_DIFERENCIA_PRECIO = 0.30;

export interface DiferenciaPrecio {
  /** true si la diferencia supera el umbral. */
  difiere: boolean;
  /** Diferencia relativa respecto del precio de la app (0.5 = 50%), o null. */
  pct: number | null;
}

/**
 * Compara el precio de la app contra el de StarPOS.
 *
 * Mira la diferencia en los dos sentidos: un precio del POS muy por debajo
 * suele ser un producto más chico del mismo rubro, y uno muy por encima, uno
 * más grande. En los dos casos lo que importa es que probablemente no sea el
 * que está en la mano.
 *
 * Sin precio de alguno de los dos lados no hay nada que comparar: devuelve
 * `difiere: false` para no inventar una alarma.
 */
export function evaluarDiferenciaPrecio(
  precioApp: number | null | undefined,
  precioStarPOS: number | null | undefined
): DiferenciaPrecio {
  const a = typeof precioApp === 'number' && precioApp > 0 ? precioApp : null;
  const b = typeof precioStarPOS === 'number' && precioStarPOS > 0 ? precioStarPOS : null;
  if (a === null || b === null) return { difiere: false, pct: null };

  const pct = Math.abs(b - a) / a;
  return { difiere: pct > UMBRAL_DIFERENCIA_PRECIO, pct };
}
