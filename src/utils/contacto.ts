/**
 * Teléfonos de los clientes: llamar y escribir por WhatsApp desde el panel.
 *
 * Los clientes escriben el celular de cualquier forma ("2901602109",
 * "02901 60-2109", "+54 9 2901 602109", "2901 15 602109"). wa.me necesita el
 * número en formato internacional y sin signos: 549 + característica + número.
 */

/** Celular argentino listo para wa.me: 549 + 10 dígitos. */
export function normalizarWhatsapp(telefono: string | null | undefined): string | null {
  let n = String(telefono || '').replace(/\D/g, '');
  if (!n) return null;

  // Prefijo de salida internacional.
  if (n.startsWith('00')) n = n.slice(2);
  // País.
  if (n.startsWith('54')) n = n.slice(2);
  // El 9 de celular: se vuelve a poner al final.
  if (n.startsWith('9')) n = n.slice(1);
  // Prefijo de larga distancia nacional.
  while (n.startsWith('0')) n = n.slice(1);

  // El 15 viejo, que va después de la característica y hoy no se usa.
  // Se prueban las longitudes de característica de más larga a más corta para
  // no comerse dígitos de un número que empiece con 15.
  if (n.length > 10) {
    for (const largoCaract of [4, 3, 2]) {
      if (n.slice(largoCaract, largoCaract + 2) === '15') {
        const sinQuince = n.slice(0, largoCaract) + n.slice(largoCaract + 2);
        if (sinQuince.length === 10) {
          n = sinQuince;
          break;
        }
      }
    }
  }

  // Un celular argentino es característica + número = 10 dígitos. Si no da,
  // es mejor no armar el link que escribirle a un desconocido.
  if (n.length !== 10) return null;
  return '549' + n;
}

/** El mismo número para un link tel:, o los dígitos tal cual si no se pudo normalizar. */
export function linkLlamar(telefono: string | null | undefined): string | null {
  const wa = normalizarWhatsapp(telefono);
  if (wa) return `tel:+${wa}`;
  const crudo = String(telefono || '').replace(/\D/g, '');
  return crudo ? `tel:${crudo}` : null;
}

/** El saludo con el que arranca la conversación por el pedido. */
export function mensajePedido(nombre: string | null | undefined, numeroPedido: number): string {
  const n = String(nombre || '').trim();
  return `Hola ${n || 'cliente'}, te escribimos de Orígenes por tu pedido #${numeroPedido}`;
}

/** Link de WhatsApp con el saludo ya cargado, o null si el número no sirve. */
export function linkWhatsappPedido(
  telefono: string | null | undefined,
  nombre: string | null | undefined,
  numeroPedido: number
): string | null {
  const wa = normalizarWhatsapp(telefono);
  if (!wa) return null;
  return `https://wa.me/${wa}?text=${encodeURIComponent(mensajePedido(nombre, numeroPedido))}`;
}
