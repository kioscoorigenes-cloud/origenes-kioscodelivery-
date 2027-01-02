/**
 * Edición de un pedido desde el panel: cambiar cantidades, sacar un artículo,
 * reemplazarlo por otro del catálogo o agregar uno nuevo.
 *
 * Todo lo que cambia el total vive acá, en funciones puras: el admin no puede
 * dejar un pedido donde subtotal - descuentos + envío no dé el total.
 */
import type { Order, OrderItem } from '../types';
import type { ConfigEnvio } from './envio';

/** Estados en los que todavía se puede tocar el pedido: antes de salir a la calle. */
const EDITABLES: Order['status'][] = [
  'pending_confirmation',
  'pendiente',
  'confirmado',
  'en_preparacion',
];

export function sePuedeEditar(status: Order['status']): boolean {
  return EDITABLES.includes(status);
}

export interface ModificacionPedido {
  /** ISO del momento del cambio. */
  fecha: string;
  /** Quién lo cambió (email del admin). */
  admin: string;
  totalAnterior: number;
  totalNuevo: number;
}

export interface TotalesPedido {
  subtotal: number;
  /** Envío antes del descuento por compra grande. */
  shippingBruto: number;
  /** Lo que se cobra de envío. */
  shipping: number;
  /** Descuento aplicado sobre el envío. */
  shippingDescuento: number;
  couponDiscountAmount: number;
  total: number;
}

/** Un cupón de envío gratis se guardó sin porcentaje y sin monto. */
function tieneCuponEnvioGratis(o: Pick<Order, 'couponCode' | 'couponPercent' | 'couponDiscountAmount'>): boolean {
  return !!o.couponCode && !(o.couponPercent && o.couponPercent > 0);
}

/**
 * Recalcula el pedido con una lista de artículos nueva.
 *
 * El envío se recalcula desde shippingBruto (base + metros, sin descuento): el
 * taxímetro depende de la distancia, que no cambia al editar los artículos, pero
 * el descuento por compra grande sí, porque depende del subtotal.
 *
 * Los pedidos anteriores al taxímetro no tienen shippingBruto; para esos se usa
 * el envío cobrado, que en esa época no tenía descuento.
 */
export function recalcularTotales(
  o: Order,
  items: OrderItem[],
  cfg: ConfigEnvio
): TotalesPedido {
  const subtotal = Math.round(
    items.reduce((acc, it) => acc + Math.round(it.price) * Math.max(0, Math.round(it.qty)), 0)
  );

  const esEnvio = o.delivery === 'envio';
  const brutoGuardado = typeof o.shippingBruto === 'number' && Number.isFinite(o.shippingBruto)
    ? o.shippingBruto
    : o.shipping;
  const shippingBruto = esEnvio ? Math.max(0, Math.round(brutoGuardado)) : 0;

  const envioGratis = tieneCuponEnvioGratis(o);
  // >= y no >, igual que calcularEnvio: el descuento es "a partir de" el
  // umbral. Si las dos cuentas no coinciden, editar un pedido de exactamente
  // $20.000 le cambiaba el envio al cliente.
  const aplicaDescuento =
    esEnvio && !envioGratis && cfg.descuentoEnvioPct > 0 && subtotal >= cfg.umbralDescuento;
  const shippingDescuento = aplicaDescuento
    ? Math.round((shippingBruto * cfg.descuentoEnvioPct) / 100)
    : 0;
  const shipping = envioGratis ? 0 : Math.max(0, shippingBruto - shippingDescuento);

  // El cupón de descuento es un porcentaje del subtotal: si cambian los
  // artículos, cambia el descuento.
  const pct = o.couponPercent && o.couponPercent > 0 ? o.couponPercent : 0;
  const couponDiscountAmount = pct > 0 ? Math.round((subtotal * pct) / 100) : 0;

  const qr = typeof o.qrDiscountAmount === 'number' ? o.qrDiscountAmount : 0;
  const total = Math.round(subtotal - qr - couponDiscountAmount + shipping);

  return { subtotal, shippingBruto, shipping, shippingDescuento, couponDiscountAmount, total };
}

/**
 * El pedido ya editado, listo para guardar: artículos nuevos, totales
 * recalculados y una entrada más en el historial.
 *
 * Nunca escribe un pedido sin artículos: eso se cancela, no se vacía.
 */
export function aplicarEdicion(
  o: Order,
  items: OrderItem[],
  cfg: ConfigEnvio,
  admin: string,
  ahora = new Date()
): Order {
  const limpios = items
    .map(it => ({ ...it, qty: Math.max(0, Math.round(it.qty)) }))
    .filter(it => it.qty > 0);
  if (limpios.length === 0) {
    throw new Error('El pedido no puede quedar sin artículos: cancelalo en vez de vaciarlo.');
  }
  if (limpios.length > 100) {
    throw new Error('Un pedido no puede tener más de 100 artículos.');
  }

  const t = recalcularTotales(o, limpios, cfg);
  const entrada: ModificacionPedido = {
    fecha: ahora.toISOString(),
    admin: String(admin || 'admin').slice(0, 200),
    totalAnterior: o.total,
    totalNuevo: t.total,
  };

  const previas = Array.isArray(o.modificaciones) ? o.modificaciones : [];
  const editado: Order = {
    ...o,
    items: limpios,
    subtotal: t.subtotal,
    shipping: t.shipping,
    shippingBruto: t.shippingBruto,
    total: t.total,
    // Se guardan las últimas 20: alcanza para auditar y entra en el documento.
    modificaciones: [...previas, entrada].slice(-20),
  };
  if (t.couponDiscountAmount > 0 || typeof o.couponDiscountAmount === 'number') {
    editado.couponDiscountAmount = t.couponDiscountAmount;
  }
  return editado;
}

/** El total con el que se creó el pedido, antes de cualquier edición. */
export function totalOriginal(o: Order): number | null {
  const m = Array.isArray(o.modificaciones) ? o.modificaciones : [];
  if (m.length === 0) return null;
  return m[0].totalAnterior;
}

/** "Modificado: total original $12.000 → nuevo $15.300" */
export function textoModificado(o: Order): string | null {
  const orig = totalOriginal(o);
  if (orig === null) return null;
  const pesos = (n: number) =>
    new Intl.NumberFormat('es-AR', {
      style: 'currency', currency: 'ARS',
      minimumFractionDigits: 0, maximumFractionDigits: 0,
    }).format(n);
  return `Modificado: total original ${pesos(orig)} → nuevo ${pesos(o.total)}`;
}
