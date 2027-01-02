import { describe, it, expect } from 'vitest';
import {
  calcularEnvio,
  leerConfigEnvio,
  textoDesgloseEnvio,
  ejemploEnvio,
  kmTexto,
  CONFIG_ENVIO_DEFAULT,
  type ConfigEnvio,
} from '../src/utils/envio';

const cfg = CONFIG_ENVIO_DEFAULT;

describe('calcularEnvio — los cuatro casos que pidió el kiosco', () => {
  it('0,8 km: dentro de la base, paga sólo la base', () => {
    const c = calcularEnvio(0.8, 5000, cfg);
    expect(c.total).toBe(4000);
    expect(c.metrosExtra).toBe(0);
    expect(c.pasos).toBe(0);
    expect(c.extra).toBe(0);
  });

  it('1 km: el límite exacto de la base todavía no suma metros', () => {
    const c = calcularEnvio(1, 5000, cfg);
    expect(c.total).toBe(4000);
    expect(c.metrosExtra).toBe(0);
  });

  it('1,05 km: 50 m extra cobran un tramo entero', () => {
    const c = calcularEnvio(1.05, 5000, cfg);
    expect(c.metrosExtra).toBe(50);
    expect(c.pasos).toBe(1);
    expect(c.total).toBe(4100);
  });

  it('2,3 km: 1300 m extra son exactamente 13 tramos, no 14', () => {
    // En punto flotante (2.3 - 1) * 1000 da 1300.0000000000002: sin redondear
    // antes de dividir se cobraría un tramo de mas.
    const c = calcularEnvio(2.3, 5000, cfg);
    expect(c.metrosExtra).toBe(1300);
    expect(c.pasos).toBe(13);
    expect(c.extra).toBe(1300);
    expect(c.total).toBe(5300);
  });
});

describe('calcularEnvio — descuento por compra grande', () => {
  it('abajo del umbral no hay descuento', () => {
    const c = calcularEnvio(2.3, 19999, cfg);
    expect(c.descuento).toBe(0);
    expect(c.descuentoPct).toBe(0);
    expect(c.total).toBe(5300);
  });

  it('desde el umbral descuenta 20% sobre base + metros', () => {
    const c = calcularEnvio(2.3, 20001, cfg);
    expect(c.bruto).toBe(5300);
    expect(c.descuentoPct).toBe(20);
    expect(c.descuento).toBe(1060);
    expect(c.total).toBe(4240);
  });

  it('el ejemplo del kiosco: $4.000 pasan a $3.200', () => {
    const c = calcularEnvio(1, 25000, cfg);
    expect(c.descuento).toBe(800);
    expect(c.total).toBe(3200);
  });

  // El kiosco lo pidio como "a partir de" $20.000, no "mas de": el borde
  // exacto entra. Antes un pedido de justo $20.000 se quedaba sin descuento.
  it('el umbral entra: justo 20.000 YA lleva descuento', () => {
    expect(calcularEnvio(1, 19999, cfg).total).toBe(4000);   // un peso menos: sin descuento
    expect(calcularEnvio(1, 20000, cfg).total).toBe(3200);   // justo: con descuento
    expect(calcularEnvio(1, 20000.5, cfg).total).toBe(3200);
    expect(calcularEnvio(1, 20001, cfg).total).toBe(3200);
  });

  it('el borde respeta el umbral que este configurado, no el 20.000 fijo', () => {
    const otro: ConfigEnvio = { ...cfg, umbralDescuento: 35000 };
    expect(calcularEnvio(1, 34999, otro).descuentoPct).toBe(0);
    expect(calcularEnvio(1, 35000, otro).descuentoPct).toBe(20);
  });

  it('el descuento se redondea al peso', () => {
    const raro: ConfigEnvio = { ...cfg, precioBase: 4001, descuentoEnvioPct: 33 };
    const c = calcularEnvio(1, 25000, raro);
    expect(c.descuento).toBe(1320); // 4001 * 0,33 = 1320,33
    expect(c.total).toBe(2681);
    expect(Number.isInteger(c.total)).toBe(true);
  });

  it('un porcentaje en 0 desactiva el descuento', () => {
    const sinDto: ConfigEnvio = { ...cfg, descuentoEnvioPct: 0 };
    const c = calcularEnvio(2.3, 999999, sinDto);
    expect(c.descuento).toBe(0);
    expect(c.total).toBe(5300);
  });
});

describe('calcularEnvio — cupón de envío gratis', () => {
  it('el cupón deja el envío en 0 aunque haya metros extra', () => {
    const c = calcularEnvio(2.3, 5000, cfg, { cuponEnvioGratis: true });
    expect(c.total).toBe(0);
    expect(c.gratisPorCupon).toBe(true);
    // El bruto se conserva para poder mostrar "Gratis" tachando el costo real.
    expect(c.bruto).toBe(5300);
  });

  it('con cupón no se muestra además el descuento por compra grande', () => {
    const c = calcularEnvio(2.3, 50000, cfg, { cuponEnvioGratis: true });
    expect(c.total).toBe(0);
    expect(c.descuento).toBe(0);
    expect(c.descuentoPct).toBe(0);
  });
});

