import { logger } from "./logger";
import { doc, getDoc, getDocs, updateDoc, collection, setDoc } from 'firebase/firestore';
// CQ-01: reutilizar getAdminFirestore centralizado en vez de duplicar init
import { getAdminFirestore as getAdminDb } from './serverAuth';
import { db } from '../firebase';
import { Product } from '../types';

// Auto-categorización por nombre de producto
// Se usa cuando un producto no tiene categoría asignada (cat vacío)
export function guessCategoryFromName(name: string): string {
  const n = name.toLowerCase();
  const has = (...kw: string[]) => kw.some(k => n.includes(k));

  // Cigarrillos
  if (has('cigarrillo', 'marlboro', 'camel', 'lucky strike', 'chesterfield', 'philip morris', 'jockey', 'pall mall', 'red point', 'next ')) return 'cigarrillos';
  // Cervezas
  if (has('cerveza', 'quilmes', 'brahma', 'stella', 'patagonia', 'heineken', 'corona extra', 'budweiser', 'andes cerveza', 'imperial cerveza', 'salta cerveza')) return 'cervezas';
  // Energizantes
  if (has('energizante', 'red bull', 'speed', 'monster energy', 'gatorade', 'powerade', 'electrolit')) return 'energizantes';
  // Fernet
  if (has('fernet', 'branca')) return 'fernet';
  // Vinos
  if (has('vino ', 'malbec', 'cabernet', 'torrontes', 'champagne', 'espumante', 'sidra')) return 'vinos';
  // Bebidas blancas
  if (has('vodka', 'whisky', 'whiskey', 'gin ', 'ron ', 'tequila', 'aperol', 'campari', 'licor', 'cognac', 'grappa')) return 'bebidas_blancas';
  // Aperitivos
  if (has('aperitivo', 'gancia', 'cinzano', 'vermouth', 'cynar', 'amargo')) return 'aperitivos';
  // Gaseosas
  if (has('coca cola', 'coca-cola', 'pepsi', 'sprite', 'fanta', 'seven up', '7up', 'schweppes', 'paso de los toros', 'manaos', 'gaseosa', 'mirinda', 'levite')) return 'gaseosas';
  // Aguas saborizadas
  if (has('agua saborizada', 'villa del sur saborizada', 'ser agua', 'aquarius')) return 'aguas_saborizadas';
  // Aguas
  if (has('agua mineral', 'agua ', 'villa del sur', 'villavicencio', 'eco de los andes')) return 'aguas';
  // Helados
  if (has('helado', 'paleta', 'bon o bon helado', 'frigor', 'arcor helado', 'pote helado')) return 'helados';
  // Congelados
  if (has('congelado', 'hamburguesa', 'medallon', 'nugget', 'empanada cong', 'milanesa cong', 'papas fritas cong')) return 'congelados';
  // Lácteos
  if (has('leche ', 'yogur', 'queso crema', 'manteca', 'dulce de leche', 'crema de leche', 'serenisima', 'ilolay')) return 'lacteos';
  // Panificados
  if (has('pan ', 'pan de', 'facturas', 'medialunas', 'tostada', 'bizcocho')) return 'panificados';
  // Fiambres
  if (has('jamon', 'queso', 'salame', 'mortadela', 'salchicha', 'fiambre', 'bondiola', 'paleta', 'lomito')) return 'fiambres';
  // Snacks
  if (has('papa frita', 'papas frita', 'chizito', 'palito', 'lays', 'doritos', 'cheetos', 'pringles', 'snack', 'mani ', 'pochoclo')) return 'snacks';
  // Limpieza
  if (has('detergente', 'lavandina', 'desinfectante', 'limpiador', 'trapo', 'esponja', 'bolsa basura', 'suavizante', 'skip', 'ala ', 'cif ', 'procenex', 'lysoform')) return 'limpieza';
  // Perfumería / Higiene
  if (has('shampoo', 'acondicionador', 'desodorante', 'antitranspirante', 'jabon', 'jabón', 'rexona', 'dove', 'axe ', 'nivea', 'colgate', 'oral-b', 'cepillo dental', 'pasta dental', 'crema dental', 'pañal', 'toallita', 'protector diario', 'doncella', 'always', 'gillette', 'prestobarba')) return 'perfumeria';
  // Mascotas
  if (has('perro', 'gato', 'mascota', 'dog chow', 'purina', 'pedigree', 'whiskas', 'cat chow', 'alimento perro', 'alimento gato')) return 'mascotas';
  // Almacén
  if (has('arroz', 'fideo', 'harina', 'azucar', 'aceite', 'sal ', 'atun', 'pure de tomate', 'salsa', 'mermelada', 'galletita', 'galleta', 'yerba', 'mate ', 'cafe ', 'te ', 'polenta', 'avena', 'cacao', 'mayonesa', 'mostaza', 'ketchup')) return 'almacen';
  // Kiosco (golosinas, chocolates, chicles, etc)
  if (has('chocolate', 'caramelo', 'chicle', 'gomita', 'alfajor', 'turron', 'bombon', 'bon o bon', 'arcor', 'beldent', 'mogul', 'sugus', 'flynn paff', 'paleta', 'chupet')) return 'kiosco';

  return ''; // no se pudo determinar
}

// Umbral mínimo de stock: si quedan esta cantidad o menos, la app muestra "sin stock".
// Así Germán tiene margen antes de que realmente se agote.
// Bajado de 3 a 1 (dic 2026): el stock ahora viene de /v1/CurrentStock cada hora,
// no de un conteo local que acumulaba error, así que el margen puede ser chico.
// Con 3 se ocultaban 483 productos que SÍ tenían mercadería.
export const LOW_STOCK_THRESHOLD = 1;

// ==========================================
// ESTADO POR PASO DEL SYNC
// Cada paso de /auto-sync (ventas, precios, stock) deja su propio timestamp,
// su error y cuanto tardo en settings/starpos_sync_state. Antes habia un solo
// lastSyncSuccess que lo escribia el paso de PRECIOS, asi que si el paso de
// stock fallaba nadie se enteraba: la alerta del admin seguia en verde.
// ==========================================

/** Los tres pasos del sync, tal como se nombran en Firestore (lastSalesOk, etc). */
export type PasoSync = 'Sales' | 'Prices' | 'Stock';

export interface ResultadoPaso {
  ok: boolean;
  /** Mensaje de error si fallo, null si salio bien. */
  error: string | null;
  durationMs: number;
}

/**
 * Arma los campos que van a settings/starpos_sync_state para un paso.
 * Si el paso fallo NO se toca lastXOk: asi queda el timestamp de la ultima vez
 * que de verdad funciono y la alerta de +2h puede dispararse.
 */
export function estadoPaso(paso: PasoSync, r: ResultadoPaso, ahora = new Date()): Record<string, unknown> {
  const campos: Record<string, unknown> = {
    [`last${paso}DurationMs`]: Math.max(0, Math.round(r.durationMs)),
    [`last${paso}Error`]: r.ok ? null : (r.error || 'Error sin detalle'),
  };
  if (r.ok) campos[`last${paso}Ok`] = ahora.toISOString();
  return campos;
}

/** Guarda el estado de un paso. Siempre con merge: los otros pasos no se pisan. */
export async function guardarEstadoPaso(paso: PasoSync, r: ResultadoPaso): Promise<void> {
  const adminDb = getAdminDb();
  if (!adminDb) return;
  try {
    await adminDb.collection('settings').doc('starpos_sync_state').set(estadoPaso(paso, r), { merge: true });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error({ paso, err: msg }, '[StarPOS] no se pudo guardar el estado del paso');
  }
}

// Types for StarPOS API Entities
export interface StarPOSTax {
  id: string;
  name: string;
  percentage: number;
}

export interface StarPOSPriceList {
  id: string;
  name: string;
  active: boolean;
}

export interface StarPOSCategory {
  id: string;
  name: string;
}

export interface StarPOSFamily {
  id: string;
  name: string;
  category_id: string;
}

export interface StarPOSBrand {
  id: string;
  name: string;
}

export interface StarPOSProductCode {
  id?: string;
  code: string;
  type?: 'BARCODE' | 'SKU';
  quantity?: number;
}

export interface StarPOSProductTax {
  id?: string;
  tax_id: string | number;
  value?: number;
}

export interface StarPOSProductBranch {
  id?: string;
  branch_id?: string;
}

export interface StarPOSProductPrice {
  id?: string;
  pricelist_id?: string;
  price?: number;
  price_list_id?: string;
  price_sell?: number;
  last_modification?: string;
}

export interface StarPOSProductPriceOffer {
  id: string;
  price?: number;
  price_list_id?: string;
  price_sell?: number;
  price_buy?: number;
  active: boolean;
  date_begin?: string;
  last_modification?: string;
}

export interface StarPOSProductSalesByQty {
  id?: string;
  qty?: number;
  discount_percentage?: number;
}

export interface StarPOSProduct {
  id: string;
  name: string;
  category_id: string;
  family_id: string;
  brand_id: string;
  description: string;
  in_stock: boolean;
  /** Código de barras EAN directo (campo "code" en la API REST) */
  code?: string;
  reference?: string;
  active?: boolean;
  products_codes: StarPOSProductCode[];
  products_taxes: StarPOSProductTax[];
  products_branches: (StarPOSProductBranch | string)[];
  products_prices: StarPOSProductPrice[];
  products_price_offers: StarPOSProductPriceOffer[];
  products_sales_by_qty: StarPOSProductSalesByQty[];
}

export interface StarPOSPaymentMethod {
  id: string;
  name: string;
  active: boolean;
}

export interface StarPOSPlan {
  id: string;
  name: string;
  installments: number;
  interest: number;
}

export interface StarPOSTicketLine {
  id: string;
  product_id: string;
  product_name: string;
  // La API de StarPOS envía la cantidad vendida en el campo "units" (no "qty").
  units: number;
  price: number;
  subtotal: number;
}

export interface StarPOSTaxLine {
  tax_id: string;
  amount: number;
}

export interface StarPOSPayment {
  payment_method_id: string;
  amount: number;
}

export interface StarPOSTicket {
  id: string;
  ticket_number: string;
  timestamp: string;
  ticket_lines: StarPOSTicketLine[];
  tax_lines: StarPOSTaxLine[];
  payments: StarPOSPayment[];
  subtotal: number;
  total: number;
}

export interface StarPOSClosedCash {
  id: string;
  open_timestamp: string;
  close_timestamp: string;
  total_cash: number;
  total_card: number;
  total_sales: number;
}

// Singleton state to store the access token in memory
let cachedToken: string | null = null;
let authInFlight: Promise<string> | null = null;
let tokenExpiry: number = 0; // Epoch timestamp in ms

/**
 * Clean helper to safely fetch from environments or firestore settings
 */
export async function getStarPOSConfig() {
  const defaults = {
    userId: process.env.STARPOS_USER_ID || "",
    secret: process.env.STARPOS_SECRET || "",
    serviceUrl: process.env.STARPOS_SERVICE_URL || ""
  };

  try {
    const adminDb = getAdminDb();
    if (adminDb) {
      const snap = await adminDb.collection('settings').doc('starpos').get();
      if (snap.exists) {
        const data = snap.data();
        if (data) {
          return {
            userId: data.userId || defaults.userId,
            secret: data.secret || defaults.secret,
            serviceUrl: data.serviceUrl || defaults.serviceUrl
          };
        }
      }
    } else {
      const settingsRef = doc(db, 'settings', 'starpos');
      const snap = await getDoc(settingsRef);
      if (snap.exists()) {
        const data = snap.data();
        return {
          userId: data.userId || defaults.userId,
          secret: data.secret || defaults.secret,
          serviceUrl: data.serviceUrl || defaults.serviceUrl
        };
      }
    }
  } catch (err) {
    console.warn("Could not read settings/starpos from firestore, using environment variables:", err);
  }

  return defaults;
}

/**
 * Helper: parse JSON safely from a Response, throwing a clear error if the
 * body is not valid JSON (e.g. "upstream error" from a reverse proxy).
 */
async function safeJsonParse<T = unknown>(response: Response, context: string): Promise<T> {
  const text = await response.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    // Mostrar los primeros 200 chars del cuerpo para diagnóstico
    const preview = text.length > 200 ? text.slice(0, 200) + '…' : text;
    throw new Error(
      `Respuesta no-JSON de StarPOS en ${context}: "${preview}" (HTTP ${response.status}). ` +
      'Esto suele significar que el túnel (Tailscale/ngrok) está caído o que StarPOS devolvió un error de texto.'
    );
  }
}

/**
 * 1) AUTENTICACIÓN: POST to authentication endpoint and cache token
 */
export async function authenticateStarPOS(forceRefresh = false): Promise<string> {
  const config = await getStarPOSConfig();

  if (!config.userId || !config.secret || !config.serviceUrl) {
    throw new Error("Missing StarPOS credentials or URL. Configure STARPOS_USER_ID, STARPOS_SECRET, and STARPOS_SERVICE_URL.");
  }

  // Check cache
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiry) {
    return cachedToken;
  }

  // STAR-01: mutex — reutilizar autenticación en vuelo
  if (!forceRefresh && authInFlight) return authInFlight;

  authInFlight = (async () => {
  const authUrl = `${config.serviceUrl.replace(/\/$/, '')}/v1/Authenticate`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(authUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: config.userId,
        secret: config.secret,
        service: "https://starpos.com/api"
      }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`Authentication failed with status ${response.status}`);
    }

    const data = await safeJsonParse<Record<string, unknown>>(response, '/v1/Authenticate');
    const payload = data?.payload as Record<string, unknown> | undefined;
    if (payload?.access_token && typeof payload.access_token === 'string') {
      cachedToken = payload.access_token;
      tokenExpiry = Date.now() + 3600 * 1000;
      return cachedToken;
    } else {
      throw new Error("Respuesta de autenticación inválida de StarPOS: falta 'payload.access_token'.");
    }
  } catch (error: unknown) {
    clearTimeout(timeoutId);
    const err = error instanceof Error ? error : new Error(String(error));
    const msg = err.name === 'AbortError' ? 'timeout (StarPOS no respondió en 10s)' : err.message;
    logger.error({ url: authUrl, detail: msg }, 'StarPOS Auth Error');
    throw new Error(`Error de autenticación StarPOS: ${msg}`);
  }
  })().finally(() => { authInFlight = null; });

  return authInFlight;
}

/**
 * Safe fetch helper using cached token, with automatic retry on 401/403.
 */
async function authenticatedFetch(endpoint: string, options: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  const config = await getStarPOSConfig();
  const url = `${config.serviceUrl.replace(/\/$/, '')}${endpoint}`;

  const doFetch = async (token: string): Promise<Response> => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          ...(options.headers || {})
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }
  };

  // STAR-02: un solo reintento con token fresco; sin loop infinito.
  let res = await doFetch(await authenticateStarPOS());
  if (res.status === 401 || res.status === 403) {
    // Esperar 500ms antes de reintentar (backoff minimo)
    await new Promise(r => setTimeout(r, 500));
    res = await doFetch(await authenticateStarPOS(true));
    if (res.status === 401 || res.status === 403) {
      throw new Error(`StarPOS devolvio ${res.status} despues de re-autenticar. Verifica las credenciales.`);
    }
  }
  return res;
}

/**
 * Helper to slugify categories, brands, etc. to clean IDs
 */
function toSlug(str: string): string {
  return str.toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * 2) ENVÍO DE CATÁLOGO (POST) respecting strict chronological order of operations
 */
export interface SyncReport {
  success: boolean;
  logs: string[];
  steps: {
    taxes: boolean;
    priceList: boolean;
    categories: boolean;
    families: boolean;
    brands: boolean;
    products: boolean;
    paymentMethods: boolean;
    plans: boolean;
  };
  syncedCount: number;
}

