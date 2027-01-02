/**
 * Costo de envío tipo taxímetro.
 *
 * Una base cubre los primeros kmBase; de ahí en adelante se cobra por cada
 * tramo de pasoMetros empezado. Los valores salen de settings/delivery y los
 * edita el admin: acá sólo están los defaults y el cálculo.
 *
 * Todo este archivo es puro (no toca Firestore ni el DOM) para poder testearlo.
 */

export interface ConfigEnvio {
  /** Lo que cuesta el envío dentro de los primeros kmBase. */
  precioBase: number;
  /** Km que entran en la base. */
  kmBase: number;
  /** Tamaño del tramo que se cobra después de la base, en metros. */
  pasoMetros: number;
  /** Lo que cuesta cada tramo empezado. */
  precioPorPaso: number;
  /** Subtotal de productos a partir del cual el envío tiene descuento. */
  umbralDescuento: number;
  /** Porcentaje de descuento sobre el envío cuando se pasa el umbral. */
  descuentoEnvioPct: number;
}

/** Lo acordado con el kiosco el 29/12/2026. */
export const CONFIG_ENVIO_DEFAULT: ConfigEnvio = {
  precioBase: 4000,
  kmBase: 1,
  pasoMetros: 100,
  precioPorPaso: 100,
  umbralDescuento: 20000,
  descuentoEnvioPct: 20,
};

const num = (v: unknown, def: number, min: number, max: number): number => {
  // null, undefined, booleanos y objetos son "no hay dato", no 0: si no se
  // filtraran, Number(null) daria 0 y un campo vacio pondria el envio en cero.
  if (typeof v !== 'number' && typeof v !== 'string') return def;
  const n = typeof v === 'number' ? v : Number(v.trim());
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};

/**
 * Normaliza lo que haya en settings/delivery. Un valor roto o faltante cae al
 * default: el cliente nunca tiene que ver un envío en NaN.
 */
export function leerConfigEnvio(data: unknown): ConfigEnvio {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    precioBase: num(d.precioBase, CONFIG_ENVIO_DEFAULT.precioBase, 0, 1_000_000),
    kmBase: num(d.kmBase, CONFIG_ENVIO_DEFAULT.kmBase, 0, 100),
    // Un paso de 0 metros dividiría por cero: el mínimo es 1 metro.
    pasoMetros: Math.round(num(d.pasoMetros, CONFIG_ENVIO_DEFAULT.pasoMetros, 1, 100_000)),
    precioPorPaso: num(d.precioPorPaso, CONFIG_ENVIO_DEFAULT.precioPorPaso, 0, 1_000_000),
    umbralDescuento: num(d.umbralDescuento, CONFIG_ENVIO_DEFAULT.umbralDescuento, 0, 100_000_000),
    descuentoEnvioPct: num(d.descuentoEnvioPct, CONFIG_ENVIO_DEFAULT.descuentoEnvioPct, 0, 100),
  };
}

export interface CostoEnvio {
  /** Lo que se cobra finalmente. */
  total: number;
  /** base + extra, antes del descuento. */
  bruto: number;
  /** La parte fija. */
  base: number;
  /** Lo que suman los tramos después de la base. */
  extra: number;
  /** Metros que quedaron fuera de la base. */
  metrosExtra: number;
  /** Tramos cobrados (metrosExtra / pasoMetros, redondeado para arriba). */
  pasos: number;
  /** Monto del descuento por compra grande. */
  descuento: number;
  /** Porcentaje aplicado (0 si no hubo descuento). */
  descuentoPct: number;
  /** true si el envío quedó en 0 por un cupón de envío gratis. */
  gratisPorCupon: boolean;
}

export interface OpcionesEnvio {
  /** Cupón de envío gratis: pisa todo y deja el envío en 0. */
  cuponEnvioGratis?: boolean;
}

/**
 * Costo del envío para una distancia y un subtotal de productos.
 *
 * Los metros se calculan redondeando antes de dividir: (2,3 - 1) * 1000 da
 * 1300.0000000000002 en punto flotante y sin redondear se cobraría un tramo
 * de más.
 */
export function calcularEnvio(
  distanciaKm: number,
  subtotal: number,
  cfg: ConfigEnvio = CONFIG_ENVIO_DEFAULT,
  opts: OpcionesEnvio = {}
): CostoEnvio {
  const km = Number.isFinite(distanciaKm) && distanciaKm > 0 ? distanciaKm : 0;
  const base = Math.round(cfg.precioBase);

  const metrosExtra = Math.max(0, Math.round((km - cfg.kmBase) * 1000));
  const pasos = metrosExtra > 0 ? Math.ceil(metrosExtra / cfg.pasoMetros) : 0;
  const extra = Math.round(pasos * cfg.precioPorPaso);
  const bruto = base + extra;

  // El descuento se aplica sobre el envío completo (base + metros), no sólo
  // sobre la base.
  // "A partir de" el umbral, o sea >= y no >: un pedido de exactamente $20.000
  // tiene que llevar el descuento. Antes quedaba afuera por un peso.
  const aplicaDescuento =
    cfg.descuentoEnvioPct > 0 && subtotal >= cfg.umbralDescuento;
  const descuentoPct = aplicaDescuento ? cfg.descuentoEnvioPct : 0;
  const descuento = aplicaDescuento ? Math.round((bruto * cfg.descuentoEnvioPct) / 100) : 0;

  const gratisPorCupon = opts.cuponEnvioGratis === true;
  const total = gratisPorCupon ? 0 : Math.max(0, bruto - descuento);

  return {
    total, bruto, base, extra, metrosExtra, pasos,
    descuento: gratisPorCupon ? 0 : descuento,
    descuentoPct: gratisPorCupon ? 0 : descuentoPct,
    gratisPorCupon,
  };
}

const pesos = (n: number) =>
  new Intl.NumberFormat('es-AR', {
    style: 'currency', currency: 'ARS',
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(n);

/** Km con coma decimal y sin ceros de más: 1,3 · 0,5 · 2 */
export function kmTexto(metros: number): string {
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(metros / 1000);
}

/**
 * El desglose que ve el cliente: "Base $4.000 + 1,3 km extra $1.300".
 * Sin metros extra muestra sólo la base.
 */
export function textoDesgloseEnvio(c: CostoEnvio): string {
  const base = `Base ${pesos(c.base)}`;
  if (c.metrosExtra <= 0) return base;
  return `${base} + ${kmTexto(c.metrosExtra)} km extra ${pesos(c.extra)}`;
}

/** "Un pedido de $25.000 a 2 km paga envío $4.240" — para el admin. */
export function ejemploEnvio(subtotal: number, km: number, cfg: ConfigEnvio): string {
  const c = calcularEnvio(km, subtotal, cfg);
  const detalle = c.descuento > 0
    ? ` (${textoDesgloseEnvio(c)} − ${c.descuentoPct}% = ${pesos(c.total)})`
    : ` (${textoDesgloseEnvio(c)})`;
  return `Un pedido de ${pesos(subtotal)} a ${kmTexto(km * 1000)} km paga envío ${pesos(c.total)}${detalle}`;
}