describe('calcularEnvio — bordes', () => {
  it('una distancia inválida o negativa se trata como 0 km', () => {
    expect(calcularEnvio(NaN, 0, cfg).total).toBe(4000);
    expect(calcularEnvio(-5, 0, cfg).total).toBe(4000);
    expect(calcularEnvio(0, 0, cfg).total).toBe(4000);
  });

  it('el total nunca es negativo ni decimal', () => {
    const feo: ConfigEnvio = { ...cfg, descuentoEnvioPct: 100 };
    const c = calcularEnvio(2.3, 99999, feo);
    expect(c.total).toBe(0);
  });

  it('un paso más grande cobra menos tramos', () => {
    const cuadras: ConfigEnvio = { ...cfg, pasoMetros: 500, precioPorPaso: 500 };
    const c = calcularEnvio(2.3, 0, cuadras);
    expect(c.pasos).toBe(3); // 1300 m -> 3 tramos de 500 empezados
    expect(c.total).toBe(5500);
  });
});

describe('leerConfigEnvio', () => {
  it('sin documento devuelve los valores acordados', () => {
    expect(leerConfigEnvio(undefined)).toEqual(CONFIG_ENVIO_DEFAULT);
    expect(leerConfigEnvio(null)).toEqual(CONFIG_ENVIO_DEFAULT);
    expect(leerConfigEnvio({})).toEqual(CONFIG_ENVIO_DEFAULT);
  });

  it('toma los valores guardados', () => {
    const c = leerConfigEnvio({
      precioBase: 5000, kmBase: 2, pasoMetros: 200, precioPorPaso: 150,
      umbralDescuento: 30000, descuentoEnvioPct: 15,
    });
    expect(c).toEqual({
      precioBase: 5000, kmBase: 2, pasoMetros: 200, precioPorPaso: 150,
      umbralDescuento: 30000, descuentoEnvioPct: 15,
    });
  });

  it('un valor roto cae al default en vez de dejar el envío en NaN', () => {
    const c = leerConfigEnvio({ precioBase: 'cuatro mil', kmBase: null, pasoMetros: 0 });
    expect(c.precioBase).toBe(4000);
    expect(c.kmBase).toBe(1);
    expect(c.pasoMetros).toBe(1); // nunca 0: dividiría por cero
    expect(calcularEnvio(2, 0, c).total).toBe(4000 + 1000 * 100);
  });

  it('recorta el porcentaje a 0-100 y no acepta negativos', () => {
    expect(leerConfigEnvio({ descuentoEnvioPct: 500 }).descuentoEnvioPct).toBe(100);
    expect(leerConfigEnvio({ descuentoEnvioPct: -20 }).descuentoEnvioPct).toBe(0);
    expect(leerConfigEnvio({ precioBase: -1 }).precioBase).toBe(0);
  });
});

/** Intl es-AR usa un espacio duro despues del signo: $\u00a04.000. */
const txt = (s: string) => s.replace(/\u00a0/g, ' ');

describe('textos para el cliente y el admin', () => {
  it('el desglose muestra la base y los km extra', () => {
    const c = calcularEnvio(2.3, 5000, cfg);
    expect(txt(textoDesgloseEnvio(c))).toBe('Base $ 4.000 + 1,3 km extra $ 1.300');
  });

  it('dentro de la base muestra sólo la base', () => {
    expect(txt(textoDesgloseEnvio(calcularEnvio(0.8, 5000, cfg)))).toBe('Base $ 4.000');
  });

  it('km con coma decimal', () => {
    expect(kmTexto(1300)).toBe('1,3');
    expect(kmTexto(50)).toBe('0,05');
    expect(kmTexto(2000)).toBe('2');
  });

  it('el ejemplo del admin incluye el descuento cuando corresponde', () => {
    // 2 km = 1000 m extra = 10 tramos = $1.000. Bruto $5.000, menos 20% = $4.000.
    const t = txt(ejemploEnvio(25000, 2, cfg));
    expect(t).toBe(
      'Un pedido de $ 25.000 a 2 km paga envío $ 4.000 ' +
      '(Base $ 4.000 + 1 km extra $ 1.000 − 20% = $ 4.000)'
    );
  });
});

describe('precio que muestra cada zona en el desplegable del checkout', () => {
  // El bug que reportó el kiosco: el desplegable mostraba el precio fijo viejo
  // de la zona ("Kaiken — $9.000") pero se cobraba el del taxímetro ($8.000).
  // Lo que se muestra es calcularEnvio(km, 0) — sin descuento, porque el
  // descuento por compra grande depende del subtotal y va en una línea aparte.
  const ZONAS: [string, number, number][] = [
    ['Centro', 1, 4000],
    ['Rio Pipo', 3, 6000],
    ['La Cantera', 3, 6000],
    ['Solidaridad/640 Viviendas', 4, 7000],
    ['Kaiken', 5, 8000],
    ['Las Raices', 6, 9000],
    ['Andorra', 7, 10000],
    ['zona norte alta', 8, 11000],
  ];

  it.each(ZONAS)('%s (%i km) muestra y cobra lo mismo', (_name, km, esperado) => {
    expect(calcularEnvio(km, 0, cfg).total).toBe(esperado);
    // Y con un subtotal chico (sin llegar al umbral) cobra exactamente eso.
    expect(calcularEnvio(km, 5000, cfg).total).toBe(esperado);
  });

  it('con compra grande el cobro baja 20% respecto de lo que muestra la opción', () => {
    const muestra = calcularEnvio(5, 0, cfg).total;      // Kaiken: $8.000
    const cobra = calcularEnvio(5, 25000, cfg).total;    // −20%:   $6.400
    expect(muestra).toBe(8000);
    expect(cobra).toBe(6400);
    expect(calcularEnvio(5, 25000, cfg).bruto).toBe(muestra);
  });
});