export async function syncCatalogToStarPOS(products: Product[]): Promise<SyncReport> {
  const report: SyncReport = {
    success: false,
    logs: [],
    steps: {
      taxes: false,
      priceList: false,
      categories: false,
      families: false,
      brands: false,
      products: false,
      paymentMethods: false,
      plans: false
    },
    syncedCount: 0
  };

  try {
    report.logs.push("Iniciando sincronización obligatoria de catálogo...");

    await authenticateStarPOS();
    report.logs.push("🔑 Autenticación con StarPOS exitosa.");

    // ---- STEP 1: Taxes ----
    report.logs.push("1/8 Creando Impuestos (/v1/Taxes)...");
    const taxes: StarPOSTax[] = [
      { id: "tax_iva_21", name: "IVA 21%", percentage: 21 },
      { id: "tax_iva_105", name: "IVA 10.5%", percentage: 10.5 },
      { id: "tax_exento", name: "Exento", percentage: 0 }
    ];
    const taxesRes = await authenticatedFetch('/v1/Taxes', {
      method: 'POST',
      body: JSON.stringify(taxes)
    });
    if (!taxesRes.ok) {
      const body = await taxesRes.text().catch(() => '');
      throw new Error(`Fallo al crear impuestos (Status: ${taxesRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.taxes = true;
    report.logs.push("✅ Impuestos creados con éxito.");

    // ---- STEP 2: PriceList ----
    report.logs.push("2/8 Creando Listas de Precios (/v1/PriceList)...");
    const priceLists: StarPOSPriceList[] = [
      { id: "price_list_general", name: "Lista General Kiosco", active: true }
    ];
    const priceListRes = await authenticatedFetch('/v1/PriceList', {
      method: 'POST',
      body: JSON.stringify(priceLists)
    });
    if (!priceListRes.ok) {
      const body = await priceListRes.text().catch(() => '');
      throw new Error(`Fallo al crear listas de precios (Status: ${priceListRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.priceList = true;
    report.logs.push("✅ Lista de precios creada con éxito.");

    // ---- STEP 3: Categories ----
    report.logs.push("3/8 Creando Categorías (/v1/Categories)...");
    const uniqueCats = Array.from(new Set(products.map(p => p.cat || 'Kiosco')));
    const categories: StarPOSCategory[] = uniqueCats.map(cat => ({
      id: `cat_${toSlug(cat)}`,
      name: cat
    }));
    const catRes = await authenticatedFetch('/v1/Categories', {
      method: 'POST',
      body: JSON.stringify(categories)
    });
    if (!catRes.ok) {
      const body = await catRes.text().catch(() => '');
      throw new Error(`Fallo al crear categorías (Status: ${catRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.categories = true;
    report.logs.push(`✅ ${categories.length} Categorías creadas con éxito.`);

    // ---- STEP 4: Families ----
    report.logs.push("4/8 Creando Familias (/v1/Families)...");
    const families: StarPOSFamily[] = uniqueCats.map(cat => ({
      id: `fam_${toSlug(cat)}`,
      name: `Familia ${cat}`,
      category_id: `cat_${toSlug(cat)}`
    }));
    const famRes = await authenticatedFetch('/v1/Families', {
      method: 'POST',
      body: JSON.stringify(families)
    });
    if (!famRes.ok) {
      const body = await famRes.text().catch(() => '');
      throw new Error(`Fallo al crear familias (Status: ${famRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.families = true;
    report.logs.push("✅ Familias de categorías creadas con éxito.");

    // ---- STEP 5: Brands ----
    report.logs.push("5/8 Creando Marcas (/v1/Brands)...");
    const uniqueBrands = Array.from(new Set(products.map(p => p.brand || 'Genérico')));
    const brands: StarPOSBrand[] = uniqueBrands.map(brand => ({
      id: `brand_${toSlug(brand)}`,
      name: brand
    }));
    const brandRes = await authenticatedFetch('/v1/Brands', {
      method: 'POST',
      body: JSON.stringify(brands)
    });
    if (!brandRes.ok) {
      const body = await brandRes.text().catch(() => '');
      throw new Error(`Fallo al crear marcas (Status: ${brandRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.brands = true;
    report.logs.push(`✅ ${brands.length} Marcas creadas con éxito.`);

    // ---- STEP 6: Products ----
    report.logs.push("6/8 Creando Catálogo de Productos con sub-colecciones (/Products)...");
    const starPOSProducts: StarPOSProduct[] = products.map(p => {
      const pId = p.id.toString();
      const codeValue = p.codigoFacturador || `SKU-${toSlug(p.name)}-${pId}`;
      const catSlug = `cat_${toSlug(p.cat || 'Kiosco')}`;
      const famSlug = `fam_${toSlug(p.cat || 'Kiosco')}`;
      const brandSlug = `brand_${toSlug(p.brand || 'Genérico')}`;

      return {
        id: pId,
        name: p.name,
        category_id: catSlug,
        family_id: famSlug,
        brand_id: brandSlug,
        description: p.desc || p.name,
        in_stock: p.inStock,
        products_codes: [
          { code: codeValue, quantity: 1 }
        ],
        products_taxes: [
          // STAR-03: IVA configurable por producto (default 21%)
          { tax_id: p.taxId || 'tax_iva_21', value: p.taxPct ?? 21 }
        ],
        products_branches: [
          'branch_principal'
        ],
        products_prices: [
          { price_list_id: 'price_list_general', price_sell: (p.orig && p.orig > p.price) ? p.orig : p.price, last_modification: new Date().toISOString().slice(0, 10) }
        ],
        products_price_offers: (p.orig && p.orig > p.price) ? [
          { id: `offer_${pId}`, price_list_id: 'price_list_general', price_sell: p.price, active: true, date_begin: new Date().toISOString().slice(0, 10), last_modification: new Date().toISOString().slice(0, 10) }
        ] : [],
        products_sales_by_qty: []
      };
    });

    const prodRes = await authenticatedFetch('/v1/Products', {
      method: 'POST',
      body: JSON.stringify(starPOSProducts)
    });
    if (!prodRes.ok) {
      const errBody = await prodRes.text().catch(() => '');
      throw new Error(`Fallo al crear catálogo de productos (Status: ${prodRes.status}): ${errBody.slice(0, 300)}`);
    }
    report.steps.products = true;
    report.syncedCount = starPOSProducts.length;
    report.logs.push(`✅ ${starPOSProducts.length} productos con sub-colecciones enviados con éxito.`);

    // ---- STEP 7: PaymentMethods ----
    report.logs.push("7/8 Creando Métodos de Pago (/v1/PaymentMethods)...");
    const paymentMethods: StarPOSPaymentMethod[] = [
      { id: "pay_cash", name: "Efectivo", active: true },
      { id: "pay_transfer", name: "Transferencia Bancaria", active: true },
      { id: "pay_card", name: "Tarjeta de Débito/Crédito", active: true }
    ];
    const payRes = await authenticatedFetch('/v1/PaymentMethods', {
      method: 'POST',
      body: JSON.stringify(paymentMethods)
    });
    if (!payRes.ok) {
      const body = await payRes.text().catch(() => '');
      throw new Error(`Fallo al crear métodos de pago (Status: ${payRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.paymentMethods = true;
    report.logs.push("✅ Métodos de pago registrados.");

    // ---- STEP 8: Plans ----
    report.logs.push("8/8 Registrando Planes (/v1/Plans)...");
    const plans: StarPOSPlan[] = [
      { id: "plan_one_payment", name: "Pago Único Efectivo/Transferencia", installments: 1, interest: 0 },
      { id: "plan_card_1", name: "Tarjeta 1 Pago sin interés", installments: 1, interest: 0 }
    ];
    const planRes = await authenticatedFetch('/v1/Plans', {
      method: 'POST',
      body: JSON.stringify(plans)
    });
    if (!planRes.ok) {
      const body = await planRes.text().catch(() => '');
      throw new Error(`Fallo al registrar planes (Status: ${planRes.status}): ${body.slice(0, 200)}`);
    }
    report.steps.plans = true;
    report.logs.push("✅ Planes de financiación sincronizados.");

    report.success = true;
    report.logs.push("🎉 ¡La sincronización obligatoria del catálogo en StarPOS se completó con éxito absoluto!");
  } catch (error: unknown) {
    report.success = false;
    const msg = error instanceof Error ? error.message : String(error);
    report.logs.push(`❌ Sincronización fallida: ${msg}`);
    console.error("StarPOS Catalog Sync Error:", error);
  }

  return report;
}

/**
 * 3) LECTURA DE VENTAS (GET) AND CONCURRENT STOCK REDUCTION
 */
export interface SyncSalesResult {
  success: boolean;
  ticketsFetched: number;
  closedCashFetched: number;
  stockReductions: { productName: string; sku: string; qty: number }[];
  logs: string[];
}

export async function getStarPOSTickets(): Promise<StarPOSTicket[]> {
  const response = await authenticatedFetch('/v1/Tickets', {}, 30000);
  if (!response.ok) {
    throw new Error(`Failed to fetch tickets: Status ${response.status}`);
  }
  const data = await safeJsonParse<Record<string, unknown>>(response, '/v1/Tickets');
  if (Array.isArray(data)) return data;
  const d = data as Record<string, unknown>;
  return (d?.Tickets || d?.tickets || d?.data || d?.items || []) as StarPOSTicket[];
}

export async function getStarPOSClosedCash(): Promise<StarPOSClosedCash[]> {
  const response = await authenticatedFetch('/v1/ClosedCash', {}, 30000);
  if (!response.ok) {
    throw new Error(`Failed to fetch closed cash: Status ${response.status}`);
  }
  const data = await safeJsonParse<Record<string, unknown>>(response, '/v1/ClosedCash');
  if (Array.isArray(data)) return data;
  const d = data as Record<string, unknown>;
  return (d?.ClosedCash || d?.closedCash || d?.data || d?.items || []) as StarPOSClosedCash[];
}

/**
 * Full loop to read tickets from StarPOS, filter out already processed ones,
 * and decrement quantities of corresponding Firestore products.
 */
export async function syncSalesAndDiscountStock(firestoreProducts: Product[]): Promise<SyncSalesResult> {
  const result: SyncSalesResult = {
    success: false,
    ticketsFetched: 0,
    closedCashFetched: 0,
    stockReductions: [],
    logs: []
  };

  try {
    result.logs.push("Iniciando importación de ventas de StarPOS...");

    await authenticateStarPOS();
    result.logs.push("🔑 Conectado con la API de StarPOS.");

    // Fetch Tickets and Closed Cash (tolerante a fallos)
    let tickets: StarPOSTicket[] = [];
    let closedCash: StarPOSClosedCash[] = [];

    result.logs.push("Consultando /v1/Tickets...");
    try {
      tickets = await getStarPOSTickets();
      result.ticketsFetched = tickets.length;
      result.logs.push(`Recuperados ${tickets.length} comprobantes de venta.`);
    } catch (ticketErr: unknown) {
      const tmsg = ticketErr instanceof Error ? ticketErr.message : String(ticketErr);
      result.logs.push(`⚠️ No se pudieron obtener tickets: ${tmsg}. Continuando sin importar ventas.`);
    }

    result.logs.push("Consultando /v1/ClosedCash...");
    try {
      closedCash = await getStarPOSClosedCash();
      result.closedCashFetched = closedCash.length;
      result.logs.push(`Recuperados ${closedCash.length} cierres de caja.`);
    } catch (cashErr: unknown) {
      const cmsg = cashErr instanceof Error ? cashErr.message : String(cashErr);
      result.logs.push(`⚠️ No se pudieron obtener cierres de caja: ${cmsg}. Continuando.`);
    }

    // Fetch synced state from firestore to prevent double discounting
    const adminDb = getAdminDb();
    const stateRef = doc(db, 'settings', 'starpos_sync_state');
    const stateSnap = adminDb
      ? await adminDb.collection('settings').doc('starpos_sync_state').get()
      : await getDoc(stateRef);
    const stateExists = adminDb
      ? (stateSnap as FirebaseFirestore.DocumentSnapshot).exists
      : (stateSnap as import('firebase/firestore').DocumentSnapshot).exists();
    const stateData = stateExists ? (stateSnap.data() as Record<string, unknown> | undefined) : null;
    const processedTicketIds = new Set<string>(
      (stateData?.processedTicketIds as string[]) || []
    );

    result.logs.push(`Se omitirán ${processedTicketIds.size} tickets previamente procesados.`);

    // Ya no hace falta leer los productos: esta función no descuenta stock.

    // Cap processedTicketIds to avoid unbounded growth (memory leak PERF-02).
    // Keep only the last 5000 entries — more than enough for a kiosco.
    const MAX_PROCESSED_IDS = 5000;
    let existingIds = Array.from(processedTicketIds);
    if (existingIds.length > MAX_PROCESSED_IDS) {
      existingIds = existingIds.slice(-MAX_PROCESSED_IDS);
    }
    const newProcessedTicketIds: string[] = existingIds;

    for (const ticket of tickets) {
      // Validación defensiva: si el ticket no tiene la forma esperada, se saltea
      if (!ticket || typeof ticket.id === 'undefined' || !Array.isArray(ticket.ticket_lines)) {
        result.logs.push(`   ⚠️ Ticket con forma inválida, se omite.`);
        continue;
      }
      if (processedTicketIds.has(ticket.id)) {
        continue;
      }

      result.logs.push(`Procesando ticket nro: ${ticket.ticket_number} (ID: ${ticket.id}). Total: $${ticket.total}`);

      // NOTA: esta función ya NO descuenta stockQty. StarPOS descuenta el stock
      // en su propia base al cobrar, y syncStockFromStarPOS lo trae desde
      // /v1/CurrentStock. Descontar acá además duplicaría el descuento.
      // Acá solo se importa el ticket como registro de la venta.
      if (adminDb) {
        const batch = adminDb.batch();

        newProcessedTicketIds.push(ticket.id);
        batch.set(adminDb.collection('starpos_imported_sales').doc(ticket.id), { ...ticket, importedAt: new Date().toISOString() });
        batch.set(adminDb.collection('settings').doc('starpos_sync_state'), { processedTicketIds: newProcessedTicketIds, lastSyncTime: new Date().toISOString() }, { merge: true });

        await batch.commit();
      } else {
        newProcessedTicketIds.push(ticket.id);
        await setDoc(doc(db, 'starpos_imported_sales', ticket.id), { ...ticket, importedAt: new Date().toISOString() });
        try {
          await setDoc(stateRef, { processedTicketIds: newProcessedTicketIds, lastSyncTime: new Date().toISOString() }, { merge: true });
        } catch { /* se reintenta en la próxima corrida */ }
      }

      // Mark as transmitted in StarPOS API
      try {
        await authenticatedFetch('/v1/SetTransmitted', {
          method: 'POST',
          body: JSON.stringify({ id: ticket.id, ticket_id: ticket.id, ticketId: ticket.id })
        });
        result.logs.push(`   -> Confirmado y marcado como transmitido en la API de StarPOS.`);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        result.logs.push(`   ⚠️ Error al marcar ticket ${ticket.ticket_number} como transmitido: ${msg}`);
      }
    }

    // Save final synchronized list
    if (adminDb) {
      await adminDb.collection('settings').doc('starpos_sync_state').set({ processedTicketIds: newProcessedTicketIds, lastSyncTime: new Date().toISOString() }, { merge: true });
    } else {
      await setDoc(stateRef, { processedTicketIds: newProcessedTicketIds, lastSyncTime: new Date().toISOString() }, { merge: true });
    }

    result.success = true;
    result.logs.push(`🎉 Importación finalizada. Se procesaron ${newProcessedTicketIds.length - processedTicketIds.size} tickets nuevos. El stock lo actualiza syncStockFromStarPOS desde /v1/CurrentStock.`);
  } catch (error: unknown) {
    result.success = false;
    const msg = error instanceof Error ? error.message : String(error);
    result.logs.push(`❌ Error en sincronización de ventas y stock: ${msg}`);
    console.error("syncSalesAndDiscountStock Error:", error);
  }

  return result;
}

export interface SyncStockResult {
  success: boolean;
  syncedCount: number;
  logs: string[];
  plan?: StockPlan;
}

/** Un registro de GET /v1/CurrentStock */
export interface StarPOSStockRow {
  units?: number;
  units2?: number;
  location?: { id?: string; name?: string } | null;
  product?: { id?: string; code?: string; name?: string } | null;
}

export interface StockPlanEntry {
  id: string;
  name: string;
  barcode: string;
  stockAntes: number | null;
  stockDespues: number;
  inStockAntes: boolean;
  inStockDespues: boolean;
}

/**
 * Un artículo de StarPOS que parece ser el mismo producto que uno con stock
 * negativo, pero cargado bajo otro código. Es la causa habitual del negativo:
 * se vende por un código y se repone por el otro.
 */
export interface DuplicadoStarPOS {
  /** Nombre completo en StarPOS. */
  name: string;
  barcode: string;
  /** Unidades que tiene este otro código, siempre positivas. */
  units: number;
  /**
   * El admin apretó "No es este": no es el mismo producto. Queda en la lista
   * pero escondido detrás de "Ver descartadas", para poder deshacerlo.
   */
  descartado?: boolean;
}

export interface StockNegative {
  /** Doc id del producto en la app: hace falta para poder reemplazarle el código. */
  id: string;
  name: string;
  barcode: string;
  units: number;
  /** Para reconocer el producto sin depender del nombre. */
  image?: string;
  /** Artículos de StarPOS con nombre parecido y stock positivo. */
  duplicados?: DuplicadoStarPOS[];
  /** Códigos que el admin ya descartó como duplicado de este producto. */
  duplicadosDescartados?: string[];
}

/**
 * Un artículo de StarPOS que podría ser este producto. Se calcula en el sync
 * (donde ya está el catálogo entero) y se guarda junto al producto, así el
 * celular no tiene que bajarse los 11.000 artículos para elegir.
 */
export interface CandidatoStarPOS {
  /** Nombre completo en StarPOS, que es justamente lo que falta en la app. */
  name: string;
  price: number;
  barcode: string;
  /** El precio de venta coincide con el de la app. */
  mismoPrecio: boolean;
  /** El nombre de StarPOS contiene alguna palabra del nombre de la app. */
  mismoNombre: boolean;
  /**
   * Unidades en CurrentStock para ese código. `undefined` = el código no
   * aparece en CurrentStock (nunca se movió por el POS), que es distinto de 0.
   * Lo agrega el sync; elegirCandidatos no conoce el stock.
   */
  stock?: number;
}

/**
 * CONTEO DESDE LA APP — puente hasta que el stock se corrija en StarPOS.
 *
 * Un stock negativo en StarPOS significa que se vendio mercaderia que nunca se
 * ingreso al POS: el numero no sirve y el sync no lo escribe. Eso deja al
 * producto sin stockQty por tiempo indefinido. El conteo es la salida: alguien
 * cuenta las unidades en la gondola y ese numero manda, descontandole lo que se
 * siga vendiendo por el POS, hasta que el POS se corrija.
 *
 * NO es lo mismo que manualStockOverride: ese exime al producto del sync para
 * siempre. El conteo sigue vivo y se borra solo cuando StarPOS vuelve a dar un
 * numero usable.
 */
export interface ConteoApp {
  /** Unidades contadas en la gondola. Entero >= 0. */
  cantidad: number;
  /** Cuando se conto, ISO. Desde aca se cuentan las ventas posteriores. */
  fecha: string;
  /** Quien conto: el email del admin, para poder preguntarle. */
  admin: string;
}

/** Lee conteoApp de un producto, tolerando basura o un campo a medio escribir. */
export function leerConteoApp(v: unknown): ConteoApp | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  const cantidad = typeof c.cantidad === 'number' ? c.cantidad : NaN;
  if (!Number.isFinite(cantidad) || cantidad < 0) return null;
  if (typeof c.fecha !== 'string' || c.fecha.trim() === '') return null;
  // Una fecha que no parsea haria que se cuenten TODAS las ventas historicas
  // como posteriores al conteo, y el stock quedaria en 0 para siempre.
  if (Number.isNaN(Date.parse(c.fecha))) return null;
  return {
    cantidad: Math.floor(cantidad),
    fecha: c.fecha,
    admin: typeof c.admin === 'string' ? c.admin : '',
  };
}

/**
 * Unidades vendidas por articulo de StarPOS despues de un momento dado.
 *
 * Las lineas de ticket traen `product_id` (el id del articulo en StarPOS), no
 * el codigo de barras, asi que el mapa se indexa por id. El sync ya tiene el
 * id de cada producto en las filas de CurrentStock.
 *
 * El borde es estricto (`>`): un ticket con exactamente la misma marca de
 * tiempo que el conteo se considera anterior, porque quien cuenta lo hace
 * despues de cobrar.
 */
export function ventasPorArticuloDesde(
  tickets: StarPOSTicket[],
  desdeISO: string
): Map<string, number> {
  const out = new Map<string, number>();
  const desde = Date.parse(desdeISO);
  if (!Number.isFinite(desde)) return out;

  for (const t of tickets) {
    const cuando = Date.parse(String(t?.timestamp || ''));
    // Un ticket sin fecha usable no se cuenta: restar por las dudas dejaria el
    // stock mas bajo que la realidad y perderia ventas.
    if (!Number.isFinite(cuando) || cuando <= desde) continue;
    for (const l of t?.ticket_lines || []) {
      const id = String(l?.product_id || '').trim();
      const units = typeof l?.units === 'number' ? l.units : NaN;
      if (!id || !Number.isFinite(units) || units <= 0) continue;
      out.set(id, (out.get(id) || 0) + units);
    }
  }
  return out;
}

/** Lo que hay que hacer con un producto que tiene conteoApp. */
export interface ResolucionConteo {
  /** Unidades que quedan segun el conteo, ya descontadas las ventas. */
  stockQty: number;
  /** Si se sigue ofreciendo en la tienda. */
  inStock: boolean;
  /**
   * StarPOS volvio a dar un numero usable: hay que borrar conteoApp y dejar
   * que el sync normal mande de nuevo. En ese caso stockQty/inStock salen de
   * StarPOS, no del conteo.
   */
  borrarConteo: boolean;
}

/**
 * Funcion pura: que stock le corresponde a un producto contado en la app.
 *
 *  - StarPOS corregido (units >= 0): gana StarPOS y el conteo se borra.
 *  - StarPOS sigue negativo: manda el conteo menos lo vendido despues, con
 *    piso en 0 (no existe el stock negativo en la tienda).
 */
export function resolverStockConConteo(
  conteo: ConteoApp,
  unitsStarpos: number,
  vendidasDesdeConteo: number
): ResolucionConteo {
  if (Number.isFinite(unitsStarpos) && unitsStarpos >= 0) {
    const stockQty = Math.floor(unitsStarpos);
    return { stockQty, inStock: stockQty > LOW_STOCK_THRESHOLD, borrarConteo: true };
  }
  const vendidas = Number.isFinite(vendidasDesdeConteo) && vendidasDesdeConteo > 0
    ? Math.floor(vendidasDesdeConteo)
    : 0;
  const stockQty = Math.max(0, conteo.cantidad - vendidas);
  return { stockQty, inStock: stockQty > LOW_STOCK_THRESHOLD, borrarConteo: false };
}

/** Producto sin código de barras: el admin lo resuelve escaneándolo. */
export interface SinBarcode {
  id: string;
  name: string;
  price: number;
  /** Si hoy se muestra en la tienda. Ordena la cola del escaneo rápido. */
  inStock: boolean;
  // Estos productos nunca se renombraron (sin código no hubo con qué cruzarlos),
  // así que se llaman "CERVEZA" o "VINO". Lo único que permite reconocerlos en
  // la mano es la foto y la ficha, por eso viajan con la lista.
  image?: string;
  cat?: string;
  brand?: string;
  desc?: string;
  /** Hasta 8 artículos de StarPOS que podrían ser este producto. */
  candidatos?: CandidatoStarPOS[];
}

export interface StockPlan {
  /** Productos cuyo stockQty o inStock cambia (los únicos que se escriben) */
  updates: StockPlanEntry[];
  /** Subconjunto de updates que pasa de visible a oculto */
  ocultados: StockPlanEntry[];
  /** Subconjunto de updates que pasa de oculto a visible */
  reactivados: StockPlanEntry[];
  /** Matcheados pero con manualStockOverride === true: no se tocan */
  saltadosPorOverride: { id: string; name: string; barcode: string; units: number }[];
  /** units < 0 en StarPOS: stock no confiable, no se escribe nada */
  negativos: StockNegative[];
  /** Productos sin código de barras válido: no se pueden cruzar con StarPOS */
  sinBarcode: SinBarcode[];
  /** Matcheados cuyo stock ya coincide: no se escribe nada */
  sinCambios: number;
  /** Productos de Firestore sin registro en CurrentStock: no se tocan */
  sinRegistroEnStarPOS: number;
  /**
   * Visibles que NO estan en CurrentStock (ni por codigo ni por id de StarPOS).
   * Se les escribe inStock:false y NADA MAS: no se inventa un stockQty que no
   * existe. Si se venden sin control de stock, el admin los prende a mano con
   * manualStockOverride y el sync deja de tocarlos.
   */
  ocultarSinRegistro: { id: string; name: string; barcode: string; cat?: string }[];
  /**
   * Visibles con stock negativo, SOLO cuando el interruptor ocultarNegativos
   * de settings/starpos_config esta en true. Por defecto esta en false: un
   * negativo es un error de carga del POS, no necesariamente falta de
   * mercaderia, asi que ocultarlos es una decision del admin.
   */
  ocultarNegativos: { id: string; name: string; barcode: string; units: number }[];
  /** Registros de CurrentStock sin producto en Firestore */
  sinProductoEnTienda: number;
  /**
   * Productos con stock negativo en StarPOS pero contados desde la app: el
   * conteo manda, descontandole lo vendido por el POS despues de contar.
   */
  contados: ConteoPlanEntry[];
  /**
   * Productos que tenian conteoApp y StarPOS ya les dio un numero usable: se
   * les borra el conteo y vuelven al sync normal.
   */
  conteosResueltos: { id: string; name: string; barcode: string; units: number }[];
}

/** Un producto cuyo stock sale del conteo de la app. */
export interface ConteoPlanEntry {
  id: string;
  name: string;
  barcode: string;
  /** Lo que dice StarPOS, que sigue siendo negativo. */
  unitsStarpos: number;
  /** Lo que se conto en la gondola. */
  contado: number;
  /** Unidades vendidas por el POS despues del conteo. */
  vendidasDesdeConteo: number;
  stockAntes: number | null;
  stockDespues: number;
  inStockAntes: boolean;
  inStockDespues: boolean;
  /** Cuando se conto, para mostrarlo en el panel. */
  fecha: string;
}

/** Campos que syncStockFromStarPOS tiene permitido escribir. */
const CAMPOS_STOCK_PERMITIDOS = new Set(['stockQty', 'inStock']);

/** Aborta si el payload incluye cualquier campo fuera de stockQty/inStock. */
function assertSoloStock(payload: Record<string, unknown>): void {
  const extra = Object.keys(payload).filter(k => !CAMPOS_STOCK_PERMITIDOS.has(k));
  if (extra.length > 0) {
    throw new Error(`ABORTADO: el payload de stock incluye campos no permitidos: ${extra.join(', ')}`);
  }
}

const BARCODE_RE = /^\d{8,14}$/;

/** Normaliza el código de barras para comparar (string, sin espacios). */
function normBarcode(v: unknown): string {
  if (typeof v === 'number') return String(v);
  if (typeof v !== 'string') return '';
  return v.trim();
}

/**
 * Trae TODO el stock actual desde GET /v1/CurrentStock, paginando con
 * firstResult/maxResults hasta que la API devuelve menos filas que el tamaño
 * de página. Solo lectura.
 */
export async function fetchCurrentStock(
  pageSize = 500,
  onLog?: (msg: string) => void
): Promise<StarPOSStockRow[]> {
  const MAX_PAGES = 60; // tope de seguridad: 60 * 500 = 30.000 registros
  const rows: StarPOSStockRow[] = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const firstResult = page * pageSize;
    const endpoint = `/v1/CurrentStock?firstResult=${firstResult}&maxResults=${pageSize}`;
    const response = await authenticatedFetch(endpoint, {}, 180000);

    if (!response.ok) {
      throw new Error(`Fallo al consultar /v1/CurrentStock (HTTP ${response.status}) en firstResult=${firstResult}`);
    }

    const body = await safeJsonParse<Record<string, unknown>>(response, endpoint);
    const status = body?.status as Record<string, unknown> | undefined;
    if (status && status.ok === false) {
      throw new Error(`StarPOS rechazó /v1/CurrentStock: ${JSON.stringify(status)}`);
    }

    const payload = body?.payload;
    const pageRows = Array.isArray(payload) ? (payload as StarPOSStockRow[]) : null;
    if (!pageRows) {
      throw new Error(`/v1/CurrentStock no devolvió un array en payload (firstResult=${firstResult})`);
    }

    rows.push(...pageRows);
    onLog?.(`   página ${page + 1}: ${pageRows.length} registros (acumulado ${rows.length})`);

    if (pageRows.length < pageSize) break;
  }

  return rows;
}

/**
 * Trae el catálogo de StarPOS reducido a {nombre, precio, código}, que es lo
 * único que hace falta para proponer candidatos. Un artículo con varios códigos
 * aporta una entrada por código.
 *
 * Se descartan los que no tienen precio: sin precio no sirven ni para
 * identificar el producto en la mano ni para cruzar por importe.
 */
export async function fetchCatalogoStarPOS(): Promise<ArticuloCatalogo[]> {
  const response = await authenticatedFetch('/v1/Products', {}, 180000);
  if (!response.ok) throw new Error(`Fallo al consultar productos (Status: ${response.status})`);
  const data = await safeJsonParse<unknown>(response, '/v1/Products');

  let crudos: StarPOSProduct[];
  if (Array.isArray(data)) {
    crudos = data;
  } else if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    const c = d.Products || d.products || d.payload || d.data || d.items;
    crudos = Array.isArray(c) ? (c as StarPOSProduct[]) : [];
  } else {
    crudos = [];
  }

  const catalogo: ArticuloCatalogo[] = [];
  for (const sp of crudos) {
    if (!sp || !sp.name) continue;

    let price: number | null = null;
    if (Array.isArray(sp.products_prices)) {
      for (const pp of sp.products_prices) {
        if (typeof pp.price_sell === 'number' && pp.price_sell > 0) { price = pp.price_sell; break; }
        if (typeof pp.price === 'number' && pp.price > 0 && price === null) price = pp.price;
      }
    }
    if (price === null || price <= 0) continue;

    const codigos: string[] = [];
    if (typeof sp.code === 'string') codigos.push(sp.code);
    if (Array.isArray(sp.products_codes)) {
      for (const pc of sp.products_codes) if (pc && typeof pc.code === 'string') codigos.push(pc.code);
    }
    for (const c of codigos) {
      const bc = c.trim();
      if (BARCODE_RE.test(bc)) catalogo.push({ name: sp.name, price, barcode: bc });
    }
  }
  return catalogo;
}

type ProductoParaStock = {
  id: string;
  name?: string;
  barcode?: string;
  price?: unknown;
  stockQty?: unknown;
  inStock?: unknown;
  manualStockOverride?: unknown;
  /** Códigos que el admin ya descartó como duplicado de este producto. */
  duplicadosDescartados?: unknown;
  /** Conteo hecho desde la app para un producto con stock negativo en StarPOS. */
  conteoApp?: unknown;
  // Solo para la ficha de los que quedan sin código: no intervienen en el plan.
  image?: unknown;
  cat?: unknown;
  brand?: unknown;
  desc?: unknown;
};

/** Lee duplicadosDescartados de un producto, tolerando basura en el campo. */
export function descartesDe(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const t = x.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Recorta un texto para que la lista de revisión no se acerque al límite de 1 MB. */
function recorte(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t) return undefined;
  return t.length > max ? t.slice(0, max) : t;
}

/**
 * Función pura: cruza los productos de Firestore con los registros de
 * CurrentStock y devuelve qué habría que escribir. No toca la red ni la base,
 * así el script de prueba y el sync real comparten exactamente la misma lógica.
 */
export function planStockSync(
  productos: ProductoParaStock[],
  rows: StarPOSStockRow[],
  opts: {
    ocultarNegativos?: boolean;
    /**
     * Unidades vendidas por articulo de StarPOS (id -> unidades) desde el
     * conteo de cada producto. Lo arma ventasPorArticuloDesde. Sin este mapa
     * el conteo igual se aplica, solo que sin descontar ventas.
     */
    ventasPorArticulo?: Map<string, number>;
  } = {}
): StockPlan {
  const ocultarNegativos = opts.ocultarNegativos === true;
  const ventasPorArticulo = opts.ventasPorArticulo ?? new Map<string, number>();
  const plan: StockPlan = {
    updates: [],
    ocultados: [],
    reactivados: [],
    saltadosPorOverride: [],
    negativos: [],
    sinBarcode: [],
    sinCambios: 0,
    sinRegistroEnStarPOS: 0,
    sinProductoEnTienda: 0,
    ocultarSinRegistro: [],
    ocultarNegativos: [],
    contados: [],
    conteosResueltos: [],
  };

  // Índice barcode -> units. Si el mismo código viene repetido (varias
  // ubicaciones), se suman las unidades.
  const porBarcode = new Map<string, { units: number; name: string }>();
  for (const row of rows) {
    const code = normBarcode(row?.product?.code);
    const units = typeof row?.units === 'number' ? row.units : null;
    if (!code || units === null) continue;
    const prev = porBarcode.get(code);
    if (prev) prev.units += units;
    else porBarcode.set(code, { units, name: String(row?.product?.name || '') });
  }

  // Indice id de StarPOS -> unidades. Las filas de CurrentStock traen
  // product.id, y los ids de los documentos de la app SON esos ids, asi que los
  // articulos que en StarPOS tienen code corto ("3", "8") en vez de EAN igual se
  // pueden cruzar. No hace falta pedir /v1/Products: sale de las mismas filas.
  const porIdStarPOS = new Map<string, { units: number; code: string }>();
  for (const row of rows) {
    const id = String(row?.product?.id || '').trim();
    const units = typeof row?.units === 'number' ? row.units : null;
    if (!id || units === null) continue;
    const prev = porIdStarPOS.get(id);
    if (prev) prev.units += units;
    else porIdStarPOS.set(id, { units, code: String(row?.product?.code || '').trim() });
  }

  // code -> id de StarPOS. Las ventas de los tickets vienen por product_id, y
  // los productos que matchean por codigo de barras necesitan ese puente.
  const idPorBarcode = new Map<string, string>();
  for (const row of rows) {
    const code = normBarcode(row?.product?.code);
    const id = String(row?.product?.id || '').trim();
    if (code && id && !idPorBarcode.has(code)) idPorBarcode.set(code, id);
  }

  /**
   * Producto con stock negativo en StarPOS que YA fue contado desde la app.
   * Devuelve true si lo resolvio (y hay que cortar el resto del ciclo).
   * El conteo pierde contra manualStockOverride: si el admin fijo el stock a
   * mano, eso gana sobre todo lo demas.
   */
  const aplicarConteo = (
    prod: ProductoParaStock,
    unitsStarpos: number,
    codigoMostrado: string,
    idStarpos: string
  ): boolean => {
    if (prod.manualStockOverride === true) return false;
    const conteo = leerConteoApp(prod.conteoApp);
    if (!conteo) return false;

    const vendidas = ventasPorArticulo.get(idStarpos) || 0;
    const r = resolverStockConConteo(conteo, unitsStarpos, vendidas);
    const stockAntes = typeof prod.stockQty === 'number' ? prod.stockQty : null;
    const inStockAntes = prod.inStock === true;
    const name = String(prod.name || '');

    plan.contados.push({
      id: prod.id,
      name,
      barcode: codigoMostrado,
      unitsStarpos,
      contado: conteo.cantidad,
      vendidasDesdeConteo: vendidas,
      stockAntes,
      stockDespues: r.stockQty,
      inStockAntes,
      inStockDespues: r.inStock,
      fecha: conteo.fecha,
    });

    if (stockAntes === r.stockQty && inStockAntes === r.inStock) {
      plan.sinCambios++;
      return true;
    }
    const entry: StockPlanEntry = {
      id: prod.id,
      name,
      barcode: codigoMostrado,
      stockAntes,
      stockDespues: r.stockQty,
      inStockAntes,
      inStockDespues: r.inStock,
    };
    plan.updates.push(entry);
    if (inStockAntes && !r.inStock) plan.ocultados.push(entry);
    if (!inStockAntes && r.inStock) plan.reactivados.push(entry);
    return true;
  };

  /**
   * StarPOS volvio a dar un numero usable y el producto todavia arrastra un
   * conteo: se marca para borrarlo. El stock lo escribe el camino normal.
   */
  const marcarConteoResuelto = (
    prod: ProductoParaStock,
    units: number,
    codigoMostrado: string
  ): void => {
    if (!leerConteoApp(prod.conteoApp)) return;
    plan.conteosResueltos.push({
      id: prod.id,
      name: String(prod.name || ''),
      barcode: codigoMostrado,
      units,
    });
  };

  const barcodesUsados = new Set<string>();

  for (const p of productos) {
    // Sin id de documento no se puede escribir: un path vacío voltea el lote
    // entero de 400. Se descarta antes de llegar al batch.
    if (typeof p.id !== 'string' || p.id.trim() === '') {
      plan.sinRegistroEnStarPOS++;
      continue;
    }

    // Match por el campo barcode; si no hay, por el id del doc cuando tiene
    // forma de código de barras (algunos productos se cargaron así).
    const porCampo = normBarcode(p.barcode);
    const porId = BARCODE_RE.test(String(p.id)) ? String(p.id) : '';
    // El lookup es permisivo a propósito: si StarPOS conoce el código, se usa
    // aunque no tenga la forma canónica de 8-14 dígitos (hay ~15 así).
    const barcode = porBarcode.has(porCampo) ? porCampo : (porBarcode.has(porId) ? porId : '');

    // Ultimo recurso: el id del documento es el id del articulo en StarPOS.
    // Solo para los que no tienen codigo valido; si lo tienen y StarPOS no lo
    // conoce, el problema es otro y adivinar por id lo taparia.
    const porIdDoc = !barcode && !BARCODE_RE.test(porCampo)
      ? porIdStarPOS.get(String(p.id))
      : undefined;

    if (!barcode && porIdDoc) {
      const name = String(p.name || '');
      const codigoMostrado = porIdDoc.code || `id ${p.id}`;
      if (porIdDoc.units < 0) {
        // Contado desde la app: el conteo manda y el producto sale de la lista.
        if (aplicarConteo(p, porIdDoc.units, codigoMostrado, String(p.id))) continue;
        const neg: StockNegative = { id: p.id, name, barcode: codigoMostrado, units: porIdDoc.units };
        const img = recorte(p.image, 300);
        if (img) neg.image = img;
        const descId = descartesDe(p.duplicadosDescartados);
        if (descId.length > 0) neg.duplicadosDescartados = descId;
        plan.negativos.push(neg);
        if (ocultarNegativos && p.inStock === true && p.manualStockOverride !== true) {
          plan.ocultarNegativos.push({ id: p.id, name, barcode: codigoMostrado, units: porIdDoc.units });
        }
        continue;
      }
      marcarConteoResuelto(p, porIdDoc.units, codigoMostrado);
      if (p.manualStockOverride === true) {
        plan.saltadosPorOverride.push({ id: p.id, name, barcode: codigoMostrado, units: porIdDoc.units });
        continue;
      }
      const stockDespues = Math.floor(porIdDoc.units);
      const inStockDespues = stockDespues > LOW_STOCK_THRESHOLD;
      const stockAntes = typeof p.stockQty === 'number' ? p.stockQty : null;
      const inStockAntes = p.inStock === true;
      if (stockAntes === stockDespues && inStockAntes === inStockDespues) {
        plan.sinCambios++;
        continue;
      }
      const entry: StockPlanEntry = {
        id: p.id, name, barcode: codigoMostrado,
        stockAntes, stockDespues, inStockAntes, inStockDespues,
      };
      plan.updates.push(entry);
      if (inStockAntes && !inStockDespues) plan.ocultados.push(entry);
      if (!inStockAntes && inStockDespues) plan.reactivados.push(entry);
      continue;
    }

    if (!barcode) {
      // No se pudo cruzar. Si además no tiene un código con forma usable, el
      // admin lo puede arreglar escaneándolo; si lo tiene, el problema es que
      // StarPOS no lo conoce y escanear no cambia nada.
      // Los que el admin ya archivo a mano no son trabajo pendiente: son las
      // copias de duplicados (ocultas y sin codigo a proposito) y los productos
      // viejos de la semilla que no existen en StarPOS. Codificarlos no sirve
      // de nada, asi que no ensucian la cola de "Sin codigo de barras" ni el
      // Escaneo rapido. Si alguien los vuelve a mostrar, reaparecen solos.
      const archivadoAMano = p.inStock !== true && p.manualStockOverride === true;
      // Los documentos fantasma (nombre vacio) tampoco se pueden codificar: no
      // hay producto que buscar en la gondola. Son 7 docs vacios que quedaron
      // de una carga vieja; no se borran, pero no son trabajo pendiente.
      const sinNombre = String(p.name || '').trim() === '';
      if (!BARCODE_RE.test(porCampo) && !porId && !archivadoAMano && !sinNombre) {
        // Las claves opcionales se agregan solo si tienen valor: Firestore
        // rechaza el documento entero si alguna viene en undefined.
        const ficha: SinBarcode = {
          id: p.id,
          name: String(p.name || ''),
          price: typeof p.price === 'number' ? p.price : 0,
          inStock: p.inStock === true,
        };
        const image = recorte(p.image, 300);
        const cat = recorte(p.cat, 50);
        const brand = recorte(p.brand, 100);
        const desc = recorte(p.desc, 160);
        if (image) ficha.image = image;
        if (cat) ficha.cat = cat;
        if (brand) ficha.brand = brand;
        if (desc) ficha.desc = desc;
        plan.sinBarcode.push(ficha);
      }
      plan.sinRegistroEnStarPOS++;
      // Visible pero sin ningun registro en CurrentStock: no hay forma de saber
      // si hay mercaderia, asi que deja de ofrecerse. Solo inStock, nada mas.
      // manualStockOverride lo exime: es como el admin marca los que se venden
      // sin control de stock.
      if (p.inStock === true && p.manualStockOverride !== true) {
        const fichaOcultar: { id: string; name: string; barcode: string; cat?: string } = {
          id: p.id,
          name: String(p.name || ''),
          barcode: p.barcode ? String(p.barcode) : '',
        };
        const catOcultar = recorte(p.cat, 50);
        if (catOcultar) fichaOcultar.cat = catOcultar;
        plan.ocultarSinRegistro.push(fichaOcultar);
      }
      continue;
    }
    barcodesUsados.add(barcode);

    const { units } = porBarcode.get(barcode)!;
    const name = String(p.name || '');

    // Stock negativo = mal cargado en el POS. No escribimos stockQty nunca.
    if (units < 0) {
      // Contado desde la app: el conteo manda y el producto sale de la lista.
      if (aplicarConteo(p, units, barcode, idPorBarcode.get(barcode) || '')) continue;
      const neg: StockNegative = { id: p.id, name, barcode, units };
      const img = recorte(p.image, 300);
      if (img) neg.image = img;
      const desc = descartesDe(p.duplicadosDescartados);
      if (desc.length > 0) neg.duplicadosDescartados = desc;
      plan.negativos.push(neg);
      if (ocultarNegativos && p.inStock === true && p.manualStockOverride !== true) {
        plan.ocultarNegativos.push({ id: p.id, name, barcode, units });
      }
      continue;
    }

    marcarConteoResuelto(p, units, barcode);

    // El admin mandó a mano: el sync no lo pisa nunca.
    if (p.manualStockOverride === true) {
      plan.saltadosPorOverride.push({ id: p.id, name, barcode, units });
      continue;
    }

    const stockDespues = Math.floor(units);
    const inStockDespues = stockDespues > LOW_STOCK_THRESHOLD;
    const stockAntes = typeof p.stockQty === 'number' ? p.stockQty : null;
    const inStockAntes = p.inStock === true;

    if (stockAntes === stockDespues && inStockAntes === inStockDespues) {
      plan.sinCambios++;
      continue;
    }

    const entry: StockPlanEntry = {
      id: p.id,
      name,
      barcode,
      stockAntes,
      stockDespues,
      inStockAntes,
      inStockDespues,
    };
    plan.updates.push(entry);
    if (inStockAntes && !inStockDespues) plan.ocultados.push(entry);
    if (!inStockAntes && inStockDespues) plan.reactivados.push(entry);
  }

  plan.sinProductoEnTienda = porBarcode.size - barcodesUsados.size;
  return plan;
}

/**
 * 4) SINCRONIZACIÓN DE STOCK DESDE GET /v1/CurrentStock
 *
 * StarPOS sí expone el stock real: /v1/CurrentStock devuelve un registro por
 * producto con `units`. Cruzamos `product.code` contra el `barcode` de
 * Firestore y escribimos ÚNICAMENTE stockQty e inStock.
 *
 * Reglas:
 *  - manualStockOverride === true  → no se toca el producto.
 *  - units < 0 (stock mal cargado) → no se escribe nada, se reporta aparte.
 *  - producto sin registro en CurrentStock → no se toca.
 *  - solo se escriben los productos donde stockQty o inStock realmente cambian.
 *  - si no tiene código válido, último recurso: el id del documento es el id del
 *    artículo en StarPOS (product.id de las mismas filas de CurrentStock). Así
 *    entran los artículos con code corto ("3", "8") que nunca van a tener EAN.
 */
export async function syncStockFromStarPOS(): Promise<SyncStockResult> {
  const result: SyncStockResult = {
    success: false,
    syncedCount: 0,
    logs: []
  };
  const adminDb = getAdminDb();

  try {
    result.logs.push("Iniciando sincronización de stock desde /v1/CurrentStock...");
    await authenticateStarPOS();
    result.logs.push("🔑 Conexión exitosa con la API de StarPOS.");

    const rows = await fetchCurrentStock(500, msg => result.logs.push(msg));
    result.logs.push(`Recuperados ${rows.length} registros de stock de StarPOS.`);

    // Leer los productos de Firestore conservando el id del documento
    const productos: ProductoParaStock[] = [];
    // OJO: el id del documento va DESPUÉS del spread. Varios productos tienen
    // un campo `id` numérico en sus datos que, si se esparce último, pisa el id
    // real del documento y deja un documentPath inválido.
    if (adminDb) {
      const snap = await adminDb.collection('products').get();
      snap.forEach(d => productos.push({ ...(d.data() as Record<string, unknown>), id: d.id } as ProductoParaStock));
    } else {
      const snap = await getDocs(collection(db, 'products'));
      snap.forEach(d => productos.push({ ...(d.data() as Record<string, unknown>), id: d.id } as ProductoParaStock));
    }
    result.logs.push(`Leídos ${productos.length} productos de Firestore.`);

    // Interruptor del admin: settings/starpos_config.ocultarNegativos.
    // Por defecto false, asi que si el documento no existe no cambia nada.
    let ocultarNegativos = false;
    if (adminDb) {
      try {
        const cfg = await adminDb.collection('settings').doc('starpos_config').get();
        ocultarNegativos = (cfg.data() as Record<string, unknown> | undefined)?.ocultarNegativos === true;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        result.logs.push(`⚠️ No se pudo leer starpos_config, se asume ocultarNegativos=false: ${msg}`);
      }
    }
    result.logs.push(`Ocultar negativos: ${ocultarNegativos ? 'SÍ' : 'no'}.`);

    // Ventas posteriores a cada conteo. Solo hace falta si hay algun producto
    // contado: si no hay ninguno, no se pide /v1/Tickets al pedo.
    //
    // El conteo mas viejo marca desde cuando importan los tickets; despues cada
    // producto descuenta solo lo vendido despues de SU propio conteo, por eso
    // se arma un mapa por fecha distinta y no uno solo.
    const conteos = productos
      .map(pr => ({ id: pr.id, c: leerConteoApp(pr.conteoApp) }))
      .filter((x): x is { id: string; c: ConteoApp } => x.c !== null);

    const ventasPorArticulo = new Map<string, number>();
    if (conteos.length > 0) {
      result.logs.push(`${conteos.length} producto(s) con conteo desde la app.`);
      try {
        const tickets = await getStarPOSTickets();
        result.logs.push(`Recuperados ${tickets.length} tickets para descontar ventas posteriores al conteo.`);
        // Un mapa de ventas por cada fecha de conteo distinta: varios productos
        // contados el mismo dia comparten el calculo.
        const porFecha = new Map<string, Map<string, number>>();
        for (const { c } of conteos) {
          if (!porFecha.has(c.fecha)) porFecha.set(c.fecha, ventasPorArticuloDesde(tickets, c.fecha));
        }
        // planStockSync busca por el id de StarPOS del producto. El id del doc
        // ES ese id en los que matchean por id; para los que matchean por
        // codigo, planStockSync resuelve el puente con idPorBarcode, asi que
        // aca se vuelcan todas las ventas de todas las fechas y cada producto
        // toma la suya. Si dos conteos tienen fechas distintas gana el mas
        // restrictivo (el mas viejo suma mas ventas), que es el lado seguro:
        // descontar de mas nunca vende lo que no hay.
        for (const mapa of porFecha.values()) {
          for (const [idArt, units] of mapa) {
            const prev = ventasPorArticulo.get(idArt);
            if (prev === undefined || units > prev) ventasPorArticulo.set(idArt, units);
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        // Sin tickets el conteo se aplica completo, sin descontar ventas. Es
        // preferible a no aplicarlo: el numero contado sigue siendo mejor que
        // un negativo de StarPOS.
        result.logs.push(`⚠️ No se pudieron leer los tickets (${msg}). El conteo se aplica sin descontar ventas.`);
      }
    }

    const plan = planStockSync(productos, rows, { ocultarNegativos, ventasPorArticulo });
    result.plan = plan;

    result.logs.push(
      `Plan: ${plan.updates.length} a actualizar · ${plan.ocultados.length} pasan a ocultos · ` +
      `${plan.reactivados.length} se reactivan · ${plan.sinCambios} sin cambios · ` +
      `${plan.saltadosPorOverride.length} con stock manual (no se tocan) · ` +
      `${plan.negativos.length} con stock negativo (no se tocan) · ` +
      `${plan.sinRegistroEnStarPOS} sin registro en StarPOS · ` +
      `${plan.ocultarSinRegistro.length} de esos estaban visibles y pasan a ocultos` +
      `${plan.ocultarNegativos.length > 0 ? ` · ${plan.ocultarNegativos.length} negativos tambien se ocultan` : ''}.`
    );

    if (plan.negativos.length > 0) {
      result.logs.push(`⚠️ ${plan.negativos.length} productos con stock negativo en StarPOS — revisar carga en el POS.`);
    }
    if (plan.contados.length > 0) {
      result.logs.push(
        `🧮 ${plan.contados.length} producto(s) con stock del conteo de la app: ` +
        plan.contados.slice(0, 5).map(c =>
          `${c.name} (contado ${c.contado} − vendidas ${c.vendidasDesdeConteo} = ${c.stockDespues})`
        ).join(' · ') +
        (plan.contados.length > 5 ? ` y ${plan.contados.length - 5} mas` : '')
      );
    }
    if (plan.conteosResueltos.length > 0) {
      result.logs.push(
        `✅ ${plan.conteosResueltos.length} conteo(s) se borran: StarPOS volvió a dar un número usable.`
      );
    }

    // Los que no tienen registro en CurrentStock: solo inStock:false.
    // Van en su propio lote con su propio assert porque el payload es distinto:
    // no se les escribe stockQty, que seria inventar un numero.
    const assertSoloInStock = (payload: Record<string, unknown>) => {
      const extra = Object.keys(payload).filter(k => k !== 'inStock');
      if (extra.length > 0) {
        throw new Error(`ABORTADO: ocultar sin registro incluye campos no permitidos: ${extra.join(', ')}`);
      }
    };

    // Escribir SOLO stockQty e inStock, en lotes
    const BATCH_SIZE = 400;
    let updatedCount = 0;

    for (let i = 0; i < plan.updates.length; i += BATCH_SIZE) {
      const slice = plan.updates.slice(i, i + BATCH_SIZE);

      if (adminDb) {
        const batch = adminDb.batch();
        for (const u of slice) {
          const payload = { stockQty: u.stockDespues, inStock: u.inStockDespues };
          assertSoloStock(payload);
          batch.update(adminDb.collection('products').doc(u.id), payload);
        }
        await batch.commit();
      } else {
        for (const u of slice) {
          const payload = { stockQty: u.stockDespues, inStock: u.inStockDespues };
          assertSoloStock(payload);
          await updateDoc(doc(db, 'products', u.id), payload);
        }
      }

      updatedCount += slice.length;
      result.logs.push(`   lote ${Math.floor(i / BATCH_SIZE) + 1}: acumulado ${updatedCount}`);
    }

    // Lote aparte: ocultar los que no estan en CurrentStock y, si el admin lo
    // pidio, los negativos. A los dos se les escribe SOLO inStock:false.
    const aOcultarSolo: { id: string }[] = [
      ...plan.ocultarSinRegistro.map(o => ({ id: o.id })),
      ...plan.ocultarNegativos.map(o => ({ id: o.id })),
    ];
    let ocultadosSinRegistro = 0;
    for (let i = 0; i < aOcultarSolo.length; i += BATCH_SIZE) {
      const slice = aOcultarSolo.slice(i, i + BATCH_SIZE);
      const payload = { inStock: false };
      assertSoloInStock(payload);
      if (adminDb) {
        const batch = adminDb.batch();
        for (const o of slice) batch.update(adminDb.collection('products').doc(o.id), payload);
        await batch.commit();
      } else {
        for (const o of slice) await updateDoc(doc(db, 'products', o.id), payload);
      }
      ocultadosSinRegistro += slice.length;
    }
    // Lote aparte: borrar el conteoApp de los que StarPOS ya corrigio. Va
    // despues de escribir el stock, asi si falla el borrado el producto queda
    // con el stock correcto y el conteo muerto se limpia en la corrida que
    // viene, en vez de al reves.
    let conteosBorrados = 0;
    for (let i = 0; i < plan.conteosResueltos.length; i += BATCH_SIZE) {
      const slice = plan.conteosResueltos.slice(i, i + BATCH_SIZE);
      // El sentinel de borrado no es el mismo en el Admin SDK que en el
      // cliente, por eso el payload se arma dentro de cada rama.
      if (adminDb) {
        const { FieldValue } = await import('firebase-admin/firestore');
        const batch = adminDb.batch();
        for (const c of slice) {
          batch.update(adminDb.collection('products').doc(c.id), { conteoApp: FieldValue.delete() });
        }
        await batch.commit();
      } else {
        const { deleteField } = await import('firebase/firestore');
        for (const c of slice) {
          await updateDoc(doc(db, 'products', c.id), { conteoApp: deleteField() });
        }
      }
      conteosBorrados += slice.length;
    }
    if (conteosBorrados > 0) {
      result.logs.push(`🧹 ${conteosBorrados} conteo(s) borrados: manda StarPOS de nuevo.`);
    }

    if (ocultadosSinRegistro > 0) {
      result.logs.push(
        `🚫 ${ocultadosSinRegistro} productos pasaron a ocultos: ` +
        `${plan.ocultarSinRegistro.length} sin registro en CurrentStock` +
        `${plan.ocultarNegativos.length > 0 ? ` y ${plan.ocultarNegativos.length} con stock negativo` : ''}.`
      );
    }

    result.syncedCount = updatedCount + ocultadosSinRegistro;

    // Guardar las listas de revisión para el panel de admin. Se calculan acá,
    // una vez por sync, en vez de recalcularlas en cada carga del panel.
    // Se recortan para no acercarse al límite de 1 MB por documento.
    if (adminDb) {
      const TOPE = 300;
      const recortada = plan.sinBarcode.slice(0, TOPE);
      const negativosRecortados = plan.negativos.slice(0, TOPE);

      // Para cada stock negativo, qué otro código de StarPOS parece ser el
      // mismo producto y sí tiene mercadería. Sale de las filas que ya trajimos,
      // así que no cuesta una llamada más.
      let conDuplicados = 0;
      for (const n of negativosRecortados) {
        const d = buscarDuplicadosStock(n.name, rows, n.barcode, 5, n.duplicadosDescartados || []);
        if (d.length > 0) {
          n.duplicados = d;
          // Solo cuenta como "tiene candidato" si queda alguno sin descartar.
          if (d.some(x => !x.descartado)) conDuplicados++;
        }
      }
      if (negativosRecortados.length > 0) {
        result.logs.push(
          `🔁 ${conDuplicados} de ${negativosRecortados.length} con stock negativo tienen un código duplicado candidato.`
        );
      }

      // Candidatos de StarPOS para cada producto sin código. Se calculan acá,
      // una vez por sync, porque el celular no puede bajarse 11.000 artículos
      // para resolverlo en pantalla. Si falla, la lista igual se guarda: los
      // candidatos son una ayuda, no un requisito para escanear.
      try {
        const catalogo = await fetchCatalogoStarPOS();
        result.logs.push(`🔎 Catálogo para candidatos: ${catalogo.length} códigos.`);
        const stocks = stockPorCodigo(rows);
        let conCandidatos = 0;
        for (const p of recortada) {
          const c = elegirCandidatos({ name: p.name, price: p.price }, catalogo);
          if (c.length > 0) {
            // El stock ayuda a descartar: un candidato en 0 difícilmente sea el
            // que el operador tiene en la mano.
            for (const cand of c) {
              const u = stocks.get(cand.barcode);
              if (typeof u === 'number') cand.stock = u;
            }
            p.candidatos = c;
            conCandidatos++;
          }
        }
        result.logs.push(`🔎 ${conCandidatos} de ${recortada.length} sin código tienen candidatos sugeridos.`);
      } catch (e: any) {
        result.logs.push(`⚠️ No se pudieron calcular los candidatos de StarPOS: ${e.message}`);
      }

      try {
        await adminDb.collection('settings').doc('starpos_revision').set({
          actualizadoEn: new Date().toISOString(),
          sinBarcode: recortada,
          sinBarcodeTotal: plan.sinBarcode.length,
          stockNegativo: negativosRecortados,
          stockNegativoTotal: plan.negativos.length,
          // Contados desde la app: siguen negativos en StarPOS pero ya tienen
          // stock real. Se muestran aparte, marcados "falta corregir en
          // StarPOS", para que no se pierdan de vista.
          contados: plan.contados.slice(0, 60).map(c => ({
            id: c.id,
            name: c.name,
            barcode: c.barcode,
            unitsStarpos: c.unitsStarpos,
            contado: c.contado,
            vendidasDesdeConteo: c.vendidasDesdeConteo,
            stockDespues: c.stockDespues,
            fecha: c.fecha,
          })),
          contadosTotal: plan.contados.length,
        });
      } catch (e: any) {
        result.logs.push(`⚠️ No se pudieron guardar las listas de revisión: ${e.message}`);
      }
    }

    result.success = true;
    result.logs.push(`🎉 Stock sincronizado. Se actualizaron ${updatedCount} productos.`);
    result.logs.push(`📋 Para revisar en el panel: ${plan.sinBarcode.length} sin código de barras, ${plan.negativos.length} con stock negativo.`);
  } catch (error: unknown) {
    result.success = false;
    const msg = error instanceof Error ? error.message : String(error);
    result.logs.push(`❌ Error en sincronización de stock: ${msg}`);
    console.error("syncStockFromStarPOS Error:", error);
  }

  return result;
}

/**
 * 5) SINCRONIZACIÓN DE PRECIOS DESDE StarPOS
 *
 * Usa GET /v1/Products para traer todos los productos de StarPOS con sus
 * precios (products_prices[].price_sell) y actualiza los precios en Firestore
 * para los productos que ya existen (match por ID).
 *
 * Solo toca el campo `price` — nunca borra fotos, nombre, categoría ni nada más.
 */

// ── Constantes y helpers extraídos de pullPricesFromStarPOS (PERF-04) ──

/** Normaliza un nombre para matching: minúsculas, sin acentos, solo alfanuméricos */
const normalizeName = (n: string) =>
  n.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

/** Palabras genéricas que no aportan al matching */
const GENERIC_WORDS = new Set(['el','la','los','las','de','del','con','sin','en','por','para','un','una','pack','x','al','natural','clasica','clasico','classic','original','ml','1l','500ml','1kg','500g','200g','100g','250g','90g','80g','60g','117g','135g','190g','400g','520g','900ml','170g']);

/** Artículo de StarPOS reducido a lo necesario para proponerlo como candidato. */
export interface ArticuloCatalogo {
  name: string;
  price: number;
  barcode: string;
}

/**
 * Elige qué artículos de StarPOS podrían ser un producto de la app que no tiene
 * código de barras.
 *
 * Estos productos se llaman "CERVEZA" o "VINO" porque nunca se los pudo cruzar
 * con StarPOS para renombrarlos. Las dos únicas señales disponibles son:
 *
 *  - el precio de venta, que en general es idéntico porque la app se cargó
 *    copiando los precios del POS;
 *  - que el nombre completo de StarPOS contenga la palabra genérica de la app
 *    ("CERVEZA" aparece dentro de "CERVEZA QUILMES 1L").
 *
 * Se devuelven primero los que cumplen las dos, después los que cumplen una.
 * El orden desempata alfabéticamente para que la lista sea estable entre
 * corridas y los tests no dependan del orden del array de la API.
 *
 * Función pura: no toca red ni base.
 */
export function elegirCandidatos(
  producto: { name: string; price: number },
  catalogo: ArticuloCatalogo[],
  tope = 8
): CandidatoStarPOS[] {
  // Palabras utilizables del nombre de la app: sin acentos, sin genéricas y de
  // al menos 3 letras, para que "x" o "de" no matcheen con medio catálogo.
  const palabras = palabrasUtiles(producto.name);

  const precioApp = typeof producto.price === 'number' ? producto.price : 0;
  const vistos = new Set<string>();
  const candidatos: CandidatoStarPOS[] = [];

  for (const art of catalogo) {
    const barcode = String(art?.barcode || '').trim();
    if (!BARCODE_RE.test(barcode) || vistos.has(barcode)) continue;

    const nombreSp = String(art?.name || '');
    const normSp = normalizeName(nombreSp);
    const mismoNombre = palabras.length > 0 && palabras.some(w => normSp.includes(w));
    const mismoPrecio = precioApp > 0 && Math.abs(art.price - precioApp) < 0.01;
    if (!mismoNombre && !mismoPrecio) continue;

    vistos.add(barcode);
    candidatos.push({ name: nombreSp, price: art.price, barcode, mismoPrecio, mismoNombre });
  }

  const puntaje = (c: CandidatoStarPOS) => (c.mismoPrecio ? 1 : 0) + (c.mismoNombre ? 1 : 0);
  candidatos.sort(
    (a, b) => puntaje(b) - puntaje(a) || a.name.localeCompare(b.name, 'es')
  );
  return candidatos.slice(0, tope);
}

/** Palabras del nombre que sirven para comparar: sin genéricas ni de 1-2 letras. */
function palabrasUtiles(nombre: string): string[] {
  return normalizeName(String(nombre || ''))
    .split(' ')
    .filter(w => w.length >= 3 && !GENERIC_WORDS.has(w));
}

/**
 * Busca en el stock de StarPOS otros códigos que parecen ser el mismo producto
 * que uno que quedó en negativo.
 *
 * Un stock negativo casi siempre significa que el artículo está cargado dos
 * veces en el POS: se vende por un código y se repone por el otro, así que uno
 * baja de cero mientras el otro acumula. Por eso se buscan los que tienen stock
 * POSITIVO: el candidato útil es el que recibió la mercadería.
 *
 * El parecido se mide con las dos primeras palabras significativas del nombre,
 * que tienen que aparecer las dos en el nombre del candidato. No se exige que
 * estén en la misma posición, porque el POS intercala palabras en el medio:
 * "ANDES IPA 473CM" tiene que encontrar a "ANDES ORIGEN IPA", donde "ipa" pasó
 * de segunda a tercera.
 *
 * Un nombre con menos de dos palabras útiles no se compara: con una sola
 * palabra ("CERVEZA") traería medio catálogo y no ayudaría a decidir nada.
 *
 * Función pura: trabaja sobre las filas que ya trajo el sync, sin pedir nada.
 */
export function buscarDuplicadosStock(
  nombre: string,
  rows: StarPOSStockRow[],
  excluirBarcode: string,
  tope = 5,
  descartados: string[] = []
): DuplicadoStarPOS[] {
  const clave = palabrasUtiles(nombre).slice(0, 2);
  if (clave.length < 2) return [];

  const excluir = String(excluirBarcode || '').trim();

  // Un mismo código puede venir repetido por ubicación: se suman, igual que en
  // planStockSync, para no mostrar "3 u." cuando en realidad hay 9 repartidas.
  const porCodigo = new Map<string, { name: string; units: number }>();
  for (const row of rows) {
    const code = String(row?.product?.code || '').trim();
    const units = typeof row?.units === 'number' ? row.units : null;
    if (!code || units === null || code === excluir) continue;

    const nombreSp = String(row?.product?.name || '');
    if (!nombreSp) continue;
    const normSp = normalizeName(nombreSp);
    if (!clave.every(w => normSp.includes(w))) continue;

    const prev = porCodigo.get(code);
    if (prev) prev.units += units;
    else porCodigo.set(code, { name: nombreSp, units });
  }

  const yaDescartados = new Set(descartados.map(d => String(d || '').trim()).filter(Boolean));

  const todos = [...porCodigo.entries()]
    .filter(([, v]) => v.units > 0)
    .map(([barcode, v]) => ({ name: v.name, barcode, units: v.units }))
    // Primero el que más stock tiene: es el que más probablemente recibió la
    // mercadería que se vendió por el código equivocado.
    .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name, 'es'));

  // Los descartados no ocupan lugar en el tope: si no, descartar uno bueno
  // taparía al siguiente candidato. Van al final, marcados, para poder
  // deshacer el descarte desde "Ver descartadas".
  const vigentes = todos.filter(d => !yaDescartados.has(d.barcode)).slice(0, tope);
  const descartadosEncontrados = todos
    .filter(d => yaDescartados.has(d.barcode))
    .map(d => ({ ...d, descartado: true }));

  return [...vigentes, ...descartadosEncontrados];
}

/**
 * ──────────────────────────────────────────────────────────────────────────
 * VERIFICAR GÓNDOLA
 *
 * El operador recorre la góndola con la pistola USB y escanea el producto que
 * tiene en la mano. El problema que resuelve: muchos productos de la app
 * arrastran un código viejo que en StarPOS ya no se usa (o nunca fue el del
 * envase real), así que su stock y su precio quedan congelados aunque el sync
 * corra todas las horas.
 *
 * Al escanear se contesta: qué es ese código para StarPOS, qué producto de la
 * app lo tiene, y si no lo tiene ninguno, cuál de la app es probablemente el
 * mismo producto para poder reasignarlo.
 *
 * Todo lo de acá abajo es puro: recibe el catálogo, el stock y los productos
 * ya leídos. La red y la base quedan en la capa de rutas.
 * ──────────────────────────────────────────────────────────────────────────
 */

/** Producto de la app con lo mínimo para verificarlo contra la góndola. */
export interface ProductoAppVerificacion {
  id: string;
  name?: string;
  barcode?: string;
  price?: unknown;
  stockQty?: unknown;
  inStock?: unknown;
  image?: unknown;
  /** Candados puestos a mano: el sync y la asignación de código no los pisan. */
  manualPriceOverride?: unknown;
  manualStockOverride?: unknown;
}

/** Un producto de la app listo para mostrar al lado del de StarPOS. */
export interface FichaAppGondola {
  id: string;
  name: string;
  barcode: string;
  price: number;
  stockQty: number | null;
  inStock: boolean;
  image?: string;
  /** Stock en CurrentStock del código que el producto tiene HOY. */
  stockReal: number | null;
}

export interface ProductoAppParecido extends FichaAppGondola {
  /** Cuántas palabras clave del nombre de StarPOS comparte (1 o 2). */
  coincidencias: number;
  mismoPrecio: boolean;
}

export interface VerificacionGondola {
  barcode: string;
  /** Qué es ese código para StarPOS. `stock` es null si no aparece en CurrentStock. */
  starpos: { name: string; price: number | null; stock: number | null } | null;
  /** Qué producto de la app tiene ese código hoy. */
  enLaApp: FichaAppGondola | null;
  /** Solo se calcula cuando ningún producto de la app tiene el código. */
  parecidos: ProductoAppParecido[];
}

/**
 * Suma el stock de CurrentStock por código. Un mismo código puede venir
 * repetido por ubicación, igual que en planStockSync.
 */
export function stockPorCodigo(rows: StarPOSStockRow[]): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const row of rows) {
    const code = String(row?.product?.code || '').trim();
    const units = typeof row?.units === 'number' ? row.units : null;
    if (!code || units === null) continue;
    mapa.set(code, (mapa.get(code) || 0) + units);
  }
  return mapa;
}

/** Primer nombre que CurrentStock conoce para un código. */
function nombreEnStock(rows: StarPOSStockRow[], code: string): string {
  for (const row of rows) {
    if (String(row?.product?.code || '').trim() !== code) continue;
    const n = String(row?.product?.name || '').trim();
    if (n) return n;
  }
  return '';
}

function fichaApp(p: ProductoAppVerificacion, stocks: Map<string, number>): FichaAppGondola {
  const barcode = normBarcode(p?.barcode);
  const ficha: FichaAppGondola = {
    id: String(p?.id || ''),
    name: String(p?.name || ''),
    barcode,
    price: typeof p?.price === 'number' ? p.price : 0,
    stockQty: typeof p?.stockQty === 'number' ? p.stockQty : null,
    inStock: p?.inStock === true,
    stockReal: barcode ? (stocks.has(barcode) ? (stocks.get(barcode) as number) : null) : null,
  };
  const img = recorte(p?.image, 300);
  if (img) ficha.image = img;
  return ficha;
}

/**
 * Busca en la app los productos que podrían ser el que se tiene en la mano.
 *
 * Criterio: el nombre normalizado del producto de la app contiene la PRIMERA
 * palabra útil del nombre de StarPOS. Alcanza con una sola porque el caso
 * típico es un nombre corto de la app ("FANTA X 2,25") contra uno del POS
 * ("FANTA 2 1/4"): pedir dos palabras dejaría afuera justamente los que hay
 * que corregir.
 *
 * El orden pone primero los que comparten las dos palabras, después los que
 * además coinciden en precio, y después los de precio más cercano. El empate
 * final es alfabético para que la lista no dependa del orden de Firestore.
 *
 * Función pura: no toca red ni base.
 */
export function buscarProductosAppParecidos(
  nombreStarPOS: string,
  precioStarPOS: number | null,
  productos: ProductoAppVerificacion[],
  stocks: Map<string, number>,
  tope = 8
): ProductoAppParecido[] {
  const clave = palabrasUtiles(nombreStarPOS).slice(0, 2);
  if (clave.length === 0) return [];
  const primera = clave[0];
  const precio = typeof precioStarPOS === 'number' && precioStarPOS > 0 ? precioStarPOS : 0;

  const out: ProductoAppParecido[] = [];
  for (const p of productos) {
    const nombre = String(p?.name || '');
    if (!nombre) continue;
    const norm = normalizeName(nombre);
    if (!norm.includes(primera)) continue;

    const f = fichaApp(p, stocks);
    out.push({
      ...f,
      coincidencias: clave.filter(w => norm.includes(w)).length,
      mismoPrecio: precio > 0 && Math.abs(f.price - precio) < 0.01,
    });
  }

  out.sort((a, b) =>
    b.coincidencias - a.coincidencias ||
    (b.mismoPrecio ? 1 : 0) - (a.mismoPrecio ? 1 : 0) ||
    Math.abs(a.price - precio) - Math.abs(b.price - precio) ||
    a.name.localeCompare(b.name, 'es')
  );
  return out.slice(0, tope);
}

/**
 * Arma la respuesta completa de un escaneo de góndola.
 *
 * El precio sale del catálogo (/v1/Products) y el stock de CurrentStock. Un
 * código puede estar en uno y no en el otro: si CurrentStock lo conoce pero el
 * catálogo no, igual se muestra con el nombre que trae el stock y precio null,
 * porque para el operador lo importante es que el código existe en el POS.
 *
 * Función pura: no toca red ni base.
 */
export function verificarCodigoGondola(
  barcode: string,
  catalogo: ArticuloCatalogo[],
  rows: StarPOSStockRow[],
  productos: ProductoAppVerificacion[],
  tope = 8
): VerificacionGondola {
  const code = normBarcode(barcode);
  const stocks = stockPorCodigo(rows);

  const art = catalogo.find(a => normBarcode(a?.barcode) === code) || null;
  const stock = stocks.has(code) ? (stocks.get(code) as number) : null;
  const nombreSp = art?.name || nombreEnStock(rows, code);

  const starpos = nombreSp
    ? { name: nombreSp, price: art ? art.price : null, stock }
    : null;

  const enLaAppRaw = productos.find(p => normBarcode(p?.barcode) === code) || null;
  const enLaApp = enLaAppRaw ? fichaApp(enLaAppRaw, stocks) : null;

  const parecidos = (!enLaApp && starpos)
    ? buscarProductosAppParecidos(starpos.name, starpos.price, productos, stocks, tope)
    : [];

  return { barcode: code, starpos, enLaApp, parecidos };
}

/**
 * Qué habría que escribirle a un producto de la app al reasignarle un código.
 *
 * `inStock` se calcula con el mismo umbral que planStockSync para que el sync
 * de la hora siguiente no revierta lo que acaba de quedar en pantalla.
 *
 * Los candados manuales mandan: si alguien fijó el precio a mano
 * (manualPriceOverride) o forzó la visibilidad (manualStockOverride), el
 * código se guarda igual pero esos campos no se tocan. Es la misma regla que
 * respeta el sync horario; si acá la rompiéramos, cargar un código pisaría en
 * silencio una decisión que una persona tomó a propósito.
 *
 * `bajaFuerte` avisa cuando el precio del POS es más de un 30% MENOR que el de
 * la app. No bloquea —el operador tiene el producto en la mano, que es mejor
 * evidencia que cualquier match por nombre— pero nunca se aplica en silencio.
 *
 * Función pura: no toca red ni base.
 */
export function planAsignacionGondola(
  actual: { price?: unknown; manualPriceOverride?: unknown; manualStockOverride?: unknown },
  art: ArticuloCatalogo | null,
  stock: number | null,
  code: string
): {
  cambios: Record<string, unknown>;
  bajaFuerte: boolean;
  precioAnterior: number | null;
  precioNuevo: number | null;
  /** El precio no se tocó porque está fijado a mano. */
  precioManual: boolean;
  /** El stock y la visibilidad no se tocaron porque están forzados a mano. */
  stockManual: boolean;
} {
  const cambios: Record<string, unknown> = { barcode: code };
  const precioAnterior = typeof actual?.price === 'number' ? actual.price : null;
  const precioManual = actual?.manualPriceOverride === true;
  const stockManual = actual?.manualStockOverride === true;

  let bajaFuerte = false;
  let precioNuevo: number | null = null;
  if (art && art.price > 0 && !precioManual) {
    precioNuevo = art.price;
    cambios.price = art.price;
    if (precioAnterior !== null && precioAnterior > 0 && art.price < precioAnterior * 0.7) {
      bajaFuerte = true;
    }
  }

  if (stock !== null && !stockManual) {
    // Un negativo en el POS no se copia como negativo: en la app un stock
    // negativo no significa nada y rompe el cartel de "quedan N".
    cambios.stockQty = Math.max(0, Math.floor(stock));
    cambios.inStock = stock > LOW_STOCK_THRESHOLD;
  }

  return { cambios, bajaFuerte, precioAnterior, precioNuevo, precioManual, stockManual };
}

/**
 * Campos que una asignación de código puede tocar. Cualquier otro es un bug:
 * las fotos, los nombres y las descripciones de los productos se editaron a
 * mano y no se reemplazan desde acá.
 */
export const CAMPOS_ASIGNACION = new Set(['barcode', 'price', 'stockQty', 'inStock']);

/** Corta antes de escribir si el plan incluye un campo que no corresponde. */
export function assertCamposAsignacion(cambios: Record<string, unknown>): void {
  const extra = Object.keys(cambios).filter(k => !CAMPOS_ASIGNACION.has(k));
  if (extra.length > 0) {
    throw new Error(`ABORTADO: la asignación incluye campos no permitidos: ${extra.join(', ')}`);
  }
}

/** Overrides por defecto — se usan como fallback si Firestore no tiene datos */
const DEFAULT_OVERRIDES: Record<string, string[]> = {
  'coca-cola 500ml': ['coca cola 500', 'coca-cola 500'],
  'monster energy 473ml': ['monster energy', 'monster 473'],
  'gatorade naranja 500ml': ['gatorade naranja'],
  'leche la serenísima 1l': ['leche entera serenisima', 'leche serenisima 1l', 'la serenisima leche 1'],
  'palitos de la selva 60g': ['palitos de la selva'],
  'facturas surtidas x4': ['facturas surtidas', 'facturas x4', 'factura surtida'],
  'medialunas x6': ['medialunas x6', 'medialuna x6', 'medialunas x 6'],
  'shampoo elvive 400ml': ['elvive 400', 'shampoo elvive', 'loreal elvive 400'],
  'jabón dove 90g': ['jabon dove', 'dove 90'],
  'detergente magistral 750ml': ['magistral 750', 'detergente magistral'],
  'lavandina ayudín 1l': ['ayudin 1', 'lavandina ayudin'],
  'vino trapiche malbec 750ml': ['trapiche malbec', 'trapiche 750', 'trapiche malbec 750', 'vino trapiche malbec'],
  'pedigree adultos 1kg': ['pedigree adulto', 'pedigree 1kg', 'pedigree 1 kg'],
  'pizza tia maruca 350g': ['tia maruca', 'pizza tia maruca', 'tia maruca pizza', 'pizza tia maruca 350'],
  'cerveza patagonia amber 410ml': ['patagonia amber', 'patagonia 410'],
  'cerveza corona porrón 330ml': ['corona 330', 'corona porron', 'corona 330ml', 'corona porron 330'],
  'pote helado frigor ddl 1l': ['frigor ddl', 'helado frigor', 'frigor dulce'],
  'campari 750ml': ['campari 750', 'campari'],
  'vodka smirnoff 700ml': ['smirnoff 700', 'vodka smirnoff'],
  'lays classic 90g': ['lays clasicas 90', 'lays original 90', 'lays 90'],
  'cheetos flamin hot 80g': ['cheetos flamin', 'cheetos picant'],
  'oreo original 117g': ['oreo 117g', 'oreo original 117', 'galletitas oreo 117'],
  'criollitas 200g': ['criollitas 200', 'criollitas clasica 200'],
  'fideos matarazzo 500g': ['matarazzo 500', 'fideos matarazzo 500'],
  'mayonesa hellmanns 250g': ['hellmanns clasica 250', 'hellmanns mayonesa 250g'],
  'jamón cocido x100g': ['jamon cocido 100', 'jamon cocido natural'],
  'salame maggioni x100g': ['maggioni', 'salame maggioni'],
  'queso pategrás x100g': ['pategras 100', 'pategras x 100', 'queso pategras x100'],
  'queso cremoso x100g': ['queso cremoso 100', 'cremoso 100'],
  'puré de tomates arcor 520g': ['pure tomate arcor 520', 'tomates arcor 520'],
  'atún al natural gomes da costa 170g': ['gomes da costa 170', 'atun gomes 170'],
  'yogur ser frutilla 190g': ['yogur ser frutilla', 'ser frutilla 190'],
  'yerba mate taragüi 500g': ['taragui 500', 'yerba taragui 500'],
  'toblerone 100g': ['toblerone'],
  'mentitas peppermint': ['mentitas felfort', 'drf mentitas menta'],
  'harina de trigo blancaflor 1kg': ['harina blancaflor'],
  'paleta ahumada x100g': ['paleta ahumada'],
  'aceite de girasol natura 900ml': ['aceite natura 900', 'natura 900'],
  'azúcar ledesma clásica 1kg': ['azucar ledesma', 'ledesma 1kg'],
  'bebida energizante monster energy 473ml': ['monster energy', 'monster 473'],
  'bebida gatorade naranja 500ml': ['gatorade naranja', 'gatorade 500'],
  'vodka smirnoff triple destilado red 700ml': ['smirnoff 700', 'vodka smirnoff'],
  'papas fritas lays clásicas 90g': ['lays clasicas 90', 'lays original 90', 'lays 90'],
  'cheetos horneados queso 80g': ['cheetos horneados', 'cheetos queso 80'],
  'coca-cola original sabor único 2.25l': ['coca cola 2.25', 'coca cola 2 25', 'coca-cola 2.25', 'coca cola 225'],
  'cerveza quilmes clásica 1l': ['quilmes clasica 1', 'quilmes 1 litro', 'quilmes 1l', 'quilmes clasica 1000'],
  'cerveza corona extra 710ml': ['corona extra 710', 'corona 710'],
  'cerveza imperial golden 1l': ['imperial golden 1', 'imperial 1l', 'imperial golden 1000', 'imperial 1 litro'],
  'cerveza stella artois 975ml': ['stella artois 975', 'stella 975'],
  'aperitivo campari milano bitter 750ml': ['campari 750', 'campari milano', 'campari bitter'],
  'aperitivo gancia americano 950ml': ['gancia americano', 'gancia 950'],
  'gaseosa fanta naranja 1.5l': ['fanta naranja 1.5', 'fanta 1.5', 'fanta naranja 1500'],
  'alfajor guaymallén negro ddl': ['guaymalien', 'guaymallen negro', 'guaymallen ddl'],
  'alfajor milka oreo triple 135g': ['milka oreo triple', 'milka oreo 135'],
  'doritos mega queso nacho 150g': ['doritos mega queso', 'doritos nacho 150', 'doritos mega 150'],
  'cubanito mantecol': ['cubanito mantecol', 'mantecol cubanito'],
  'arcor cracker 112g': ['arcor cracker 112', 'cracker arcor 112'],
  'bastoncitos krachitos 60g': ['bastoncitos krachitos 60'],
  'lenguetazo manzana acida': ['lenguetazo manzana'],
  'lenguetazo tutti-frutti': ['lenguetazo tutti', 'lenguetazo tutti frutti'],
  'plin x 2 cremoso': ['plin cremoso', 'plin x 2'],
  'bananita mogul': ['bananita mogul', 'mogul bananita', 'mogul bananita x'],
  'chocolate cofler block maní 110g': ['cofler block mani', 'cofler block 110', 'cofler mani'],
  'queso cremoso tremblay x 500g': ['tremblay 500', 'tremblay cremoso', 'queso tremblay'],
  'carbon x 5kg': ['carbon 5', 'carbon x 5', 'carbon vegetal 5'],
  'hielo x 1kg': ['hielo 1', 'hielo x 1', 'bolsa hielo'],
  'tic tac': ['tic tac'],
  'pan comun primavera': ['pan primavera', 'primavera comun'],
  'pan especial artesano': ['pan artesano', 'artesano especial'],
  'arcor naranja durazno': ['arcor naranja durazno', 'jugo arcor naranja'],
  'la saltena': ['la saltena', 'saltena'],
  'esp. prepizza': ['prepizza', 'pre pizza'],
  'maizena': ['maizena'],
  'speed': ['speed'],
  'poett': ['poett'],
  'tulipan': ['tulipan'],
};

/** Blocklist por defecto — productos que nunca matchean por fuzzy */
const DEFAULT_BLOCKLIST = [
  'jamón cocido x100g', 'salame maggioni x100g', 'queso pategrás x100g',
  'queso cremoso x100g', 'leche la serenísima 1l', 'cheetos flamin hot 80g',
  'mayonesa hellmanns 250g', 'puré de tomates arcor 520g',
  'atún al natural gomes da costa 170g', 'vino trapiche malbec 750ml',
  'shampoo elvive 400ml', 'detergente magistral 750ml', 'oreo original 117g',
  'yogur ser frutilla 190g', 'yerba mate taragüi 500g', 'lays classic 90g',
  'pizza tia maruca 350g', 'cerveza corona porrón 330ml',
  'cerveza quilmes clásica 1l', 'cerveza corona extra 710ml',
  'cerveza imperial golden 1l', 'cerveza stella artois 975ml',
  'coca-cola original sabor único 2.25l', 'gaseosa fanta naranja 1.5l',
  'bebida energizante monster energy 473ml', 'bebida gatorade naranja 500ml',
  'vodka smirnoff triple destilado red 700ml', 'papas fritas lays clásicas 90g',
  'cheetos horneados queso 80g', 'aperitivo campari milano bitter 750ml',
  'aperitivo gancia americano 950ml', 'shampoo sedal sachet',
  'bubbaloo rosa', 'noquis la salteña',
];

/**
 * PERF-05: Carga overrides y blocklist desde Firestore, con fallback a defaults hardcoded.
 * Cachea en memoria por 5 minutos para no leer Firestore en cada sync.
 */
let _matchConfigCache: { overrides: Record<string, string[]>; blocklist: Set<string>; ts: number } | null = null;
const MATCH_CONFIG_TTL = 5 * 60 * 1000; // 5 min

async function loadMatchingConfig(): Promise<{ overrides: Record<string, string[]>; blocklist: Set<string> }> {
  if (_matchConfigCache && Date.now() - _matchConfigCache.ts < MATCH_CONFIG_TTL) {
    return { overrides: _matchConfigCache.overrides, blocklist: _matchConfigCache.blocklist };
  }

  let overrides = { ...DEFAULT_OVERRIDES };
  let blocklistArr = [...DEFAULT_BLOCKLIST];

  try {
    const adminDb = getAdminDb();
    if (adminDb) {
      // Leer overrides de Firestore (collection priceOverrides, cada doc: { patterns: string[] })
      const overSnap = await adminDb.collection('priceOverrides').get();
      if (!overSnap.empty) {
        overrides = {};
        overSnap.docs.forEach(d => {
          const data = d.data();
          if (Array.isArray(data.patterns)) {
            overrides[d.id] = data.patterns;
          }
        });
      }

      // Leer blocklist de Firestore (doc priceConfig/blocklist: { items: string[] })
      const blSnap = await adminDb.collection('priceConfig').doc('blocklist').get();
      if (blSnap.exists) {
        const data = blSnap.data();
        if (data && Array.isArray(data.items)) {
          blocklistArr = data.items;
        }
      }
    }
  } catch (e: any) {
    logger.warn({ err: e.message }, 'No se pudo cargar config de matching de Firestore, usando defaults');
  }

  const result = { overrides, blocklist: new Set(blocklistArr) };
  _matchConfigCache = { ...result, ts: Date.now() };
  return result;
}

/**
 * Decide de dónde sale el precio de un producto.
 *
 *  - 'barcode'              → StarPOS conoce su código: match exacto y confiable.
 *  - 'barcode-no-encontrado'→ tiene código válido pero StarPOS no lo tiene.
 *                             NO se adivina por nombre: se reporta y no se toca.
 *  - 'id-starpos'           → no tiene código, pero el id del documento ES el id
 *                             del artículo en StarPOS (doc 3006 = artículo 3006
 *                             "HIELO X 1KG"). Es el mismo registro, así que vale
 *                             igual que un match por código. Son los artículos
 *                             que en StarPOS tienen code corto ("3", "8") en vez
 *                             de EAN, así que nunca van a tener barcode.
 *  - 'fuzzy'                → no tiene código ni id conocido: recién ahí vale
 *                             override/fuzzy por nombre.
 */
export function decidirFuentePrecio(
  barcode: string | undefined,
  starposConoceBarcode: (b: string) => boolean,
  starposConoceElId = false
): 'barcode' | 'barcode-no-encontrado' | 'id-starpos' | 'fuzzy' {
  const bc = typeof barcode === 'string' ? barcode.trim() : '';
  if (!bc || !BARCODE_RE.test(bc)) return starposConoceElId ? 'id-starpos' : 'fuzzy';
  return starposConoceBarcode(bc) ? 'barcode' : 'barcode-no-encontrado';
}

/**
 * Decide que inStock tiene que escribir el sync de PRECIOS.
 *
 * La API de StarPOS no manda in_stock ni cantidades en /v1/Products (verificado
 * con un volcado, dic 2026), asi que el unico dato real es el stockQty local.
 * Cuando ese dato no existe, el sync de precios NO SABE si hay mercaderia y no
 * tiene que opinar: devuelve null y no se escribe inStock.
 *
 * Antes devolvia true en ese caso (`match.inStock` es siempre true y la
 * condicion `localQty === null || ...` daba true), asi que cada hora ponia a la
 * venta 312 productos sin ningun dato de stock detras. El stock lo decide
 * syncStockFromStarPOS, que si lee /v1/CurrentStock.
 */
export function resolverInStockDesdePrecios(
  starposInStock: boolean,
  stockQtyLocal: number | null
): boolean | null {
  if (stockQtyLocal === null) return null;
  return starposInStock && stockQtyLocal > LOW_STOCK_THRESHOLD;
}

/**
 * Decide si hay que frenar una baja de precio en vez de aplicarla.
 *
 * La regla "en Argentina los precios solo suben" existe para atajar un match
 * equivocado, no para discutirle el precio a StarPOS. Si el match es por código
 * de barras no hay ambigüedad posible: es el mismo artículo, así que el precio
 * de StarPOS se aplica aunque baje mucho (promoción, corrección de carga, etc).
 *
 * La protección queda solo donde el match se adivinó: fuzzy por nombre y
 * overrides manuales, que son los que pueden apuntar a otro producto.
 * El match por id de StarPOS entra en la misma bolsa que el de código: no es
 * una adivinanza, es el mismo registro del POS.
 *
 * Un producto con manualPriceOverride tampoco se flaggea: más abajo el sync lo
 * saltea sin escribir, así que flaggearlo solo ensuciaría la cola de revisión.
 */
export function debeBloquearBaja(
  fuente: 'barcode' | 'barcode-no-encontrado' | 'id-starpos' | 'fuzzy',
  precioApp: number,
  precioStarpos: number,
  manualPriceOverride?: boolean
): boolean {
  if (fuente === 'barcode' || fuente === 'id-starpos') return false;
  if (manualPriceOverride === true) return false;
  if (!(precioApp > 0)) return false;
  if (!(precioStarpos < precioApp)) return false;
  return ((precioApp - precioStarpos) / precioApp) * 100 > 30;
}

/**
 * Decide qué flags de priceFlagged dejaron de estar vigentes.
 *
 * La colección es un log que se acumula: un flag queda escrito aunque después
 * el precio de la app suba o StarPOS corrija el suyo. Un flag sigue vigente
 * solo si su producto volvió a dar una baja > 30% en la corrida actual, que es
 * lo que indica `bloqueadosAhora`. Los productos borrados nunca están en el set,
 * así que caen en aResolver, que es lo que queremos.
 *
 * El `id` del documento es el fallback de `productId` porque el sync escribe el
 * flag con `.doc(fp.id)`: los dos coinciden, pero los flags viejos podrían no
 * tener el campo.
 */
export function planReconciliacionFlags(
  flags: { id: string; productId?: string }[],
  bloqueadosAhora: Set<string>
): { aResolver: string[]; vigentes: string[] } {
  const aResolver: string[] = [];
  const vigentes: string[] = [];
  for (const f of flags) {
    const productId = String(f.productId || f.id);
    if (bloqueadosAhora.has(productId)) vigentes.push(f.id);
    else aResolver.push(f.id);
  }
  return { aResolver, vigentes };
}

/** Un producto con barcode válido que StarPOS no conoce. */
export interface BarcodeNoEncontrado {
  name: string;
  barcode: string;
  price: number;
}

export interface SyncPricesResult {
  success: boolean;
  totalFetched: number;
  updatedCount: number;
  skippedCount: number;
  logs: string[];
  noMatchNames?: string[];
  /** Productos con barcode válido ausente del catálogo de StarPOS: no se tocan. */
  barcodeNoEncontrado?: BarcodeNoEncontrado[];
  /**
   * Solo en dryRun: de los anteriores, cuántos habrían matcheado por
   * nombre/override con la lógica vieja. Mide qué deja de actualizarse.
   */
  habriaMatcheadoPorNombre?: number;
  /** Flags de priceFlagged que dejaron de estar vigentes y se marcaron revisados solos. */
  flagsAutoResueltos?: number;
  /** Flags que siguen vigentes después de la reconciliación. */
  flagsVigentes?: number;
}

export async function pullPricesFromStarPOS(
  opts: { dryRun?: boolean } = {}
): Promise<SyncPricesResult> {
  const dryRun = opts.dryRun === true;
  const result: SyncPricesResult = {
    success: false,
    totalFetched: 0,
    updatedCount: 0,
    skippedCount: 0,
    logs: [],
    barcodeNoEncontrado: []
  };

  const adminDb = getAdminDb();

  try {
    result.logs.push(
      dryRun
        ? "PRUEBA EN SECO de la sincronización de precios (no escribe nada)..."
        : "Iniciando sincronización de precios desde StarPOS..."
    );

    await authenticateStarPOS();
    result.logs.push("🔑 Conexión exitosa con la API de StarPOS.");

    // Traer productos de StarPOS (timeout largo: 11k+ productos)
    result.logs.push("Consultando GET /v1/Products...");
    const response = await authenticatedFetch('/v1/Products', {}, 180000);

    if (!response.ok) {
      throw new Error(`Fallo al consultar productos (Status: ${response.status})`);
    }

    const data = await safeJsonParse<unknown>(response, '/v1/Products');

    // La API puede devolver un array directo o un objeto con payload/data/Products
    let starposProducts: StarPOSProduct[];
    if (Array.isArray(data)) {
      starposProducts = data;
    } else if (data && typeof data === 'object') {
      const d = data as Record<string, unknown>;
      const candidates = d.Products || d.products || d.payload || d.data || d.items;
      starposProducts = Array.isArray(candidates) ? candidates as StarPOSProduct[] : [];
    } else {
      starposProducts = [];
    }

    result.logs.push(`Recuperados ${starposProducts.length} productos totales de StarPOS.`);

    if (starposProducts.length === 0) {
      result.logs.push("⚠️ No se recibieron productos. Verificá que GET /v1/Products esté habilitado.");
      return result;
    }

    // Filtrar productos con precio válido. La API de StarPOS no manda in_stock (verificado dic 2026).
    const validProducts = starposProducts.filter(sp => sp && sp.name);
    result.logs.push(`📦 ${validProducts.length} productos con nombre (de ${starposProducts.length} totales).`);
    result.totalFetched = validProducts.length;

    // Construir lista StarPOS con nombre y precio.
    // La API de StarPOS SÍ expone barcodes en el campo "code" de cada producto.
    // Matching: 1° barcode (exacto), 2° override manual, 3° fuzzy name.
    // normalizeName y GENERIC_WORDS extraídos a nivel de módulo (PERF-04)

    const starposItems: { name: string; normName: string; price: number; inStock: boolean }[] = [];
    // Mapa barcode→{precio,nombre,inStock} para matching exacto por código de barras
    const barcodeMap = new Map<string, { price: number; name: string; inStock: boolean }>();
    // Mapa id de StarPOS→{precio,nombre,inStock}. Los ids de los documentos de la
    // app SON los ids de StarPOS, así que los artículos con code corto ("3", "8")
    // en vez de EAN igual se pueden cruzar. Solo se usa si el producto no tiene
    // código de barras válido.
    const idMap = new Map<string, { price: number; name: string; inStock: boolean }>();

    for (const sp of validProducts) {
      if (!sp || !sp.name) continue;

      let price: number | null = null;
      if (Array.isArray(sp.products_prices)) {
        for (const pp of sp.products_prices) {
          if (typeof pp.price_sell === 'number' && pp.price_sell > 0) {
            price = pp.price_sell;
            break;
          }
          if (typeof pp.price === 'number' && pp.price > 0 && price === null) {
            price = pp.price;
          }
        }
      }

      // Filtrar precios absurdamente bajos: en Argentina (2024+) nada del kiosco cuesta
      // menos de $500. StarPOS tiene miles de productos con precios basura.
      if (price !== null && price >= 500) {
        const inStock = sp.in_stock !== false; // siempre true: el campo no viene en la API
        starposItems.push({ name: sp.name, normName: normalizeName(sp.name), price, inStock });

        const spId = sp.id === undefined || sp.id === null ? '' : String(sp.id).trim();
        if (spId && !idMap.has(spId)) idMap.set(spId, { price, name: sp.name, inStock });

        // Indexar por barcode: campo "code" directo en la API, o products_codes[].code
        const barcode = sp.code && /^\d{8,14}$/.test(sp.code.trim()) ? sp.code.trim() : null;
        if (barcode) {
          barcodeMap.set(barcode, { price, name: sp.name, inStock });
        }
        // También revisar products_codes por si hay barcodes ahí
        if (Array.isArray(sp.products_codes)) {
          for (const pc of sp.products_codes) {
            if (pc.code && /^\d{8,14}$/.test(pc.code.trim()) && !barcodeMap.has(pc.code.trim())) {
              barcodeMap.set(pc.code.trim(), { price, name: sp.name, inStock });
            }
          }
        }
      }
    }

    result.logs.push(`${starposItems.length} productos con precio válido en StarPOS.`);
    result.logs.push(`🔢 ${barcodeMap.size} productos con barcode indexado para matching exacto.`);
    result.logs.push(`🆔 ${idMap.size} artículos indexados por id de StarPOS (para los que no tienen EAN).`);
    // DEBUG: mostrar primeros 10 nombres StarPOS normalizados

    // Mapa de keywords de marca: app name keyword → posibles keywords en StarPOS
    const brandAliases: Record<string, string[]> = {
      'cocacola': ['coca cola', 'coca', 'cocacola'],
      'coca': ['coca cola', 'coca', 'cocacola'],
      'pepsi': ['pepsi'],
      'sprite': ['sprite'],
      'seven': ['seven up', '7up', 'seven'],
      'villavicencio': ['villavicencio', 'villa'],
      'cepita': ['cepita'],
      'monster': ['monster'],
      'gatorade': ['gatorade'],
      'rogel': ['rogel', 'alfajor rogel'],
      'sugus': ['sugus'],
      'mentitas': ['mentitas', 'menta'],
      'gomitas': ['gomitas', 'gomita'],
      'lays': ['lays', 'lay'],
      'cheetos': ['cheetos', 'cheeto'],
      'oreo': ['oreo'],
      'pepito': ['pepito'],
      'criollitas': ['criollitas', 'criollita'],
      'milka': ['milka'],
      'toblerone': ['toblerone'],
      'serenisima': ['serenisima', 'la serenisima'],
      'yogur': ['yogur', 'yogurt'],
      'ser': ['ser'],
      'manteca': ['manteca'],
      'paulina': ['paulina', 'la paulina'],
      'jamon': ['jamon'],
      'salame': ['salame', 'salami'],
      'paleta': ['paleta'],
      'queso': ['queso'],
      'fideos': ['fideos', 'fideo'],
      'matarazzo': ['matarazzo'],
      'arroz': ['arroz'],
      'gallo': ['gallo'],
      'yerba': ['yerba'],
      'taraguii': ['taraguii', 'taragui'],
      'aceite': ['aceite'],
      'natura': ['natura'],
      'pure': ['pure'],
      'tomates': ['tomate', 'tomates'],
      'arcor': ['arcor'],
      'mayonesa': ['mayonesa', 'mayone'],
      'hellmanns': ['hellmanns', 'hellmann'],
      'azucar': ['azucar'],
      'ledesma': ['ledesma'],
      'harina': ['harina'],
      'blancaflor': ['blancaflor'],
      'atun': ['atun'],
      'gomes': ['gomes'],
      'bimbo': ['bimbo'],
      'medialunas': ['medialuna', 'medialunas'],
      'fernet': ['fernet'],
      'branca': ['branca'],
    };

    // GENERIC_WORDS extraído a nivel de módulo (PERF-04)

    // Pre-computar datos de StarPOS para evitar re-calcular en cada iteración
    const exactMap = new Map<string, { price: number; name: string; inStock: boolean }>();
    // Índice invertido: palabra → índices de starposItems que la contienen
    const wordIndex = new Map<string, number[]>();
    // Pre-computar spWords para cada item
    const precomputedSpWords: string[][] = [];

    for (let i = 0; i < starposItems.length; i++) {
      const sp = starposItems[i];
      exactMap.set(sp.normName, { price: sp.price, name: sp.name, inStock: sp.inStock });
      const spWords = sp.normName.split(' ').filter(w => w.length > 1 && !GENERIC_WORDS.has(w));
      precomputedSpWords.push(spWords);
      // Indexar cada palabra
      for (const w of spWords) {
        if (!wordIndex.has(w)) wordIndex.set(w, []);
        wordIndex.get(w)!.push(i);
      }
    }

    result.logs.push(`Índice construido: ${exactMap.size} nombres, ${wordIndex.size} palabras únicas.`);

    // Función de fuzzy match optimizada
    function findBestMatch(appName: string): { price: number; spName: string; inStock: boolean } | null {
      const norm = normalizeName(appName);

      // 1. Exact match (O(1) con Map)
      const exact = exactMap.get(norm);
      if (exact) return { price: exact.price, spName: exact.name, inStock: exact.inStock };

      const appWords = norm.split(' ').filter(w => w.length > 1 && !GENERIC_WORDS.has(w));
      if (appWords.length === 0) return null;

      // 2. Recopilar candidatos usando el índice invertido (solo items que comparten al menos una palabra)
      const candidateSet = new Set<number>();
      for (const w of appWords) {
        const indices = wordIndex.get(w);
        if (indices) for (const idx of indices) candidateSet.add(idx);
        // También buscar por aliases
        const aliases = brandAliases[w];
        if (aliases) {
          for (const alias of aliases) {
            const aliasWords = alias.split(' ');
            for (const aw of aliasWords) {
              const ai = wordIndex.get(aw);
              if (ai) for (const idx of ai) candidateSet.add(idx);
            }
          }
        }
      }

      // Si no hay candidatos por índice, contención como fallback (más rápido que full scan)
      if (candidateSet.size === 0) {
        // Contención como fallback — pero solo si el nombre tiene al menos 2 palabras
        // para evitar matches espurios como "pan" → "PAN LACTAL" o "sal" → "SALSA"
        const wordCount = norm.split(/\s+/).filter(w => w.length > 1).length;
        if (norm.length <= 15 && wordCount >= 2) {
          const contained = starposItems.find(sp => sp.normName.includes(norm) || norm.includes(sp.normName));
          if (contained) return { price: contained.price, spName: contained.name, inStock: contained.inStock };
        }
        return null;
      }

      // 3. Scoring solo sobre candidatos
      let bestScore = 0;
      let bestMatch: { price: number; spName: string; inStock: boolean } | null = null;
      let bestCount = 0;

      for (const idx of candidateSet) {
        const sp = starposItems[idx];
        let score = 0;
        for (const w of appWords) {
          if (sp.normName.includes(w)) {
            score += w.length;
          }
          const aliases = brandAliases[w];
          if (aliases) {
            for (const alias of aliases) {
              if (sp.normName.includes(alias)) { score += alias.length; break; }
            }
          }
        }
        for (const sw of precomputedSpWords[idx]) {
          if (norm.includes(sw)) score += sw.length;
        }

        if (score > bestScore) {
          bestScore = score;
          bestMatch = { price: sp.price, spName: sp.name, inStock: sp.inStock };
          bestCount = 1;
        } else if (score === bestScore && score > 0) {
          bestCount++;
        }
      }

      // Verificar que el score sea significativo (al menos 50% de las palabras de la app matchean)
      const maxPossible = appWords.reduce((s, w) => s + w.length, 0);
      const minScore = Math.max(6, Math.floor(maxPossible * 0.5));

      // Verificar tamaño: si la app tiene un tamaño, el match debe tenerlo también
      const appSize = norm.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|lts|lt|g|gr|grs|kg)/);
      if (bestMatch && bestScore >= minScore && bestCount === 1) {
        // Verificar que no sea un match espurio: al menos 2 palabras de la app deben estar en el match
        // (Esto evita "Leche La Serenísima" → "DULCE DE LECHE" donde solo "leche" matchea)
        const matchNormFull = normalizeName(bestMatch.spName);
        const appInMatch = appWords.filter(w => matchNormFull.includes(w)).length;
        if (appInMatch < 2) return null;

        if (appSize) {
          const appSizeNorm = appSize[1].replace(',', '.') + appSize[2].replace(/^(lts|lt)$/, 'l').replace(/^(gr|grs)$/, 'g');
          const matchNorm = normalizeName(bestMatch.spName);
          const matchSize = matchNorm.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|lts|lt|g|gr|grs|kg)/);
          if (matchSize) {
            const matchSizeNorm = matchSize[1].replace(',', '.') + matchSize[2].replace(/^(lts|lt)$/, 'l').replace(/^(gr|grs)$/, 'g');
            if (appSizeNorm !== matchSizeNorm) return null; // tamaños no coinciden
          }
        }
        return bestMatch;
      }

      // 4. Desambiguar por tamaño si hay empate
      if (bestCount > 1 && bestScore >= minScore) {
        const sizeMatch = norm.match(/(\d+)\s*(ml|l|g|kg)/);
        if (sizeMatch) {
          const sizeStr = sizeMatch[1] + sizeMatch[2];
          let sizedBest: { price: number; spName: string; inStock: boolean } | null = null;
          let sizedCount = 0;
          for (const idx of candidateSet) {
            const sp = starposItems[idx];
            let score = 0;
            for (const w of appWords) {
              if (sp.normName.includes(w)) score += w.length;
              const aliases = brandAliases[w];
              if (aliases) {
                for (const alias of aliases) {
                  if (sp.normName.includes(alias)) { score += alias.length; break; }
                }
              }
            }
            for (const sw of precomputedSpWords[idx]) {
              if (norm.includes(sw)) score += sw.length;
            }
            if (score === bestScore && sp.normName.includes(sizeStr)) {
              sizedBest = { price: sp.price, spName: sp.name, inStock: sp.inStock };
              sizedCount++;
            }
          }
          if (sizedBest && sizedCount === 1) return sizedBest;
        }

        // 5. Desambiguar por cantidad de palabras de la app presentes en el match
        // El candidato con más palabras de la app es más probable que sea correcto
        let bestWordOverlap = 0;
        let overlapBest: { price: number; spName: string; inStock: boolean } | null = null;
        let overlapCount = 0;
        for (const idx of candidateSet) {
          const sp = starposItems[idx];
          let score = 0;
          for (const w of appWords) {
            if (sp.normName.includes(w)) score += w.length;
            const aliases = brandAliases[w];
            if (aliases) {
              for (const alias of aliases) {
                if (sp.normName.includes(alias)) { score += alias.length; break; }
              }
            }
          }
          for (const sw of precomputedSpWords[idx]) {
            if (norm.includes(sw)) score += sw.length;
          }
          if (score !== bestScore) continue;

          // Contar cuántas palabras de la app están en este candidato
          const spNorm = sp.normName;
          const wordOverlap = appWords.filter(w => spNorm.includes(w)).length;
          if (wordOverlap > bestWordOverlap) {
            bestWordOverlap = wordOverlap;
            overlapBest = { price: sp.price, spName: sp.name, inStock: sp.inStock };
            overlapCount = 1;
          } else if (wordOverlap === bestWordOverlap) {
            overlapCount++;
          }
        }
        if (overlapBest && overlapCount === 1 && bestWordOverlap >= 2) return overlapBest;
      }

      return null;
    }

    // PERF-05: Cargar overrides y blocklist desde Firestore (con fallback a defaults)
    const { overrides: manualOverrides, blocklist: fuzzyBlocklist } = await loadMatchingConfig();
    result.logs.push(`📋 Config de matching: ${Object.keys(manualOverrides).length} overrides, ${fuzzyBlocklist.size} blockeados.`);

    // Función de override: busca en starposItems usando los patterns del mapeo manual
    function findManualOverride(appName: string): { price: number; spName: string; inStock: boolean } | null {
      const key = appName.toLowerCase();
      const patterns = manualOverrides[key];
      if (!patterns) return null;
      for (const pattern of patterns) {
        const found = starposItems.find(sp => sp.normName.includes(pattern));
        if (found) return { price: found.price, spName: found.name, inStock: found.inStock };
      }
      return null;
    }

    // Leer productos de Firestore con admin SDK (no consume cuota del cliente).
    // Fallback a DEFAULT_PRODUCTS si admin no está disponible.
    let firestoreProducts: { id: string; name: string; price: number; inStock?: boolean; barcode?: string; cat?: string; name_lower?: string; stockQty?: number; manualStockOverride?: boolean; manualPriceOverride?: boolean }[] = [];

    if (adminDb) {
      try {
        const snapshot = await adminDb.collection('products').get();
        firestoreProducts = snapshot.docs
          .map(d => {
            const data = d.data();
            return {
              id: d.id,
              name: data.name as string || '',
              price: typeof data.price === 'number' ? data.price : 0,
              inStock: typeof data.inStock === 'boolean' ? data.inStock : (typeof data.stockQty === 'number' ? data.stockQty > LOW_STOCK_THRESHOLD : false),
              barcode: typeof data.barcode === 'string' ? data.barcode.trim() : undefined,
              cat: typeof data.cat === 'string' ? data.cat : undefined,
              name_lower: typeof data.name_lower === 'string' ? data.name_lower : undefined,
              stockQty: typeof data.stockQty === 'number' ? data.stockQty : undefined,
              manualStockOverride: data.manualStockOverride === true ? true : undefined,
              manualPriceOverride: data.manualPriceOverride === true ? true : undefined
            };
          })
          .filter(p => p.name); // solo los que tienen nombre
        const withBarcode = firestoreProducts.filter(p => p.barcode).length;
        result.logs.push(`📂 Leídos ${firestoreProducts.length} productos de Firestore (admin SDK). ${withBarcode} con barcode.`);
      } catch (e: any) {
        result.logs.push(`⚠️ Error leyendo Firestore: ${e.message}. Usando DEFAULT_PRODUCTS.`);
        const { DEFAULT_PRODUCTS } = await import('../data');
        firestoreProducts = DEFAULT_PRODUCTS.map(p => ({
          id: String(p.id),
          name: p.name,
          price: p.price
        }));
      }
    } else {
      result.logs.push(`⚠️ Admin SDK no disponible. Usando DEFAULT_PRODUCTS (${53} productos).`);
      const { DEFAULT_PRODUCTS } = await import('../data');
      firestoreProducts = DEFAULT_PRODUCTS.map(p => ({
        id: String(p.id),
        name: p.name,
        price: p.price
      }));
    }

    result.logs.push(`${firestoreProducts.length} productos de la app para sincronizar.`);
    result.logs.push(`Nombres (5): ${firestoreProducts.slice(0, 5).map(f => `"${normalizeName(f.name)}"`).join(', ')}`);

    // Actualizar precios matcheando por nombre normalizado
    let updatedCount = 0;
    let skippedCount = 0;
    let noMatchCount = 0;
    let samePrice = 0;
    let priceDropCount = 0;
    let stockChangedCount = 0;
    let barcodeMatchCount = 0;
    let idMatchCount = 0;
    let habriaMatcheadoPorNombre = 0;
    let manualStockSkipped = 0;
    let manualPriceSkipped = 0;
    const noMatchNames: string[] = [];
    const priceDropNames: string[] = [];
    // Ids que HOY tienen una baja > 30% contra StarPOS. Todo lo que esté en
    // priceFlagged y no esté acá dejó de estar vigente: se marca revisado solo.
    const bloqueadosAhora = new Set<string>();
    const updatePromises: Promise<void>[] = [];

    for (const fp of firestoreProducts) {
      if (!fp.name) {
        noMatchCount++;
        continue;
      }

      // Orden de matching:
      //   - Con barcode válido → SOLO barcode exacto. Si StarPOS no lo conoce,
      //     no adivinamos por nombre: un fuzzy sobre un producto que ya tiene
      //     código de barras pisa el precio con el de otro artículo.
      //   - Sin barcode → override manual, luego fuzzy.
      let match: { price: number; spName: string; inStock: boolean } | null = null;
      const fuente = decidirFuentePrecio(fp.barcode, b => barcodeMap.has(b), idMap.has(String(fp.id || '')));

      if (fuente === 'barcode') {
        // 1. Barcode match (100% confiable, sin ambigüedad)
        const bm = barcodeMap.get(fp.barcode!.trim())!;
        match = { price: bm.price, spName: bm.name, inStock: bm.inStock };
        barcodeMatchCount++;
      } else if (fuente === 'id-starpos') {
        // 1 bis. Sin código, pero el id del doc es el id del artículo en StarPOS.
        const im = idMap.get(String(fp.id))!;
        match = { price: im.price, spName: im.name, inStock: im.inStock };
        idMatchCount++;
      } else if (fuente === 'barcode-no-encontrado') {
        // 2. Tiene barcode pero StarPOS no lo tiene: se reporta y no se toca.
        result.barcodeNoEncontrado!.push({ name: fp.name, barcode: fp.barcode!, price: fp.price });
        if (dryRun) {
          // Diagnóstico: ¿qué habría hecho la lógica vieja con este producto?
          const habria = findManualOverride(fp.name)
            || (fuzzyBlocklist.has(fp.name.toLowerCase()) ? null : findBestMatch(fp.name));
          if (habria) habriaMatcheadoPorNombre++;
        }
        skippedCount++;
        continue;
      } else {
        // 3. Sin barcode: override manual, luego fuzzy por nombre.
        const manualMatch = findManualOverride(fp.name);
        match = manualMatch || (fuzzyBlocklist.has(fp.name.toLowerCase()) ? null : findBestMatch(fp.name));
      }
      if (!match) {
        noMatchCount++;
        noMatchNames.push(fp.name);
        continue;
      }
      const starposPrice = match.price;

      // Si el precio no cambió, verificar si cambió el stock
      if (Math.abs(starposPrice - fp.price) < 0.01) {
        samePrice++;
        // Aunque el precio sea igual, si el stock cambió hay que actualizar
        // IMPORTANTE: respetar manualStockOverride — si el admin forzó el stock, no tocar
        // Stock = StarPOS + umbral local, gana el más restrictivo: ocultamos si
        // CUALQUIERA de las dos fuentes dice que queda poco. OJO: verificado con un
        // volcado de /v1/Products (dic 2026): la API de StarPOS NO manda in_stock
        // ni ninguna cantidad, así que match.inStock es siempre true y en la práctica
        // manda el conteo local (stockQty) que mantienen los tickets.
        const hasManualOverrideSamePrice = fp.manualStockOverride === true;
        const currentInStock = typeof fp.inStock === 'boolean' ? fp.inStock : false;
        const localQtySamePrice = typeof (fp as any).stockQty === 'number' ? (fp as any).stockQty : null;
        const resolvedInStock = resolverInStockDesdePrecios(match.inStock, localQtySamePrice);
        if (hasManualOverrideSamePrice) {
          // Admin forzó el stock manualmente — no tocar aunque StarPOS diga distinto
          manualStockSkipped++;
          skippedCount++;
          continue;
        }
        // resolvedInStock === null: sin dato de stock, no se toca inStock.
        const cambiaInStock = resolvedInStock !== null && resolvedInStock !== currentInStock;
        const faltaCat = !fp.cat;
        const faltaNameLower = !fp.name_lower && !!fp.name;
        if (cambiaInStock || faltaCat || faltaNameLower) {
          const stockData: Record<string, any> = {};
          if (cambiaInStock) stockData.inStock = resolvedInStock;
          if (!fp.cat) {
            const guessed = guessCategoryFromName(fp.name);
            if (guessed) stockData.cat = guessed;
          }
          if (!fp.name_lower && fp.name) {
            stockData.name_lower = fp.name.trim().toLowerCase();
          }
          if (!dryRun) {
            const stockUpdateFn = adminDb
              ? adminDb.collection('products').doc(fp.id).set(stockData, { merge: true })
              : setDoc(doc(db, 'products', fp.id), stockData, { merge: true });
            updatePromises.push(stockUpdateFn.then(() => {}));
          }
          if (cambiaInStock) {
            stockChangedCount++;
            if (stockChangedCount <= 10) {
              result.logs.push(`   📦 "${fp.name}": stock ${currentInStock ? '✅→❌' : '❌→✅'}`);
            }
          }
        }
        skippedCount++;
        continue;
      }

      // PROTECCIÓN: si StarPOS tiene un precio MUCHO menor al actual (>30%), el
      // match puede ser incorrecto. Solo aplica a matches adivinados por nombre:
      // con barcode el artículo es el mismo y el precio de StarPOS manda.
      // Ver debeBloquearBaja.
      const dropPercent = fp.price > 0 ? ((fp.price - starposPrice) / fp.price) * 100 : 0;
      if (debeBloquearBaja(fuente, fp.price, starposPrice, fp.manualPriceOverride)) {
        bloqueadosAhora.add(fp.id);
        skippedCount++;
        if (priceDropNames.length < 15) {
          priceDropNames.push(`${fp.name}: $${fp.price} → $${starposPrice} (SP: ${match.spName})`);
        }
        priceDropCount++;
        // DATA-03: flaggear para revisión admin en vez de solo skipear
        if (adminDb && !dryRun) {
          const flagData = {
            productId: fp.id, productName: fp.name,
            currentPrice: fp.price, starposPrice,
            starposName: match.spName, dropPercent: Math.round(dropPercent),
            flaggedAt: new Date().toISOString(), reviewed: false,
          };
          updatePromises.push(
            adminDb.collection('priceFlagged').doc(fp.id).set(flagData, { merge: true }).then(() => {})
          );
        }
        continue;
      }

      // Actualizar precio y stock desde StarPOS — no tocar nada más (fotos, nombre, categoría)
      // Si no tiene categoría, intentar asignarla automáticamente por nombre
      // Usar set+merge en vez de update para no fallar si el doc no existe aún
      // Stock = StarPOS + umbral local, gana el más restrictivo: ocultamos si
      // CUALQUIERA de las dos fuentes dice que queda poco. OJO: verificado con un
      // volcado de /v1/Products (dic 2026): la API de StarPOS NO manda in_stock
      // ni ninguna cantidad, así que match.inStock es siempre true y en la práctica
      // manda el conteo local (stockQty) que mantienen los tickets.
      // Respetar overrides manuales del admin
      const hasManualOverride = fp.manualStockOverride === true;
      const hasManualPriceOverride = fp.manualPriceOverride === true;
      const localQty = typeof (fp as any).stockQty === 'number' ? (fp as any).stockQty : null;
      const resolvedStock = resolverInStockDesdePrecios(match.inStock, localQty);

      // Si el admin fijó el precio manualmente, no sobreescribir
      if (hasManualPriceOverride) {
        manualPriceSkipped++;
        skippedCount++;
        if (manualPriceSkipped <= 5) {
          result.logs.push(`   ⏭️ "${fp.name}": precio manual fijado ($${fp.price}), no se sobreescribe con StarPOS ($${starposPrice})`);
        }
        continue;
      }

      const updateData: Record<string, any> = { price: starposPrice };
      if (hasManualOverride) {
        // Admin forzó el stock manualmente — NUNCA tocar inStock ni limpiar el override.
        // El admin decide cuándo reactivar un producto desde el panel.
      } else if (resolvedStock !== null) {
        // null = no hay stockQty cargado: el sync de precios no opina del stock.
        updateData.inStock = resolvedStock;
      }
      if (!fp.cat) {
        const guessed = guessCategoryFromName(fp.name);
        if (guessed) updateData.cat = guessed;
      }
      if (!fp.name_lower && fp.name) {
        updateData.name_lower = fp.name.trim().toLowerCase();
      }
      if (!dryRun) {
        const updateFn = adminDb
          ? adminDb.collection('products').doc(fp.id).set(updateData, { merge: true })
          : setDoc(doc(db, 'products', fp.id), updateData, { merge: true });
        updatePromises.push(updateFn.then(() => {}));
      }

      updatedCount++;
      if (updatedCount <= 20) {
        result.logs.push(`   -> "${fp.name}" ↔ "${match.spName}": $${fp.price} → $${starposPrice}`);
      }
    }

    if (updatedCount > 20) {
      result.logs.push(`   ... y ${updatedCount - 20} productos más.`);
    }

    // Ejecutar todas las actualizaciones en paralelo (batches de 50)
    for (let i = 0; i < updatePromises.length; i += 50) {
      await Promise.all(updatePromises.slice(i, i + 50));
    }

    result.updatedCount = updatedCount;
    result.skippedCount = skippedCount;
    result.success = true;
    result.logs.push(`📊 Matching: ${barcodeMatchCount} por barcode, ${idMatchCount} por id de StarPOS, ${samePrice + updatedCount - barcodeMatchCount - idMatchCount} por nombre fuzzy, ${noMatchCount} sin match.`);
    if (noMatchNames.length > 0) {
      result.logs.push(`   Sin match (primeros ${noMatchNames.length}): ${noMatchNames.join(', ')}`);
    }
    if (priceDropCount > 0) {
      result.logs.push(`⚠️ ${priceDropCount} productos con precio StarPOS MENOR al actual (posible match incorrecto, no actualizados):`);
      priceDropNames.forEach(n => result.logs.push(`   ⛔ ${n}`));
    }

    if (stockChangedCount > 0) {
      result.logs.push(`📦 Stock actualizado en ${stockChangedCount} productos (precio igual pero stock cambió).`);
    }
    if (manualStockSkipped > 0) {
      result.logs.push(`🔒 ${manualStockSkipped} productos con stock manual protegido (no sobreescritos por sync).`);
    }
    if (manualPriceSkipped > 0) {
      result.logs.push(`🔒 ${manualPriceSkipped} productos con precio manual protegido (no sobreescritos por sync).`);
    }
    result.logs.push(`🎉 Sincronización finalizada. Precios actualizados: ${updatedCount}, precio igual: ${samePrice}, stock cambió: ${stockChangedCount}, sin match: ${noMatchCount}, precio bajó (bloqueados): ${priceDropCount}, match por barcode: ${barcodeMatchCount}, match por id: ${idMatchCount}, stock manual protegido: ${manualStockSkipped}, precio manual protegido: ${manualPriceSkipped}.`);
    result.noMatchNames = noMatchNames;

    const sinEncontrar = result.barcodeNoEncontrado!.length;
    if (sinEncontrar > 0) {
      result.logs.push(`🔎 ${sinEncontrar} productos tienen código de barras pero StarPOS no lo conoce: no se tocan (antes se adivinaba el precio por nombre).`);
    }
    if (dryRun) {
      result.habriaMatcheadoPorNombre = habriaMatcheadoPorNombre;
      result.logs.push(`   De esos ${sinEncontrar}, ${habriaMatcheadoPorNombre} habrían matcheado por nombre/override con la lógica vieja.`);
      result.logs.push('--- PRUEBA EN SECO: no se escribió nada. ---');
    }

    // Reconciliar priceFlagged: la colección es un log que se acumula desde que
    // se creó y nunca se limpiaba, así que la pantalla de "Precios bloqueados"
    // terminaba mostrando casos que ya se habían resuelto solos (el precio de la
    // app subió, o StarPOS corrigió el suyo). Acá marcamos revisado todo flag que
    // ya no corresponda a un bloqueo vigente.
    //
    // El criterio es exactamente el mismo que dispara el flag: un producto está
    // vigente solo si entró en bloqueadosAhora en ESTA corrida. Los productos
    // borrados nunca están en el set, así que también se resuelven.
    //
    // GUARDA: si el matching no funcionó (StarPOS caído, payload raro), el set
    // queda vacío y resolveríamos todo por error. Por eso exigimos que la corrida
    // haya matcheado algo antes de tocar un solo flag.
    const matchingConfiable = barcodeMap.size > 0 && firestoreProducts.length > 0
      && (barcodeMatchCount + idMatchCount + samePrice + updatedCount) > 0;

    if (adminDb && !dryRun && matchingConfiable) {
      try {
        const flagSnap = await adminDb.collection('priceFlagged').where('reviewed', '==', false).get();
        const porId = new Map(flagSnap.docs.map(d => [d.id, d]));
        const { aResolver, vigentes } = planReconciliacionFlags(
          flagSnap.docs.map(d => ({ id: d.id, productId: (d.data() as any)?.productId })),
          bloqueadosAhora
        );

        for (let i = 0; i < aResolver.length; i += 400) {
          const batch = adminDb.batch();
          for (const flagId of aResolver.slice(i, i + 400)) {
            batch.set(porId.get(flagId)!.ref, {
              reviewed: true,
              decision: 'auto_resuelto',
              reviewedAt: new Date().toISOString(),
            }, { merge: true });
          }
          await batch.commit();
        }

        result.flagsAutoResueltos = aResolver.length;
        result.flagsVigentes = vigentes.length;
        if (aResolver.length > 0) {
          result.logs.push(`🧹 Precios bloqueados: ${aResolver.length} flags ya no estaban vigentes y se marcaron revisados. Quedan ${result.flagsVigentes} para revisar.`);
        } else {
          result.logs.push(`🧹 Precios bloqueados: los ${flagSnap.size} flags pendientes siguen vigentes.`);
        }
      } catch (e: any) {
        result.logs.push(`⚠️ No se pudo reconciliar priceFlagged: ${e.message}`);
      }
    } else if (adminDb && !dryRun) {
      result.logs.push('⚠️ No se reconcilió priceFlagged: el matching de esta corrida no es confiable.');
    }

    // Guardar timestamp de última sincronización exitosa para alertas en frontend
    if (adminDb && !dryRun && updatedCount + samePrice + stockChangedCount > 0) {
      try {
        await adminDb.collection('settings').doc('starpos_sync_state').set({
          lastSyncSuccess: new Date().toISOString(),
          lastSyncUpdated: updatedCount,
          lastSyncStockChanged: stockChangedCount,
          lastSyncTotal: firestoreProducts.length,
        }, { merge: true });
      } catch (e: any) {
        result.logs.push(`⚠️ No se pudo guardar lastSyncSuccess: ${e.message}`);
      }
    }
  } catch (error: unknown) {
    result.success = false;
    const msg = error instanceof Error ? error.message : String(error);
    result.logs.push(`❌ Error en sincronización de precios: ${msg}`);
    console.error("pullPricesFromStarPOS Error:", error);
  }

  return result;
}

/**
 * Popula el campo "barcode" en productos Firestore cruzando con StarPOS.
 * Para cada producto Firestore que NO tiene barcode, busca match en StarPOS
 * por nombre y si el producto StarPOS tiene EAN en "code", lo escribe.
 * One-shot para bootstrappear barcodes; después los syncs matchean por barcode.
 */
export async function populateBarcodes(externalProducts?: StarPOSProduct[]): Promise<{ success: boolean; populated: number; alreadyHad: number; noMatch: number; logs: string[] }> {
  const logs: string[] = [];
  const adminDb = getAdminDb();

  if (!adminDb) {
    return { success: false, populated: 0, alreadyHad: 0, noMatch: 0, logs: ['❌ Admin SDK no disponible'] };
  }

  try {
    let starposProducts: StarPOSProduct[];

    if (externalProducts && externalProducts.length > 0) {
      starposProducts = externalProducts;
      logs.push(`Usando ${starposProducts.length} productos recibidos externamente.`);
    } else {
      logs.push('Autenticando con StarPOS...');
      await authenticateStarPOS();

      logs.push('Consultando productos StarPOS...');
      const response = await authenticatedFetch('/v1/Products', {}, 180000);
      if (!response.ok) throw new Error(`StarPOS Products failed: ${response.status}`);

      const data = await safeJsonParse<unknown>(response, '/v1/Products');
      if (Array.isArray(data)) {
        starposProducts = data;
      } else if (data && typeof data === 'object') {
        const d = data as Record<string, unknown>;
        const candidates = d.Products || d.products || d.payload || d.data || d.items;
        starposProducts = Array.isArray(candidates) ? candidates as StarPOSProduct[] : [];
      } else {
        starposProducts = [];
      }
    }

    logs.push(`${starposProducts.length} productos StarPOS recibidos.`);

    // Construir mapa nombre normalizado → barcode (solo con precio válido)
    // normalizeName extraído a nivel de módulo (PERF-04)
    const spNormToBarcode = new Map<string, string>();

    for (const sp of starposProducts) {
      if (!sp || !sp.name) continue;
      const barcode = sp.code && /^\d{8,14}$/.test(sp.code.trim()) ? sp.code.trim() : null;
      if (!barcode) continue;

      let price: number | null = null;
      if (Array.isArray(sp.products_prices)) {
        for (const pp of sp.products_prices) {
          if (typeof pp.price_sell === 'number' && pp.price_sell > 0) { price = pp.price_sell; break; }
          if (typeof pp.price === 'number' && pp.price > 0 && price === null) price = pp.price;
        }
      }
      if (price === null || price < 500) continue;

      spNormToBarcode.set(normalizeName(sp.name), barcode);
    }

    logs.push(`${spNormToBarcode.size} productos StarPOS con barcode y precio válido.`);

    // Leer Firestore
    const snapshot = await adminDb.collection('products').get();
    const firestoreProducts = snapshot.docs.map(d => {
      const dd = d.data();
      return {
        id: d.id,
        name: dd.name as string || '',
        barcode: typeof dd.barcode === 'string' ? dd.barcode.trim() : ''
      };
    }).filter(p => p.name);

    logs.push(`${firestoreProducts.length} productos en Firestore.`);

    let populated = 0;
    let alreadyHad = 0;
    let noMatch = 0;
    const updatePromises: Promise<void>[] = [];

    for (const fp of firestoreProducts) {
      if (fp.barcode) {
        alreadyHad++;
        continue;
      }

      // Buscar match por nombre normalizado (exact primero, fuzzy después)
      const norm = normalizeName(fp.name);
      let matchedBarcode: string | null = null;

      if (spNormToBarcode.has(norm)) {
        matchedBarcode = spNormToBarcode.get(norm)!;
      } else {
        // Fuzzy: buscar el nombre StarPOS que mejor matchee
        let bestScore = 0;
        let bestBarcode: string | null = null;
        let bestCount = 0;
        const appWords = norm.split(' ').filter(w => w.length > 2);

        for (const [spNorm, bc] of spNormToBarcode) {
          let score = 0;
          for (const w of appWords) {
            if (spNorm.includes(w)) score += w.length;
          }
          const spWords = spNorm.split(' ').filter(w => w.length > 2);
          for (const w of spWords) {
            if (norm.includes(w)) score += w.length;
          }
          if (score > bestScore) {
            bestScore = score;
            bestBarcode = bc;
            bestCount = 1;
          } else if (score === bestScore && score > 0) {
            bestCount++;
          }
        }

        const maxPossible = appWords.reduce((s, w) => s + w.length, 0);
        // Solo asignar si: score es significativo Y no hay empate (evitar asignar barcode incorrecto)
        if (bestBarcode && bestScore >= Math.max(6, maxPossible * 0.5) && bestCount === 1) {
          matchedBarcode = bestBarcode;
        }
      }

      if (!matchedBarcode) {
        noMatch++;
        if (noMatch <= 15) logs.push(`   ❌ Sin match: "${fp.name}"`);
        continue;
      }

      updatePromises.push(
        adminDb.collection('products').doc(fp.id).set({ barcode: matchedBarcode }, { merge: true }).then(() => {})
      );
      populated++;
      if (populated <= 30) {
        logs.push(`   ✅ "${fp.name}" → barcode ${matchedBarcode}`);
      }
    }

    // Batch de 50
    for (let i = 0; i < updatePromises.length; i += 50) {
      await Promise.all(updatePromises.slice(i, i + 50));
    }

    if (populated > 30) logs.push(`   ... y ${populated - 30} más.`);
    logs.push(`🎉 Barcode populate: ${populated} nuevos, ${alreadyHad} ya tenían, ${noMatch} sin match StarPOS.`);

    return { success: true, populated, alreadyHad, noMatch, logs };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    logs.push(`❌ Error: ${msg}`);
    return { success: false, populated: 0, alreadyHad: 0, noMatch: 0, logs };
  }
}
