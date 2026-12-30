import { describe, it, expect } from 'vitest';
import {
  normalizarWhatsapp,
  linkLlamar,
  mensajePedido,
  linkWhatsappPedido,
} from '../src/utils/contacto';

describe('normalizarWhatsapp', () => {
  it('toma el celular de Ushuaia escrito de cualquier forma', () => {
    const esperado = '5492901602109';
    expect(normalizarWhatsapp('2901602109')).toBe(esperado);
    expect(normalizarWhatsapp('2901 60-2109')).toBe(esperado);
    expect(normalizarWhatsapp('02901602109')).toBe(esperado);
    expect(normalizarWhatsapp('+54 9 2901 602109')).toBe(esperado);
    expect(normalizarWhatsapp('5492901602109')).toBe(esperado);
    expect(normalizarWhatsapp('542901602109')).toBe(esperado);
    expect(normalizarWhatsapp('00549 2901 602109')).toBe(esperado);
  });

  it('saca el 15 viejo', () => {
    expect(normalizarWhatsapp('2901 15 602109')).toBe('5492901602109');
    expect(normalizarWhatsapp('02901156021 09')).toBe('5492901602109');
    expect(normalizarWhatsapp('11 15 3456 7890')).toBe('5491134567890');
  });

  it('funciona con otras características', () => {
    expect(normalizarWhatsapp('1134567890')).toBe('5491134567890');   // CABA, 2 dígitos
    expect(normalizarWhatsapp('3514567890')).toBe('5493514567890');   // Córdoba, 3 dígitos
  });

  it('no inventa un número cuando no alcanza', () => {
    // Mejor no armar el link que escribirle a un desconocido.
    expect(normalizarWhatsapp('602109')).toBe(null);
    expect(normalizarWhatsapp('123')).toBe(null);
    expect(normalizarWhatsapp('')).toBe(null);
    expect(normalizarWhatsapp(null)).toBe(null);
    expect(normalizarWhatsapp(undefined)).toBe(null);
    expect(normalizarWhatsapp('sin celular')).toBe(null);
    expect(normalizarWhatsapp('29016021099999')).toBe(null);
  });

  it('un número que empieza con 15 no se recorta de más', () => {
    // 1545678901 son 10 digitos: ya esta completo, el 15 no es el prefijo viejo.
    expect(normalizarWhatsapp('1545678901')).toBe('5491545678901');
  });
});

describe('linkLlamar', () => {
  it('arma el tel: internacional', () => {
    expect(linkLlamar('2901 60-2109')).toBe('tel:+5492901602109');
  });

  it('si no se pudo normalizar, igual deja llamar con lo que hay', () => {
    expect(linkLlamar('602109')).toBe('tel:602109');
    expect(linkLlamar('')).toBe(null);
  });
});

describe('mensajePedido y linkWhatsappPedido', () => {
  it('el saludo es el acordado', () => {
    expect(mensajePedido('Germán', 1042)).toBe(
      'Hola Germán, te escribimos de Orígenes por tu pedido #1042'
    );
  });

  it('sin nombre no queda un saludo cortado', () => {
    expect(mensajePedido('', 1042)).toBe('Hola cliente, te escribimos de Orígenes por tu pedido #1042');
    expect(mensajePedido(undefined, 7)).toContain('Hola cliente,');
  });

  it('el link lleva el número normalizado y el mensaje', () => {
    const l = linkWhatsappPedido('2901 60-2109', 'Germán', 1042)!;
    expect(l.startsWith('https://wa.me/5492901602109?text=')).toBe(true);
    expect(decodeURIComponent(l.split('text=')[1])).toBe(
      'Hola Germán, te escribimos de Orígenes por tu pedido #1042'
    );
  });

  it('sin número válido no hay link', () => {
    expect(linkWhatsappPedido('123', 'Germán', 1042)).toBe(null);
  });
});
