/**
 * Formas de pago. Son dos y las dos se cobran al recibir el pedido:
 * efectivo o el posnet que lleva el repartidor (tarjeta o QR).
 * No aceptamos transferencias.
 */

/** Lo que se guarda en order.paymentMethod. */
export const PAGO_EFECTIVO = 'Efectivo';
export const PAGO_POSNET = 'Posnet al recibir (tarjeta o QR)';

export type FormaPago = 'efectivo' | 'tarjeta_posnet';

/**
 * Si el pedido se cobra en efectivo. Mira el texto guardado porque los pedidos
 * viejos tienen etiquetas distintas ("Efectivo (Abonás al recibir)") y los que
 * no tienen nada son de cuando efectivo era el único método.
 */
export function esPagoEfectivo(metodo?: string | null): boolean {
  const m = String(metodo || '').toLowerCase();
  if (!m.trim()) return true;
  return m.includes('efectivo');
}

/** La forma de pago como código, para los selectores del admin. */
export function formaPagoDe(metodo?: string | null): FormaPago {
  return esPagoEfectivo(metodo) ? 'efectivo' : 'tarjeta_posnet';
}

/** El texto guardado que corresponde a cada forma. */
export function etiquetaGuardada(forma: FormaPago): string {
  return forma === 'efectivo' ? PAGO_EFECTIVO : PAGO_POSNET;
}

const pesos = (n: number) =>
  new Intl.NumberFormat('es-AR', {
    style: 'currency', currency: 'ARS',
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(n);

/**
 * Lo que el repartidor necesita leer de un vistazo:
 *   "💵 Efectivo — abona con $10.000, vuelto $4.700"
 *   "💵 Efectivo — no avisó con cuánto abona"
 *   "💳 Llevar posnet"
 */
export function textoPagoAdmin(
  metodo: string | null | undefined,
  total: number,
  cashAmount?: number | null
): string {
  if (!esPagoEfectivo(metodo)) return '💳 Llevar posnet';
  const con = typeof cashAmount === 'number' && Number.isFinite(cashAmount) && cashAmount > 0
    ? cashAmount
    : null;
  if (con === null) return '💵 Efectivo — no avisó con cuánto abona';
  const vuelto = Math.round(con - total);
  if (vuelto < 0) return `💵 Efectivo — abona con ${pesos(con)} (falta ${pesos(-vuelto)})`;
  if (vuelto === 0) return `💵 Efectivo — abona con ${pesos(con)}, pago justo`;
  return `💵 Efectivo — abona con ${pesos(con)}, vuelto ${pesos(vuelto)}`;
}
