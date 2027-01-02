import { describe, it, expect } from 'vitest';
import {
  sePuedeEditar,
  recalcularTotales,
  aplicarEdicion,
  totalOriginal,
  textoModificado,
} from '../src/utils/pedidoEdicion';
import { CONFIG_ENVIO_DEFAULT } from '../src/utils/envio';
import type { Order, OrderItem } from '../src/types';

const cfg = CONFIG_ENVIO_DEFAULT;
const txt = (s: string) => s.replace(/\u00a0/g, ' ');

const item = (id: number, name: string, qty: number, price: number): OrderItem =>
  ({ id, name, qty, price });

/** Pedido de envío a 2,3 km: envío bruto $5.300. */
const pedido = (extra: Partial<Order> = {}): Order => ({
  docId: 'abc',
  id: 1042,
  timestamp: '2026-12-30T12:00:00.000Z',
  items: [item(1, 'COCA 2,25L', 2, 4000), item(2, 'PAPAS LAYS', 1, 2500)],
  subtotal: 10500,
  delivery: 'envio',
  shipping: 5300,
  shippingBruto: 5300,
  total: 15800,
  status: 'pendiente',
  customerName: 'Germán',
  customerPhone: '2901602109',
  ...extra,
});

describe('sePuedeEditar', () => {
  it('se puede antes de salir a la calle', () => {
    expect(sePuedeEditar('pending_confirmation')).toBe(true);
    expect(sePuedeEditar('pendiente')).toBe(true);
    expect(sePuedeEditar('confirmado')).toBe(true);
    expect(sePuedeEditar('en_preparacion')).toBe(true);
  });

  it('no se puede cuando ya salió o terminó', () => {
    expect(sePuedeEditar('en_camino')).toBe(false);
    expect(sePuedeEditar('listo')).toBe(false);
    expect(sePuedeEditar('entregado')).toBe(false);
    expect(sePuedeEditar('cancelado')).toBe(false);
  });
});

describe('recalcularTotales', () => {
  it('cambiar una cantidad arrastra subtotal y total', () => {
    const o = pedido();
    const t = recalcularTotales(o, [item(1, 'COCA 2,25L', 3, 4000), item(2, 'PAPAS LAYS', 1, 2500)], cfg);
    expect(t.subtotal).toBe(14500);
    expect(t.shipping).toBe(5300);
    expect(t.total).toBe(19800);
  });

  it('sacar un artículo baja el total', () => {
    const t = recalcularTotales(pedido(), [item(1, 'COCA 2,25L', 2, 4000)], cfg);
    expect(t.subtotal).toBe(8000);
    expect(t.total).toBe(13300);
  });

  it('si al agregar se pasa el umbral, aparece el descuento de envío', () => {
    const t = recalcularTotales(pedido(), [item(1, 'FERNET', 1, 25000)], cfg);
    expect(t.subtotal).toBe(25000);
    expect(t.shippingBruto).toBe(5300);
    expect(t.shippingDescuento).toBe(1060);
    expect(t.shipping).toBe(4240);
    expect(t.total).toBe(29240);
  });

  it('si al sacar artículos se baja del umbral, el descuento desaparece', () => {
    // El pedido ya venía con descuento: envío cobrado 4.240 sobre un bruto 5.300.
    const o = pedido({ subtotal: 25000, shipping: 4240, shippingBruto: 5300, total: 29240 });
    const t = recalcularTotales(o, [item(1, 'COCA 2,25L', 1, 4000)], cfg);
    expect(t.shippingDescuento).toBe(0);
    expect(t.shipping).toBe(5300);
    expect(t.total).toBe(9300);
  });

  // Las dos cuentas del envio (calcularEnvio en el checkout y recalcularTotales
  // en el panel) tienen que coincidir en el borde, o editar un pedido de justo
  // $20.000 le cambiaria el envio al cliente sin motivo.
  it('el borde del umbral coincide con el del checkout: 20.000 lleva descuento', () => {
    const justo = recalcularTotales(pedido(), [item(1, 'COMBO', 1, 20000)], cfg);
    expect(justo.subtotal).toBe(20000);
    expect(justo.shippingDescuento).toBe(1060);
    expect(justo.shipping).toBe(4240);

    const unoMenos = recalcularTotales(pedido(), [item(1, 'COMBO', 1, 19999)], cfg);
    expect(unoMenos.shippingDescuento).toBe(0);
    expect(unoMenos.shipping).toBe(5300);
  });

  it('un pedido de retiro no paga envío aunque se edite', () => {
    const o = pedido({ delivery: 'retiro', shipping: 0, shippingBruto: 0, total: 10500 });
    const t = recalcularTotales(o, [item(1, 'FERNET', 1, 30000)], cfg);
    expect(t.shipping).toBe(0);
    expect(t.shippingBruto).toBe(0);
    expect(t.total).toBe(30000);
  });

  it('el cupón de envío gratis se respeta al editar', () => {
    const o = pedido({ couponCode: 'ENVIOGRATIS', couponPercent: 0, couponDiscountAmount: 0, shipping: 0 });
    const t = recalcularTotales(o, [item(1, 'FERNET', 1, 30000)], cfg);
    expect(t.shipping).toBe(0);
    expect(t.shippingDescuento).toBe(0);
    expect(t.total).toBe(30000);
  });

  it('el cupón de descuento se recalcula sobre el subtotal nuevo', () => {
    const o = pedido({ couponCode: 'ORIGENES10', couponPercent: 10, couponDiscountAmount: 1050 });
    const t = recalcularTotales(o, [item(1, 'COCA 2,25L', 5, 4000)], cfg);
    expect(t.subtotal).toBe(20000);
    expect(t.couponDiscountAmount).toBe(2000);
    // 20.000 alcanza el umbral, asi que el envio tambien lleva su 20%: el
    // cupon del subtotal y el descuento del envio se suman, no se pisan.
    expect(t.shippingDescuento).toBe(1060);
    expect(t.total).toBe(22240); // 20.000 - 2.000 + 4.240
  });

  it('un pedido viejo sin shippingBruto usa el envío que se cobró', () => {
    const o = pedido({ shippingBruto: undefined, shipping: 7000 });
    const t = recalcularTotales(o, [item(1, 'COCA 2,25L', 1, 4000)], cfg);
    expect(t.shippingBruto).toBe(7000);
    expect(t.shipping).toBe(7000);
    expect(t.total).toBe(11000);
  });

  it('el desglose siempre cierra: subtotal - descuentos + envío = total', () => {
    const o = pedido({ couponCode: 'ORIGENES15', couponPercent: 15, qrDiscountAmount: 0 });
    const items = [item(1, 'COCA 2,25L', 7, 4333)];
    const t = recalcularTotales(o, items, cfg);
    expect(t.total).toBe(t.subtotal - t.couponDiscountAmount + t.shipping);
  });
});

describe('aplicarEdicion', () => {
  it('guarda los artículos nuevos, los totales y el historial', () => {
    const o = pedido();
    const ahora = new Date('2026-12-30T15:30:00.000Z');
    const e = aplicarEdicion(o, [item(1, 'COCA 2,25L', 3, 4000)], cfg, 'kiosco.origenes@gmail.com', ahora);

    expect(e.items).toHaveLength(1);
    expect(e.subtotal).toBe(12000);
    expect(e.total).toBe(17300);
    expect(e.modificaciones).toEqual([{
      fecha: '2026-12-30T15:30:00.000Z',
      admin: 'kiosco.origenes@gmail.com',
      totalAnterior: 15800,
      totalNuevo: 17300,
    }]);
  });

  it('no toca el cliente, la dirección ni la forma de pago', () => {
    const o = pedido({ customerLocation: 'Zona: Centro / Calle 123', paymentMethod: 'Efectivo', cashAmount: 20000 });
    const e = aplicarEdicion(o, [item(1, 'COCA 2,25L', 1, 4000)], cfg, 'admin@x.com');
    expect(e.customerLocation).toBe('Zona: Centro / Calle 123');
    expect(e.paymentMethod).toBe('Efectivo');
    expect(e.cashAmount).toBe(20000);
    expect(e.customerName).toBe('Germán');
    expect(e.status).toBe('pendiente');
  });

  it('las cantidades en 0 se sacan del pedido', () => {
    const e = aplicarEdicion(
      pedido(),
      [item(1, 'COCA 2,25L', 2, 4000), item(2, 'PAPAS LAYS', 0, 2500)],
      cfg, 'admin@x.com'
    );
    expect(e.items.map(i => i.id)).toEqual([1]);
    expect(e.subtotal).toBe(8000);
  });

  it('se niega a dejar el pedido vacío', () => {
    expect(() => aplicarEdicion(pedido(), [], cfg, 'admin@x.com'))
      .toThrow(/sin artículos/);
    expect(() => aplicarEdicion(pedido(), [item(1, 'COCA', 0, 4000)], cfg, 'admin@x.com'))
      .toThrow(/sin artículos/);
  });

  it('cada edición suma una entrada y el historial se corta en 20', () => {
    let o = pedido();
    for (let i = 1; i <= 22; i++) {
      o = aplicarEdicion(o, [item(1, 'COCA 2,25L', i, 4000)], cfg, 'admin@x.com');
    }
    expect(o.modificaciones).toHaveLength(20);
    // La ultima entrada es la mas reciente.
    expect(o.modificaciones![19].totalNuevo).toBe(o.total);
  });

  it('el total original sobrevive a varias ediciones', () => {
    let o = pedido();
    o = aplicarEdicion(o, [item(1, 'COCA 2,25L', 3, 4000)], cfg, 'admin@x.com');
    o = aplicarEdicion(o, [item(1, 'COCA 2,25L', 4, 4000)], cfg, 'admin@x.com');
    expect(totalOriginal(o)).toBe(15800);
    expect(txt(textoModificado(o)!)).toBe('Modificado: total original $ 15.800 → nuevo $ 21.300');
  });

  it('un pedido sin editar no muestra el cartel', () => {
    expect(totalOriginal(pedido())).toBe(null);
    expect(textoModificado(pedido())).toBe(null);
  });
});
