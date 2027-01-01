const DEFAULT_CLIENT_ID = '484973380597-2ava9io0f4mf34fplkfin6j29uplh6uf.apps.googleusercontent.com';
const encoder = new TextEncoder();
let googleKeysCache;
let googleKeysExpiry = 0;
const oidcKeysCache = new Map();
const loginAttempts = new Map();
let adminSchemaReady = false;
let adminSessionSchemaPromise;
let adminStaffSchemaPromise;
let orderOwnersSchemaPromise;
let imageImportSchemaPromise;
let cachedSessionSecret;

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  try {
    if (route === 'GET /api/config') {
      return json({ store: storeConfig(env), currency: 'COP', paymentReady: Boolean(env.MP_ACCESS_TOKEN), mode: env.MP_ACCESS_TOKEN ? 'real' : 'demo' });
    }
    if (route === 'GET /api/catalog') return catalogResponse(env.DB, url, env);

    if (route === 'GET /api/auth/google/config') return json({ clientId: env.GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID });
    if (route === 'GET /api/auth/providers') return json({ google: env.GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID, apple: env.APPLE_CLIENT_ID || '', microsoft: env.MICROSOFT_CLIENT_ID || '' });
    if (route === 'GET /api/auth/google/csrf') {
      const csrf = crypto.randomUUID();
      return json({ csrf }, 200, { 'Set-Cookie': cookie('google_csrf', csrf, request, 600) });
    }
    if (route === 'POST /api/auth/google') return googleLogin(request, env);
    if (route === 'POST /api/auth/register') return accountAuth(request, env, 'register');
    if (route === 'POST /api/auth/login') return accountAuth(request, env, 'login');
    if (route === 'POST /api/auth/oidc') return providerLogin(request, env);
    if (route === 'GET /api/auth/me') return json({ user: await verifyUserSession(request, env) });
    if (route === 'POST /api/auth/logout') return json({ ok: true }, 200, { 'Set-Cookie': [cookie('account_session', '', request, 0, true), cookie('google_session', '', request, 0, true)] });

    if (route === 'GET /api/admin/session') {
      const claims = await activeAdminClaims(request, env, true);
      const authenticated = Boolean(claims);
      return json({ authenticated, csrf: authenticated ? getCookie(request, 'admin_csrf') : '', actor: authenticated ? claims.actor : '', role: authenticated ? (claims.role || 'owner') : '', setupRequired: authenticated ? false : await adminSetupRequired(env) });
    }
    if (route === 'POST /api/admin/login') return adminLogin(request, env);
    if (route === 'POST /api/admin/setup') return adminSetup(request, env);
    if (route === 'POST /api/admin/logout') {
      const session = await verifySignedToken(getCookie(request, 'admin_session'), env);
      if (session?.admin) {
        await revokeAdminSession(env.DB, session.sid, 'Cierre de sesión');
        await writeAdminAudit(env.DB, { event: 'logout', actor: session.actor || 'Administrador', ip: adminRequestIp(request), detail: 'Cierre de sesión', userAgent: request.headers.get('user-agent') || '' });
      }
      return json({ ok: true }, 200, { 'Set-Cookie': [cookie('admin_session', '', request, 0, true), cookie('admin_csrf', '', request, 0)] });
    }
    if (url.pathname.startsWith('/api/admin/')) {
      const response = await adminApi(request, url, env);
      if (request.method !== 'GET' && response.ok && url.pathname !== '/api/admin/audit/command' && url.pathname !== '/api/admin/source/save' && !url.pathname.startsWith('/api/admin/users')) {
        const session = await verifySignedToken(getCookie(request, 'admin_session'), env);
        if (session?.admin) await writeAdminAudit(env.DB, { event: 'acción', actor: session.actor || 'Administrador', ip: adminRequestIp(request), detail: (request.method + ' ' + url.pathname).slice(0, 180), userAgent: request.headers.get('user-agent') || '' });
      }
      return response;
    }

    if (route === 'POST /api/checkout') return checkout(request, env);
    if (route === 'POST /api/payment-proof/auth') return paymentProofAuth(request, env);
    if (route === 'POST /api/payment-proof/attach') return attachPaymentProof(request, env);
    if (route === 'POST /api/webhook') return webhook(request, url, env);
    if (route === 'POST /api/lead') return saveLead(request, env);
    if (route === 'GET /api/my-orders') return listMyOrders(request, env);
    if (route === 'POST /api/my-orders/claim') return claimLegacyOrders(request, env);
    if (route === 'POST /api/my-orders/cancel') return cancelMyOrder(request, env);
    if (route === 'POST /api/order/lookup') return lookupOrder(request, env);
    if (route === 'GET /api/order') return getOrder(request, url, env);
    return json({ error: 'Ruta no encontrada' }, 404);
  } catch (error) {
    console.error('Pages API:', error);
    let adminDebug = {};
    try {
      const claims = await verifySignedToken(getCookie(request, 'admin_session'), env);
      if (claims?.admin === true) adminDebug = { detail: String(error?.message || error || 'Error desconocido').slice(0, 240), path: url.pathname };
    } catch { /* no se exponen detalles a una solicitud sin sesión válida */ }
    return json({ error: 'Error interno. Intenta de nuevo.', ...adminDebug }, 500);
  }
}

function applyCatalogDiscounts(products, rules = []) {
  const ranks = { price: 1, category: 2, subcategory: 3, product: 4 };
  const activeRules = (Array.isArray(rules) ? rules : [])
    .filter((rule) => rule && rule.active !== false && Number(rule.percent) > 0 && Number(rule.percent) <= 95)
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => (ranks[b.rule.type] || 0) - (ranks[a.rule.type] || 0) || a.index - b.index)
    .map((item) => item.rule);
  const key = (value) => normalize(String(value || ''));
  return products.map((source) => {
    const product = { ...source };
    const listedPrice = Number(product.price) || 0;
    const basePrice = Number(product.compareAt) > listedPrice ? Number(product.compareAt) : listedPrice;
    const categories = (product.categories || []).map((item) => typeof item === 'string' ? item : item?.name || '');
    const mainCategory = categories[0] || '';
    const sku = String(product.sku || '').trim().toUpperCase();
    const rule = activeRules.find((item) => {
      if (item.type === 'product') return (item.productId && item.productId === product.id) || (item.sku && String(item.sku).trim().toUpperCase() === sku);
      if (item.type === 'subcategory') return key(item.category) === key(mainCategory) && key(item.subcategory) === key(product.brand);
      if (item.type === 'category') return categories.some((name) => key(name) === key(item.category));
      if (item.type === 'price') {
        const min = Math.max(0, Number(item.minPrice) || 0);
        const max = Number(item.maxPrice) || 0;
        return basePrice >= min && (!max || basePrice <= max);
      }
      return false;
    });
    if (!rule || basePrice <= 1) return product;
    const hasManualPriceDiscount = Number(product.compareAt) > listedPrice;
    if (hasManualPriceDiscount && rule.type !== 'product') return product;
    const rawPrice = basePrice * (1 - Number(rule.percent) / 100);
    let discounted = Math.round(rawPrice / 100) * 100;
    if (discounted >= basePrice) discounted = Math.max(1, basePrice - 1);
    discounted = Math.max(1, discounted);
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const hasCredit = variants.some((variant) => /cr[eé]dito/i.test(String(variant.label || '')));
    let cashIndex = variants.findIndex((variant) => /contado|precio único|precio unico/i.test(String(variant.label || '')));
    if (cashIndex < 0 && !hasCredit && variants.length) cashIndex = 0;
    if (cashIndex >= 0) product.variants = variants.map((variant, index) => index === cashIndex ? { ...variant, price: discounted } : variant);
    product.price = discounted;
    product.compareAt = basePrice;
    product.discount = {
      ruleId: rule.id, name: rule.name, type: rule.type, percent: Number(rule.percent),
      amount: basePrice - discounted, originalPrice: basePrice, price: discounted,
    };
    return product;
  });
}

async function catalogResponse(db, url, env) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const [meta, rows] = await Promise.all([
    db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first(),
    db.prepare('SELECT data FROM products').all(),
  ]);
  const catalog = meta?.data ? JSON.parse(meta.data) : { generatedAt: null, categories: [], counts: {} };
  const storedRules = Array.isArray(catalog.discountRules) ? catalog.discountRules : [];
  const products = applyCatalogDiscounts((rows.results || []).map((row) => normalizeAvailability(JSON.parse(row.data))), storedRules);
  catalog.counts = { ...(catalog.counts || {}), available: products.filter((product) => product.active).length };
  const q = normalize(url.searchParams.get('q') || '');
  const category = normalize(url.searchParams.get('category') || '');
  const brand = url.searchParams.get('brand') || '';
  const min = Number(url.searchParams.get('minPrice')) || 0;
  const max = Number(url.searchParams.get('maxPrice')) || Infinity;
  const onlyAvailable = url.searchParams.get('available') === '1';
  const shipping = url.searchParams.get('shipping') === '1';
  const offers = url.searchParams.get('offers') === '1';
  const sort = url.searchParams.get('sort') || 'relevancia';
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  const requestedLimit = url.searchParams.get('limit');
  const limit = requestedLimit ? Math.min(200, Math.max(1, Number(requestedLimit) || 48)) : Infinity;
  const shippingFrom = Number(env.FREE_SHIPPING_FROM ?? 300000);
  let filtered = products.filter((product) => {
    const cats = (product.categories || []).map((item) => normalize(item.name));
    const haystack = normalize(`${product.name} ${product.brand || ''} ${cats.join(' ')} ${product.description || ''}`);
    const categoryAliases = category === normalize('Celulares')
      ? ['iphone', 'celulares exhibicion', 'credito android']
      : category === normalize('Ferretería') ? ['maquinaria'] : [];
    const matchesCategory = !category || cats.some((cat) => cat === category || cat.startsWith(category)) || categoryAliases.some((alias) => cats.includes(alias));
    return matchesCategory
      && (!brand || normalize(product.brand || '') === normalize(brand) || (product.categories || []).some((item) => {
        const value = normalize(typeof item === 'string' ? item : item?.name || '');
        const wanted = normalize(brand);
        return value === wanted || value.endsWith(' > ' + wanted);
      }))
      && Number(product.price) >= min && Number(product.price) <= max
      && (!onlyAvailable || Boolean(product.available))
      && (!shipping || Number(product.price) >= shippingFrom)
      && (!offers || Number(product.compareAt) > Number(product.price))
      && (!q || q.split(/\s+/).filter(Boolean).every((term) => haystack.includes(term)));
  });
  if (sort === 'precio-asc') filtered.sort((a, b) => a.price - b.price);
  else if (sort === 'precio-desc') filtered.sort((a, b) => b.price - a.price);
  else if (sort === 'nombre') filtered.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  else if (sort === 'ventas') filtered.sort((a, b) => (b.sales || 0) - (a.sales || 0));
  else if (sort === 'novedad') filtered.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  else filtered.sort((a, b) => Number(b.available) - Number(a.available) || (b.sales || 0) - (a.sales || 0));
  const total = filtered.length;
  const publicCatalog = { ...catalog };
  delete publicCatalog.discountRules;
  return json({ ...publicCatalog, products: filtered.slice(offset, offset + limit).map((product) => publicCatalogProduct(product, env)), pagination: { total, offset, limit, hasMore: offset + limit < total } });
}

async function refreshCatalogMeta(db) {
  if (!db) return;
  const [metaRow, productRows] = await Promise.all([
    db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first(),
    db.prepare('SELECT data FROM products').all(),
  ]);
  let catalog = {};
  try { catalog = metaRow?.data ? JSON.parse(metaRow.data) : {}; } catch { catalog = {}; }

  const products = (productRows.results || []).map((row) => normalizeAvailability(JSON.parse(row.data)));
  const categories = new Map();
  for (const category of Array.isArray(catalog.categories) ? catalog.categories : []) {
    if (category?.name) categories.set(normalize(category.name), category);
  }
  for (const product of products) {
    for (const category of Array.isArray(product.categories) ? product.categories : []) {
      if (category?.name && !categories.has(normalize(category.name))) {
        categories.set(normalize(category.name), category);
      }
    }
  }

  catalog.generatedAt = new Date().toISOString();
  catalog.categories = [...categories.values()];
  catalog.counts = {
    ...(catalog.counts || {}),
    total: products.length,
    withDescription: products.filter((product) => Boolean(product.description)).length,
    withImage: products.filter((product) => Boolean(product.image)).length,
    available: products.filter((product) => product.active !== false).length,
  };
  await db.prepare("INSERT INTO catalog_meta (id, data) VALUES ('catalog', ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data")
    .bind(JSON.stringify(catalog)).run();
}

async function ensureAdminSchema(env) {
  if (adminSchemaReady || !env.DB) return;
  try { await env.DB.prepare('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0').run(); } catch { /* ya existe */ }
  try { await env.DB.prepare("ALTER TABLE users ADD COLUMN admin_role TEXT NOT NULL DEFAULT 'owner'").run(); } catch { /* ya existe */ }
  adminSchemaReady = true;
}
async function ensureAdminSessionSchema(db) {
  if (!db) throw new Error('Falta vincular la base de datos D1 (DB).');
  if (!adminSessionSchemaPromise) adminSessionSchemaPromise = (async () => {
    await db.prepare("CREATE TABLE IF NOT EXISTS admin_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'owner', ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_seen TEXT NOT NULL, revoked_at TEXT)").run();
    await db.prepare('CREATE INDEX IF NOT EXISTS admin_sessions_live_idx ON admin_sessions(revoked_at,last_seen)').run();
  })();
  try { await adminSessionSchemaPromise; } catch (error) { adminSessionSchemaPromise = null; throw error; }
}
async function ensureAdminStaffSchema(db) {
  if (!db) throw new Error('Falta vincular la base de datos D1 (DB).');
  if (!adminStaffSchemaPromise) adminStaffSchemaPromise = (async () => {
    await db.prepare("CREATE TABLE IF NOT EXISTS admin_staff_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)").run();
    await db.prepare('CREATE INDEX IF NOT EXISTS admin_staff_active_idx ON admin_staff_accounts(is_active,username)').run();
  })();
  try { await adminStaffSchemaPromise; } catch (error) { adminStaffSchemaPromise = null; throw error; }
}
async function countAdmins(env) {
  if (!env.DB) return 0;
  await ensureAdminSchema(env);
  const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM users WHERE is_admin = 1').first();
  return Number(row?.total || 0);
}
async function adminSetupRequired(env) {
  if (env.ADMIN_PASSWORD) return false;
  try { return (await countAdmins(env)) === 0; } catch { return false; }
}
async function adminSessionResponse(request, env, actor = 'Administrador', userId = '', role = 'owner') {
  const csrf = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const normalizedActor = clean(actor, 160) || 'Administrador';
  const normalizedRole = role === 'staff' ? 'staff' : 'owner';
  const createdAt = new Date().toISOString();
  if (env.DB) {
    await ensureAdminSessionSchema(env.DB);
    await env.DB.prepare('INSERT INTO admin_sessions (id,user_id,actor,role,ip,user_agent,created_at,last_seen,revoked_at) VALUES (?,?,?,?,?,?,?,?,NULL)')
      .bind(sessionId, String(userId || ''), normalizedActor, normalizedRole, adminRequestIp(request), clean(request.headers.get('user-agent') || '', 220), createdAt, createdAt).run();
  }
  return json({ ok: true, csrf, actor: normalizedActor, role: normalizedRole }, 200, { 'Set-Cookie': [
    cookie('admin_session', await signedToken({ admin: true, sid: sessionId, userId: String(userId || ''), actor: normalizedActor, role: normalizedRole, exp: Date.now() + 12 * 60 * 60 * 1000 }, env), request, 43200, true),
    cookie('admin_csrf', csrf, request, 43200),
  ] });
}
async function adminLogin(request, env) {
  if (isLoginThrottled(request)) return json({ error: 'Demasiados intentos. Espera un momento.' }, 429);
  const body = await readJson(request);
  const identifier = String(body.identifier || body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  let adminUserId = '';
  let adminRole = 'owner';
  if (identifier) {
    if (!env.DB) return json({ error: 'Falta configurar la base de datos para las cuentas.' }, 503);
    await ensureAdminSchema(env);
    const account = await env.DB.prepare('SELECT id,email,username,name,password_salt,password_hash,is_admin,admin_role FROM users WHERE email = ? OR username = ?').bind(identifier, identifier).first();
    if (account?.password_hash && Number(account.is_admin) && await verifyPassword(password, account.password_salt, account.password_hash)) {
      adminUserId = account.id;
      adminRole = account.admin_role === 'staff' ? 'staff' : 'owner';
    } else {
      await ensureAdminStaffSchema(env.DB);
      const staff = await env.DB.prepare('SELECT id,username,name,password_salt,password_hash FROM admin_staff_accounts WHERE username = ? COLLATE NOCASE AND is_active = 1').bind(identifier).first();
      if (!staff?.password_hash || !await verifyPassword(password, staff.password_salt, staff.password_hash)) return json({ error: 'Usuario o contraseña incorrectos.' }, 401);
      adminUserId = 'staff:' + staff.id;
      adminRole = 'staff';
    }
  } else if (env.ADMIN_PASSWORD) {
    if (!constantTimeEqual(password, env.ADMIN_PASSWORD)) return json({ error: 'Contraseña incorrecta.' }, 401);
  } else {
    return json({ error: 'Escribe tu usuario o correo para entrar.' }, 400);
  }
  const actor = identifier || 'admin-password';
  await writeAdminAudit(env.DB, { event: 'login', actor, ip: adminRequestIp(request), detail: 'Acceso de administrador correcto', userAgent: request.headers.get('user-agent') || '' });
  return adminSessionResponse(request, env, actor, adminUserId, adminRole);
}
async function adminSetup(request, env) {
  if (isLoginThrottled(request)) return json({ error: 'Demasiados intentos. Espera un momento.' }, 429);
  if (!env.DB) return json({ error: 'Falta configurar la base de datos para las cuentas.' }, 503);
  if (!(await adminSetupRequired(env))) return json({ error: 'Ya existe una cuenta de administrador. Inicia sesión.' }, 409);
  const body = await readJson(request, 20_000);
  const name = clean(body.name, 100);
  const username = String(body.username || '').trim().toLowerCase();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!name) return json({ error: 'Escribe tu nombre para crear la cuenta.' }, 400);
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) return json({ error: 'El usuario debe tener entre 3 y 30 caracteres.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) return json({ error: 'Escribe un correo electrónico válido.' }, 400);
  if (password.length < 10 || password.length > 128) return json({ error: 'La contraseña debe tener entre 10 y 128 caracteres.' }, 400);
  await ensureAdminSchema(env);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await hashPassword(password, salt);
  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ? OR username = ?').bind(email, username).first();
  let adminUserId = existing?.id || crypto.randomUUID();
  if (existing) {
    await env.DB.prepare("UPDATE users SET name = ?, password_salt = ?, password_hash = ?, is_admin = 1, admin_role = 'owner' WHERE id = ?").bind(name, toBase64Url(salt), passwordHash, adminUserId).run();
  } else {
    await env.DB.prepare("INSERT INTO users (id,email,username,name,password_salt,password_hash,created_at,is_admin,admin_role) VALUES (?,?,?,?,?,?,?,1,'owner')")
      .bind(adminUserId, email, username, name, toBase64Url(salt), passwordHash, new Date().toISOString()).run();
  }
  await writeAdminAudit(env.DB, { event: 'setup', actor: username, ip: adminRequestIp(request), detail: 'Administrador configurado', userAgent: request.headers.get('user-agent') || '' });
  return adminSessionResponse(request, env, username, adminUserId, 'owner');
}


const STORE_CATEGORIES = [
  'Celulares', 'IPhone', 'Celulares Exhibición', 'Crédito Android', 'Tecnología para tu negocio',
  'Ejercicio y salud', 'Almacenamiento', 'Accesorios Computador', 'Bebés', 'Mascotas', 'Gafas',
  'Iluminación y decoración', 'Energía solar', 'Juguetes', 'Accesorios Motos/Carros', 'Proyectores',
  'Portátiles y Monitores', 'Patinetas Eléctricas', 'Maquinaria', 'Juegos y Pasatiempos', 'Impresoras',
  'Consolas y Videojuegos', 'Accesorios Celular', 'Audio y Micrófonos', 'Belleza y Cuidado Personal',
  'Cámara de Seguridad', 'Cámara y Trípodes', 'Cargadores y Power Bank', 'Cocina', 'Tablets',
  'Hogar', 'Smartwatch', 'Drones', 'Tu TV', 'Motos Eléctricas', 'Audífonos', 'Sonido',
];
const CATEGORY_ICONS = {
  'Celulares':'📱','IPhone':'📱','Celulares Exhibición':'📱','Crédito Android':'💳',
  'Tecnología para tu negocio':'🏪','Ejercicio y salud':'🏋️','Almacenamiento':'💾',
  'Accesorios Computador':'🖱️','Bebés':'👶','Mascotas':'🐾','Gafas':'👓',
  'Iluminación y decoración':'💡','Energía solar':'☀️','Juguetes':'🧸',
  'Accesorios Motos/Carros':'🚗','Proyectores':'📽️','Portátiles y Monitores':'💻',
  'Patinetas Eléctricas':'🛴','Maquinaria':'🛠️','Juegos y Pasatiempos':'🎲',
  'Impresoras':'🖨️','Consolas y Videojuegos':'🎮','Accesorios Celular':'🔌',
  'Audio y Micrófonos':'🎙️','Belleza y Cuidado Personal':'💄',
  'Cámara de Seguridad':'🔒','Cámara y Trípodes':'📷','Cargadores y Power Bank':'🔋',
  'Cocina':'🍳','Tablets':'📱','Hogar':'🏠','Smartwatch':'⌚','Drones':'🚁',
  'Tu TV':'📺','Motos Eléctricas':'🏍️','Audífonos':'🎧','Sonido':'🔊',
};
const CANONICAL_CATEGORY = new Map(STORE_CATEGORIES.map((name) => [normalize(name), name]));
const LEGACY_CATEGORY_FALLBACK = new Map([
  ['celulares y smartphones','Celulares'],['audio y microfonos','Audio y Micrófonos'],
  ['hogar y electrodomesticos','Hogar'],['accesorios de computador','Accesorios Computador'],
  ['motos y vehiculos','Accesorios Motos/Carros'],['belleza y cuidado personal','Belleza y Cuidado Personal'],
  ['herramientas y maquineria','Maquinaria'],['monitores y televisores','Portátiles y Monitores'],
  ['camaras y fotografia','Cámara y Trípodes'],['gaming y consolas','Consolas y Videojuegos'],
  ['iluminacion y energia','Iluminación y decoración'],['smartwatches y relojes','Smartwatch'],
  ['juguetes y diversion','Juguetes'],['tablets y ipads','Tablets'],
  ['accesorios de celular','Accesorios Celular'],['impresoras y escaneres','Impresoras'],
  ['seguridad y domotica','Cámara de Seguridad'],['deportes y fitness','Ejercicio y salud'],
  ['portatiles y macbooks','Portátiles y Monitores'],['papeleria y otros','Juegos y Pasatiempos'],
]);
function classifyStoredProduct(product) {
  const oldCategory = normalize(product.categories?.[0]?.name || product.category || '');
  const alreadyCanonical = CANONICAL_CATEGORY.get(oldCategory);
  if (alreadyCanonical) return alreadyCanonical;
  const name = normalize(product.name || '');
  const brand = normalize(product.brand || '');
  const phoneCategory = /celulares y smartphones|celulares exhibicion|credito android|^celulares$/.test(oldCategory);
  const knownPhoneBrand = /samsung|xiaomi|redmi|poco|oppo|motorola|realme|vivo|tecno|infinix|honor|huawei|oneplus|zte|google pixel/.test(`${name} ${brand} ${normalize(product.sku || '')}`);
  const phoneSpec = /\b\d+\s?gb\s*\+\s?\d+\s?gb\b|\bdual sim\b|\bsingle sim\b/.test(name);
  const accessoryCategory = /accesorios de celular/.test(oldCategory);
  const genericPhoneModel = (accessoryCategory || /otros productos/.test(oldCategory)) && phoneSpec && !/laptop|notebook|tablet|monitor|ssd|disco duro|impresora|camara|reloj|parlante|televisor|\btv\b/.test(name);
  const phoneModel = phoneCategory || /celular|smartphone|iphone/.test(name) || /^m19\d{2}/.test(normalize(product.sku || '')) || (knownPhoneBrand && (/\b\d{2,4}\s?(gb|tb)\b|\b\d{1,2}\s?\+\s?\d{2,4}\s?(gb|tb)\b|\b(?:hot|note|redmi|poco|reno|spark)\s?\d+\b/.test(name))) || genericPhoneModel;
  const phoneAccessory = /funda|carcasa|case|protector|vidrio templado|soporte para celular|soporte celular|holder celular|pop socket/.test(name) && (phoneCategory || accessoryCategory || /celular|smartphone|iphone|telefono/.test(name));
  if (/cargador|carga rapida|power bank|bateria externa|cable usb|cable tipo c|adaptador de corriente/.test(name)) return 'Cargadores y Power Bank';
  if (/base de techo/.test(name)) return 'Tu TV';
  if (phoneAccessory || (accessoryCategory && !phoneModel)) return 'Accesorios Celular';
  if (/exhibicion|exhibicion|vitrina/.test(name) && phoneModel) return 'Celulares Exhibición';
  if (phoneModel && (/iphone|apple/.test(name) || (brand === 'apple' && phoneCategory))) return 'IPhone';
  if (/credito android/.test(oldCategory) || /credito android/.test(name)) return 'Crédito Android';
  if (/ipad|tablet|galaxy tab|lenovo tab|redmi pad/.test(name) || /tablets y ipads/.test(oldCategory)) return 'Tablets';
  if (phoneModel) return 'Celulares';
  if (/audifono|auricular|headphone|earbud|airpods|earphone|headset/.test(name)) return 'Audífonos';
  if (/parlante|altavoz|bocina|soundbar|barra de sonido|amplificador|subwoofer/.test(name)) return 'Sonido';
  if (/microfono|microphone|mezcladora|mezclador de audio|interfaz de audio/.test(name)) return 'Audio y Micrófonos';
  if (/ssd|disco duro|memoria usb|micro ?sd|tarjeta de memoria|pendrive|memoria flash/.test(name)) return 'Almacenamiento';
  if (/proyector|projector/.test(name)) return 'Proyectores';
  if (/polichadora|pulidora|pistola neumatica|pistola pintura|ponchadora de terminales|base para pulidora/.test(name)) return 'Maquinaria';
  if (/impresora|printer|plotter|escaner|scanner/.test(name)) return 'Impresoras';
  if (/camara|cctv|vigilancia|seguridad|sensor de movimiento|alarma|control de acceso/.test(name) && (/seguridad|cctv|vigilancia|alarma|domotica|camara de seguridad|camara ip|camara bombillo/.test(`${name} ${oldCategory}`))) return 'Cámara de Seguridad';
  if (/camara|tripode|trípode|lente fotograf|gopro|aro de luz|ring light/.test(name) || /camaras y fotografia/.test(oldCategory)) return 'Cámara y Trípodes';
  if (/dron|drone/.test(name)) return 'Drones';
  if (/patineta electrica|scooter electrico|scooter electrica/.test(name)) return 'Patinetas Eléctricas';
  if (/moto electrica|motocicleta electrica|bicicleta electrica/.test(name)) return 'Motos Eléctricas';
  if (/tv\b|televisor|smart ?tv|led \d{2,3}|qled|oled/.test(name) || /monitores y televisores/.test(oldCategory) && /televisor|tv|smart ?tv/.test(name)) return 'Tu TV';
  if (/portatil|laptop|notebook|macbook|thinkpad|ideapad|latitude|elitebook|pavilion|vivobook|aspire|monitor\b|pantalla para pc/.test(name) || /portatiles y macbooks/.test(oldCategory)) return 'Portátiles y Monitores';
  if (/punto de venta|\bpos\b|lector de codigo|codigo de barras|caja registradora|terminal de venta|etiquetadora/.test(name)) return 'Tecnología para tu negocio';
  if (/panel solar|energia solar|inversor solar|reflector solar|lampara solar/.test(name)) return 'Energía solar';
  if (/taladro|pulidora|motosierra|rotomartillo|llave de impacto|soldadora|compresor|maquina|maquinaria|herramienta/.test(name) || /herramientas y maquineria/.test(oldCategory)) return 'Maquinaria';
  if (/mancuerna|caminadora|trotadora|bicicleta estatica|ejercicio|fitness|masajeador|tens|yoga|pesas/.test(name) || /deportes y fitness/.test(oldCategory)) return 'Ejercicio y salud';
  if (/bebe|biberon|pañal|coche para bebe|silla para bebe|extractor de leche/.test(name)) return 'Bebés';
  if (/mascota|perro|gato|comedero|correa para perro|arenero/.test(name)) return 'Mascotas';
  if (/gafa|lente de sol|anteojo/.test(name)) return 'Gafas';
  if (/maquillaje|afeitadora|depiladora|secador de cabello|plancha para cabello|plancha.*(keratina|aguacate|argan)|cuidado personal|skin care|masaje facial|\bvgr\b|\bwaer\b|\bgeemy\b/.test(name) || /belleza y cuidado personal/.test(oldCategory) || /bea sty/.test(normalize(product.sku || ''))) return 'Belleza y Cuidado Personal';
  if (/freidora|air fryer|licuadora|cafetera|microondas|olla|horno|sarten|estufa|cocina|sanduchera|tostadora/.test(name)) return 'Cocina';
  if (/bombillo|lampara|luminaria|iluminacion|decoracion|guirnalda|luz led|aro led|reflector/.test(name) || /iluminacion y energia/.test(oldCategory)) return 'Iluminación y decoración';
  if (/juguete|muñec|carro a control|figura coleccionable|water gun|ice blast|pistola tactica/.test(name) || /juguetes y diversion/.test(oldCategory)) return 'Juguetes';
  if (/juego de mesa|rompecabezas|cartas coleccionables|pasatiempo|ajedrez/.test(name)) return 'Juegos y Pasatiempos';
  if (/playstation|ps[345]\b|xbox|nintendo|switch|consola|videojuego|control gamer/.test(name) || /gaming y consolas/.test(oldCategory)) return 'Consolas y Videojuegos';
  if (/smart ?watch|smartwatch|reloj inteligente|fit ?[0-9]|band [0-9]/.test(name) || /smartwatches y relojes/.test(oldCategory)) return 'Smartwatch';
  if (/cargador de carro|accesorio para moto|accesorio para carro|casco para moto|soporte para moto|soporte para carro|compresor de llantas/.test(name) || /motos y vehiculos/.test(oldCategory)) return 'Accesorios Motos/Carros';
  if (/mouse|teclado|webcam|hub usb|base para monitor|base portatil|soporte para monitor|maletin para laptop|adaptador hdmi|accesorios de computador/.test(name) || /accesorios de computador/.test(oldCategory)) return 'Accesorios Computador';
  if (/electrodomestico|aire acondicionado|ventilador|aspiradora|mueble|colchon|limpieza del hogar/.test(name) || /hogar y electrodomesticos/.test(oldCategory)) return 'Hogar';
  if (/gaming|consola|videojuego|juego/.test(name)) return 'Juegos y Pasatiempos';
  return LEGACY_CATEGORY_FALLBACK.get(oldCategory) || null;
}
const CATALOG_SUBCATEGORIES = {
  'Tu TV': ['TELEVISORES', 'Decodificadores y ONN para tu TV!', 'Base Televisor', 'MONITORES'],
  Smartwatch: ['REDMI', 'XIAOMI', 'APPLE WATCH', 'HUAWEI', 'KALLEY', 'SMARTWATCH'],
  Hogar: ['LAVADORAS', 'AIRE ACONDICIONADO', 'VENTILADORES', 'ASPIRADORAS', 'ENCHUFES', 'TIMBRES', 'SEGURIDAD', 'PORTARETRATOS', 'ADAPTADORES ROCETAS', 'ALMUHADAS', 'PLANCHAS'],
  Tablets: ['IPAD', 'LENOVO', 'SAMSUNG', 'KRONO', 'INFINIX', 'HUAWEI', 'TECNO', 'TABLETS'],
  Cocina: ['Neveras', 'Ollas a Presión', 'Ollas Arroceras', 'Sartenes', 'SET de cubiertos', 'Sanducheras', 'Asadores', 'Cafeteras', 'CUCHILLOS', 'Recipientes herméticos', 'Termos', 'Parrilla para Arepas', 'PURIFICADORES', 'DISPENSADORES', 'SET DE OLLAS', 'OLLAS MULTIDUNCIONAL', 'VAJILLAS', 'MOLINOS Y PROCESADORES', 'BASCULAS Y GRAMERAS', 'HORNOS TOSTADORES', 'MICROONDAS', 'EXPRIMIDORES Y EXTRACTORES', 'BATIDORAS', 'WAFFLERAS', 'PRENSAS', 'LONCHERAS', 'LICUADORAS', 'REFRACTARIAS', 'CHOCOLATERAS', 'FREIDORA', 'HERVIDORES'],
  'Cargadores y Power Bank': ['CARGADORES', 'CABLES', 'POWER BANK'],
  'Cámara y Trípodes': ['Camara', 'Tripodes'],
  'Audio y Micrófonos': ['MICROFONO CELULAR', 'MICROFONO PARLANTE'],
  'Consolas y Videojuegos': ['XBOX', 'PLAYSTATION', 'CONSOLAS RETRO', 'CONTROLES', 'CARGADORES', 'CABLES Y CONECTORES'],
  Impresoras: ['EPSON', 'IMPRESORAS PORTATILES', 'ROLLOS Y PAPEL FOTOGRÁFICO'],
  'Portátiles y Monitores': ['MONITORES', 'HP', 'LENOVO', 'MAC', 'ACER', 'DELL'],
  Proyectores: ['PROYECTORES', 'TELONES', 'APUNTADORES'],
  'Accesorios Computador': ['MOUSE', 'ROUTERS', 'TECLADOS', 'CAMARA PC'],
  'Crédito Android': ['SAMSUNG', 'ZTE', 'REDMI', 'OPPO', 'TECNO', 'INFINIX', 'MOTOROLA', 'HONOR'],
  Celulares: ['SAMSUNG', 'APPLE', 'REDMI', 'MOTOROLA', 'INFINIX', 'HONOR', 'OPPO', 'POCO', 'TECNO', 'XIAOMI', 'ZTE', 'REALME', 'KALLEY', 'ULEFONE', 'ALCATEL', 'TCL', 'VIVO', 'FLECHAS / ROMPEMUROS'],
  Sonido: ['JBL', 'FOL', 'TCL', 'KALLEY', 'XIAOMI', 'BOSE', 'harman kardon', 'OTROS'],
};

const CATALOG_PARENT_ALIASES = new Map([
  ['iphone a credito', 'IPhone'],
  ['navidad', 'Navidad'],
]);
function catalogKey(value) { return normalize(value).replace(/[^a-z0-9]/g, ''); }
function canonicalCatalogParent(value) {
  const key = catalogKey(value);
  if (!key) return '';
  const alias = [...CATALOG_PARENT_ALIASES].find(([name]) => catalogKey(name) === key)?.[1];
  if (alias) return alias;
  return STORE_CATEGORIES.find((name) => catalogKey(name) === key) || '';
}
function productMentionsSubcategory(product, subcategory) {
  const haystack = normalize(`${product.name || ''} ${product.sku || ''} ${product.brand || ''}`);
  const key = normalize(subcategory);
  if (!key) return false;
  const tokens = [key];
  if (key.endsWith('es')) tokens.push(key.slice(0, -2));
  if (key.endsWith('s')) tokens.push(key.slice(0, -1));
  return tokens.some((token) => {
    if (token.length <= 3) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
    }
    return haystack.includes(token);
  });
}
function classifySubcategory(product, parent, paths) {
  const options = CATALOG_SUBCATEGORIES[parent] || [];
  if (!options.length) return { value: '', ambiguous: false };
  if (parent === 'Tu TV' && /base de techo/.test(normalize(product.name || ''))) {
    return { value: 'Base Televisor', ambiguous: false };
  }
  if (parent === 'Celulares' && /^m19\d{2}/.test(normalize(product.sku || ''))) {
    return { value: 'REDMI', ambiguous: false };
  }
  const existingBrand = options.find((item) => catalogKey(item) === catalogKey(product.brand));
  if (existingBrand) return { value: existingBrand, ambiguous: false };
  const pathOptions = [...new Set(paths
    .filter((item) => item.parent === parent && item.subcategory)
    .map((item) => options.find((option) => catalogKey(option) === catalogKey(item.subcategory)))
    .filter(Boolean))];
  if (pathOptions.length === 1) return { value: pathOptions[0], ambiguous: false };
  const candidates = pathOptions.length ? pathOptions : options;
  const mentioned = candidates.filter((item) => productMentionsSubcategory(product, item));
  if (mentioned.length === 1) return { value: mentioned[0], ambiguous: false };
  return { value: '', ambiguous: pathOptions.length > 1 || mentioned.length > 1 };
}
async function reclassifyStoredProducts(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const rows = (await db.prepare('SELECT id, data FROM products').all()).results || [];
  const updates = [];
  const counts = {};
  const subcategoryCounts = {};
  const unclassifiedExamples = [];
  const ambiguousExamples = [];
  const unassignedSubcategoryExamples = [];
  let unchanged = 0;
  let subcategoriesAssigned = 0;
  let ambiguousSubcategories = 0;
  let subcategoriesUnassigned = 0;
  for (const row of rows) {
    const product = JSON.parse(row.data);
    const categoryValues = [...(product.categories || []).map((item) => item.name), product.category].filter(Boolean);
    const paths = categoryValues.flatMap((value) => String(value).split(/,\s*(?=[^,]*>)/).map((part) => {
      const [rawParent, rawSubcategory = ''] = part.split(/\s*>\s*/, 2);
      const parent = canonicalCatalogParent(rawParent);
      return { parent, subcategory: rawSubcategory.trim() };
    }));
    const category = paths.find((item) => item.parent)?.parent || classifyStoredProduct(product) || '';
    if (!category) {
      if (unclassifiedExamples.length < 12) unclassifiedExamples.push({ name: product.name, category: categoryValues[0] || 'Sin categoría' });
      continue;
    }
    const subcategory = classifySubcategory(product, category, paths);
    if (!subcategory.value && CATALOG_SUBCATEGORIES[category]?.length) {
      subcategoriesUnassigned += 1;
      if (unassignedSubcategoryExamples.length < 12) unassignedSubcategoryExamples.push({ name: product.name, category, brand: product.brand || '' });
    }
    if (subcategory.ambiguous) {
      ambiguousSubcategories += 1;
      if (ambiguousExamples.length < 12) ambiguousExamples.push({ name: product.name, category, options: paths.filter((item) => item.parent === category && item.subcategory).map((item) => item.subcategory) });
    }
    const oldCategory = product.categories?.[0]?.name || product.category || '';
    const categoryChanged = normalize(oldCategory) !== normalize(category) || (product.categories || []).length !== 1;
    const brandChanged = Boolean(subcategory.value && product.brand !== subcategory.value);
    if (!categoryChanged && !brandChanged) { unchanged += 1; continue; }
    product.categoriesBeforeTaxonomyUpdate ||= JSON.parse(JSON.stringify(product.categories || []));
    if (Object.prototype.hasOwnProperty.call(product, 'category')) product.categoryBeforeTaxonomyUpdate ||= product.category;
    if (brandChanged) {
      if (!Object.prototype.hasOwnProperty.call(product, 'brandBeforeTaxonomyUpdate')) product.brandBeforeTaxonomyUpdate = product.brand || '';
      product.brand = subcategory.value;
      subcategoriesAssigned += 1;
      subcategoryCounts[subcategory.value] = (subcategoryCounts[subcategory.value] || 0) + 1;
    }
    product.categories = [{ name: category, icon: CATEGORY_ICONS[category] || '📦' }];
    if (Object.prototype.hasOwnProperty.call(product, 'category')) product.category = category;
    updates.push({ id: row.id, data: JSON.stringify(product), category });
    counts[category] = (counts[category] || 0) + 1;
  }
  for (let i = 0; i < updates.length; i += 200) {
    const batch = updates.slice(i, i + 200).map((product) =>
      db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(product.data, product.id));
    await db.batch(batch);
  }
  if (updates.length) await refreshCatalogMeta(db);
  return json({ ok: true, total: rows.length, updated: updates.length, unchanged, subcategoriesAssigned, subcategoriesUnassigned, unassignedSubcategoryExamples, ambiguousSubcategories, ambiguousExamples, unclassified: unclassifiedExamples, unclassifiedTotal: rows.length - updates.length - unchanged, counts, subcategoryCounts, unclassifiedExamples });
}
const ADMIN_COMMAND_ACTIONS = new Set(['summary', 'discounts', 'audit', 'banner', 'category_images', 'create_category', 'create_subcategory', 'source_files']);
let adminAuditSchemaPromise;
async function ensureAdminAuditSchema(db) {
  if (!db) throw new Error('Falta vincular la base de datos D1 (DB).');
  if (!adminAuditSchemaPromise) adminAuditSchemaPromise = (async () => {
    await db.prepare("CREATE TABLE IF NOT EXISTS admin_audit_log (id TEXT PRIMARY KEY, event TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)").run();
    await db.prepare('CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit_log(created_at DESC)').run();
    await db.prepare("CREATE TABLE IF NOT EXISTS admin_command_aliases (command TEXT PRIMARY KEY, action TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)").run();
  })();
  try { await adminAuditSchemaPromise; } catch (error) { adminAuditSchemaPromise = null; throw error; }
}
function adminRequestIp(request) {
  return clean(request.headers.get('cf-connecting-ip') || '', 80) || 'No disponible';
}
async function writeAdminAudit(db, entry) {
  try {
    await ensureAdminAuditSchema(db);
    const createdAt = new Date().toISOString();
    await db.prepare('INSERT INTO admin_audit_log (id,event,actor,ip,detail,user_agent,created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), clean(entry.event, 40), clean(entry.actor, 160) || 'Administrador', clean(entry.ip, 80) || 'No disponible', clean(entry.detail, 240), clean(entry.userAgent, 220), createdAt).run();
    const retentionCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare('DELETE FROM admin_audit_log WHERE created_at < ?').bind(retentionCutoff).run();
    return true;
  } catch (error) {
    console.error('admin audit write failed:', error?.message || error);
    return false;
  }
}
async function adminReadAudit(db, url) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureAdminAuditSchema(db);
  const retentionCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare('DELETE FROM admin_audit_log WHERE created_at < ?').bind(retentionCutoff).run();
  const limit = Math.min(150, Math.max(1, Math.floor(Number(url.searchParams.get('limit')) || 100)));
  const rows = await db.prepare('SELECT id,event,actor,ip,detail,user_agent,created_at FROM admin_audit_log ORDER BY created_at DESC LIMIT ?').bind(limit).all();
  return json({ entries: rows.results || [], retentionDays: 90 });
}
async function adminListCommandAliases(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureAdminAuditSchema(db);
  const rows = await db.prepare("SELECT command,action,created_by,created_at FROM admin_command_aliases WHERE action IN ('summary','discounts','audit','banner','category_images','create_category','create_subcategory','source_files') ORDER BY command COLLATE NOCASE LIMIT 100").all();
  return json({ commands: rows.results || [] });
}
async function adminImportCommandAliases(db, body, actor) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureAdminAuditSchema(db);
  const source = Array.isArray(body.commands) ? body.commands : [];
  if (!source.length || source.length > 30) return json({ error: 'El archivo debe incluir entre 1 y 30 comandos.' }, 400);
  const cleanCommands = [];
  const seen = new Set();
  for (const item of source) {
    const command = clean(item?.command, 40).trim().toLocaleLowerCase('es');
    const action = String(item?.action || '');
    const normalized = command.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    if (!/^[\p{L}\p{N} _-]{2,40}$/u.test(command) || !ADMIN_COMMAND_ACTIONS.has(action) || seen.has(normalized)) return json({ error: 'Cada comando necesita un nombre único y una acción permitida.' }, 400);
    seen.add(normalized);
    cleanCommands.push({ command, action });
  }
  await db.batch(cleanCommands.map((item) => db.prepare('INSERT OR REPLACE INTO admin_command_aliases (command,action,created_by,created_at) VALUES (?,?,?,?)')
    .bind(item.command, item.action, clean(actor, 160) || 'Administrador', new Date().toISOString())));
  return json({ ok: true, imported: cleanCommands.length });
}

const ADMIN_GITHUB_OWNER = 'esteban456';
const ADMIN_GITHUB_REPO = 'Latiendadealex';
function adminSourcePathAllowed(path) {
  const value = String(path || '').replace(/\\/g, '/');
  if (!value || value.includes('..') || value.startsWith('/') || value.includes('\0')) return false;
  return /^(public\/.*|functions\/.*)\.(html|css|js)$/i.test(value);
}
function adminGithubHeaders(token, extra = {}) {
  return { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'LatiendaDeAlex-Admin', ...extra };
}
async function adminGithubResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('GitHub respondió HTTP ' + response.status + ': ' + clean(data.message || 'No se completó la operación.', 180));
  return data;
}
async function adminSourceFiles(env) {
  if (!env.GITHUB_TOKEN) return json({ error: 'Configura GITHUB_TOKEN en los secretos de Cloudflare Production para habilitar el editor de código.' }, 503);
  const response = await fetch('https://api.github.com/repos/' + ADMIN_GITHUB_OWNER + '/' + ADMIN_GITHUB_REPO + '/git/trees/main?recursive=1', { headers: adminGithubHeaders(env.GITHUB_TOKEN) });
  const data = await adminGithubResponse(response);
  const files = (data.tree || []).filter((entry) => entry.type === 'blob' && adminSourcePathAllowed(entry.path))
    .map((entry) => ({ path: entry.path, size: Number(entry.size || 0) }))
    .filter((entry) => entry.size <= 750_000)
    .sort((a, b) => a.path.localeCompare(b.path));
  return json({ files, truncated: Boolean(data.truncated) });
}
async function adminReadSourceFile(env, path) {
  if (!env.GITHUB_TOKEN) return json({ error: 'Configura GITHUB_TOKEN en los secretos de Cloudflare Production para habilitar el editor de código.' }, 503);
  const normalizedPath = String(path || '').replace(/\\/g, '/');
  if (!adminSourcePathAllowed(normalizedPath)) return json({ error: 'Ese archivo no está permitido. Se admiten HTML, CSS y JavaScript de public/ y functions/.' }, 400);
  const encodedPath = normalizedPath.split('/').map(encodeURIComponent).join('/');
  const response = await fetch('https://api.github.com/repos/' + ADMIN_GITHUB_OWNER + '/' + ADMIN_GITHUB_REPO + '/contents/' + encodedPath + '?ref=main', { headers: adminGithubHeaders(env.GITHUB_TOKEN) });
  const data = await adminGithubResponse(response);
  if (Array.isArray(data) || !data.content || !data.sha) return json({ error: 'GitHub no devolvió el contenido del archivo.' }, 404);
  const bytes = Uint8Array.from(atob(String(data.content).replace(/\s+/g, '')), (char) => char.charCodeAt(0));
  const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return json({ path: normalizedPath, content, sha: data.sha, size: bytes.byteLength });
}
function adminBase64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}
async function adminSaveSourceFile(env, body, actor, request) {
  if (!env.GITHUB_TOKEN) return json({ error: 'Configura GITHUB_TOKEN en los secretos de Cloudflare Production para habilitar el editor de código.' }, 503);
  const path = String(body.path || '').replace(/\\/g, '/');
  const content = String(body.content ?? '');
  const sha = String(body.sha || '');
  if (!adminSourcePathAllowed(path)) return json({ error: 'Ese archivo no está permitido. Se admiten HTML, CSS y JavaScript de public/ y functions/.' }, 400);
  if (!sha) return json({ error: 'Recarga el archivo antes de guardarlo para comprobar su versión actual.' }, 409);
  if (!content || new TextEncoder().encode(content).byteLength > 750_000) return json({ error: 'El archivo debe tener contenido y pesar máximo 750 KB.' }, 400);
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch('https://api.github.com/repos/' + ADMIN_GITHUB_OWNER + '/' + ADMIN_GITHUB_REPO + '/contents/' + encodedPath, {
    method: 'PUT',
    headers: adminGithubHeaders(env.GITHUB_TOKEN, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message: 'Admin superconsole: update ' + path,
      content: adminBase64Utf8(content),
      sha,
      branch: 'main',
    }),
  });
  const data = await adminGithubResponse(response);
  await writeAdminAudit(env.DB, { event: 'código publicado', actor, ip: adminRequestIp(request), detail: path, userAgent: request.headers.get('user-agent') || '' });
  return json({ ok: true, path, sha: data.content?.sha || '', commit: data.commit?.sha || '', url: data.commit?.html_url || '' });
}

async function adminListUsers(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureAdminSchema({ DB: db });
  await ensureAdminStaffSchema(db);
  const owners = await db.prepare("SELECT id,username,name,admin_role,created_at FROM users WHERE is_admin = 1 ORDER BY name COLLATE NOCASE LIMIT 100").all();
  const staff = await db.prepare("SELECT id,username,name,'staff' AS admin_role,created_at FROM admin_staff_accounts WHERE is_active = 1 ORDER BY name COLLATE NOCASE LIMIT 100").all();
  const users = [...(owners.results || []), ...(staff.results || []).map((row) => ({ ...row, id: 'staff:' + row.id }))];
  return json({ users: users.slice(0, 100) });
}
async function adminCreateUser(db, body, claims, request) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const name = clean(body.name, 100);
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!name) return json({ error: 'Escribe el nombre de la persona.' }, 400);
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) return json({ error: 'El usuario debe tener entre 3 y 30 caracteres.' }, 400);
  if (password.length < 12 || password.length > 128) return json({ error: 'La contraseña debe tener entre 12 y 128 caracteres.' }, 400);
  await ensureAdminSchema({ DB: db });
  await ensureAdminStaffSchema(db);
  const existingOwner = await db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').bind(username).first();
  const existingStaff = await db.prepare('SELECT id FROM admin_staff_accounts WHERE username = ? COLLATE NOCASE').bind(username).first();
  if (existingOwner || existingStaff) return json({ error: 'Ese usuario ya está registrado. Elige otro nombre.' }, 409);
  const id = crypto.randomUUID();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await hashPassword(password, salt);
  await db.prepare('INSERT INTO admin_staff_accounts (id,username,name,password_salt,password_hash,is_active,created_at) VALUES (?,?,?,?,?,1,?)')
    .bind(id, username, name, toBase64Url(salt), passwordHash, new Date().toISOString()).run();
  await writeAdminAudit(db, { event: 'admin creado', actor: claims.actor || 'Administrador', ip: adminRequestIp(request), detail: 'Acceso creado para ' + username, userAgent: request.headers.get('user-agent') || '' });
  return json({ ok: true, user: { id: 'staff:' + id, username, name, admin_role: 'staff' } }, 201);
}
async function adminRevokeUser(db, body, claims, request) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const userId = String(body.userId || '').trim();
  if (!userId) return json({ error: 'Selecciona la cuenta a desactivar.' }, 400);
  if (claims.userId && claims.userId === userId) return json({ error: 'No puedes desactivar tu propia cuenta desde esta sesión.' }, 409);
  await ensureAdminSchema({ DB: db });
  await ensureAdminSessionSchema(db);
  await ensureAdminStaffSchema(db);
  const isStaffAccount = userId.startsWith('staff:');
  const accountId = isStaffAccount ? userId.slice(6) : userId;
  const account = isStaffAccount
    ? await db.prepare('SELECT id,username,name,is_active FROM admin_staff_accounts WHERE id = ?').bind(accountId).first()
    : await db.prepare('SELECT id,username,email,admin_role,is_admin FROM users WHERE id = ?').bind(accountId).first();
  const accountActive = isStaffAccount ? Number(account?.is_active) : Number(account?.is_admin);
  if (!account || !accountActive) return json({ error: 'La cuenta ya no tiene acceso al administrador.' }, 404);
  if (!isStaffAccount && account.admin_role === 'owner') {
    const owners = await db.prepare("SELECT COUNT(*) AS total FROM users WHERE is_admin = 1 AND admin_role = 'owner'").first();
    if (Number(owners?.total || 0) <= 1) return json({ error: 'No se puede desactivar al único administrador principal.' }, 409);
  }
  const now = new Date().toISOString();
  if (isStaffAccount) await db.prepare('UPDATE admin_staff_accounts SET is_active = 0 WHERE id = ?').bind(accountId).run();
  else await db.prepare('UPDATE users SET is_admin = 0 WHERE id = ?').bind(accountId).run();
  await db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, isStaffAccount ? 'staff:' + accountId : accountId).run();
  await writeAdminAudit(db, { event: 'admin desactivado', actor: claims.actor || 'Administrador', ip: adminRequestIp(request), detail: 'Se revocó el acceso de ' + (account.username || account.email), userAgent: request.headers.get('user-agent') || '' });
  return json({ ok: true });
}
async function adminListPresence(db, claims, request) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureAdminSessionSchema(db);
  const now = Date.now();
  const activeCutoff = new Date(now - 75_000).toISOString();
  const stale = await db.prepare('SELECT id,actor,ip,last_seen FROM admin_sessions WHERE revoked_at IS NULL AND last_seen < ? ORDER BY last_seen DESC LIMIT 100').bind(activeCutoff).all();
  for (const session of stale.results || []) {
    const endedAt = new Date().toISOString();
    const update = await db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(endedAt, session.id).run();
    if (Number(update?.meta?.changes || 0) > 0) {
      await writeAdminAudit(db, { event: 'logout', actor: session.actor || 'Administrador', ip: session.ip || 'No disponible', detail: 'Sesión finalizada al salir del panel o por inactividad', userAgent: '' });
    }
  }
  const rows = await db.prepare('SELECT id,actor,role,ip,user_agent,created_at,last_seen FROM admin_sessions WHERE revoked_at IS NULL AND last_seen >= ? ORDER BY last_seen DESC LIMIT 100').bind(activeCutoff).all();
  return json({ sessions: rows.results || [], currentSessionId: claims?.sid || '', checkedAt: new Date().toISOString() });
}
async function adminApi(request, url, env) {
  if (!(await verifyAdminSession(request, env))) return json({ error: 'Inicia sesión como administrador.' }, 401);
  let body = {};
  if (request.method !== 'GET') {
    body = await readJson(request, url.pathname.endsWith('/upload') ? 5_500_000 : 1_000_000);
    if (!body.csrf || body.csrf !== getCookie(request, 'admin_csrf')) return json({ error: 'La sesión expiró. Vuelve a iniciar sesión.' }, 403);
  }
  if (url.pathname === '/api/admin/users' || url.pathname === '/api/admin/users/revoke') {
    const claims = await activeAdminClaims(request, env);
    if ((claims?.role || 'owner') !== 'owner') return json({ error: 'Solo el administrador principal puede gestionar accesos.' }, 403);
    if (request.method === 'GET' && url.pathname === '/api/admin/users') return adminListUsers(env.DB);
    if (request.method === 'POST' && url.pathname === '/api/admin/users') {
      try { return await adminCreateUser(env.DB, body, claims, request); }
      catch (error) {
        console.error('adminCreateUser failed:', error?.message || error);
        const detail = String(error?.message || error || 'Error de base de datos').slice(0, 240);
        if (/unique constraint failed/i.test(detail)) return json({ error: 'Ese usuario ya existe. Elige otro nombre.' }, 409);
        return json({ error: 'No se pudo guardar el acceso en la base de datos.', detail }, 500);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/admin/users/revoke') return adminRevokeUser(env.DB, body, claims, request);
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/presence') {
    const claims = await activeAdminClaims(request, env);
    return adminListPresence(env.DB, claims, request);
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/source/files') {
    try { return await adminSourceFiles(env); } catch (error) { return json({ error: error.message || 'No se pudieron consultar los archivos.' }, 502); }
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/source/file') {
    try { return await adminReadSourceFile(env, url.searchParams.get('path') || ''); } catch (error) { return json({ error: error.message || 'No se pudo leer el archivo.' }, 502); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/source/save') {
    const session = await verifySignedToken(getCookie(request, 'admin_session'), env);
    try { return await adminSaveSourceFile(env, body, session?.actor || 'Administrador', request); } catch (error) { return json({ error: error.message || 'No se pudo publicar el archivo.' }, 502); }
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/audit') return adminReadAudit(env.DB, url);
  if (request.method === 'GET' && url.pathname === '/api/admin/commands') return adminListCommandAliases(env.DB);
  if (request.method === 'POST' && url.pathname === '/api/admin/commands/import') {
    const session = await verifySignedToken(getCookie(request, 'admin_session'), env);
    return adminImportCommandAliases(env.DB, body, session?.actor || 'Administrador');
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/audit/command') {
    await writeAdminAudit(env.DB, { event: 'comando', actor: (await verifySignedToken(getCookie(request, 'admin_session'), env))?.actor || 'Administrador', ip: adminRequestIp(request), detail: clean(body.command, 120), userAgent: request.headers.get('user-agent') || '' });
    return json({ ok: true });
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/pricing/preview') return adminPricingPreview(env.DB);
  if (request.method === 'POST' && url.pathname === '/api/admin/pricing/preview-selected') return adminPricingPreviewSelected(env.DB, body);
  if (request.method === 'POST' && url.pathname === '/api/admin/pricing/recalculate') return Array.isArray(body.skus) ? adminRepriceSelected(env.DB, body) : adminRepriceBatch(env.DB, body);
  if (request.method === 'GET' && url.pathname === '/api/admin/discounts') return adminListDiscountRules(env.DB);
  if (request.method === 'POST' && url.pathname === '/api/admin/discounts') return adminSaveDiscountRules(env.DB, body);
  if (request.method === 'GET' && url.pathname === '/api/admin/products') {
    try {
      return await adminList(env.DB, url, env);
    } catch (error) {
      console.error('adminList error:', error);
      const detail = String(error?.message || error || 'Error desconocido').slice(0, 300);
      return json({ error: 'No se pudo consultar el catálogo en D1.', detail }, 500);
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/products/codes') {
    try {
      return await adminProductCodes(env.DB);
    } catch (error) {
      console.error('adminProductCodes error:', error);
      return json({ error: 'No se pudieron consultar los códigos de productos.', detail: String(error?.message || error).slice(0, 240) }, 500);
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/settings/imagekit-public-key') {
    try { return await adminSaveImageKitPublicKey(env.DB, body); }
    catch (error) { console.error('adminSaveImageKitPublicKey error:', error); return json({ error: 'No se pudo guardar la clave pública. ' + String(error?.message || error).slice(0, 180) }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/settings/banner') {
    try { return await adminSaveBannerImage(env, body); }
    catch (error) { console.error('adminSaveBannerImage error:', error); return json({ error: 'No se pudo guardar la portada. ' + String(error?.message || error).slice(0, 180) }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/categories/image-upload') {
    try { return await adminSaveCategoryImage(env, body); }
    catch (error) { console.error('adminSaveCategoryImage error:', error); return json({ error: 'No se pudo guardar la imagen del catálogo. ' + String(error?.message || error).slice(0, 180) }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/categories') {
    try { return await adminCreateCategory(env.DB, body); }
    catch (error) { console.error('adminCreateCategory error:', error); return json({ error: 'No se pudo crear el catálogo. ' + String(error?.message || error).slice(0, 180) }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/subcategories') {
    try { return await adminCreateSubcategory(env.DB, body); }
    catch (error) { console.error('adminCreateSubcategory error:', error); return json({ error: 'No se pudo crear el subcatálogo. ' + String(error?.message || error).slice(0, 180) }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/categories/reclassify') {
    try { return await reclassifyStoredProducts(env.DB); }
    catch (error) { console.error('reclassify categories error:', error); return json({ error: 'No se pudieron clasificar las categorías. ' + String(error?.message || error).slice(0, 220) }, 500); }
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/orders') return adminListOrders(env.DB, url);
  if (request.method === 'POST' && url.pathname === '/api/admin/orders/status') return adminUpdateOrderStatus(env.DB, body);
  if (request.method === 'POST' && url.pathname === '/api/admin/orders/payment-status') return adminUpdateOrderPaymentStatus(env.DB, body);
  if (request.method === 'POST' && url.pathname === '/api/admin/orders/cancellation') return adminReviewCancellation(env.DB, body);
  if (request.method === 'POST' && url.pathname === '/api/admin/orders/refund') return adminRegisterRefund(env.DB, body);
  if (request.method === 'DELETE' && url.pathname === '/api/admin/orders/delete') return adminDeleteOrder(env, body);
  if (request.method === 'DELETE' && url.pathname === '/api/admin/orders/all') {
    if (!env.DB) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
    if (body.confirm !== 'DELETE_ALL_ORDERS') return json({ error: 'Confirmación inválida.' }, 400);
    const cleanupWarning = await deleteAllPaymentProofFiles(env);
    if (cleanupWarning) return json({ error: 'No se borraron los pedidos porque no se pudieron eliminar todos los comprobantes de ImageKit. ' + cleanupWarning }, 502);
    await ensureOrderOwnersSchema(env.DB);
    const results = await env.DB.batch([
      env.DB.prepare('DELETE FROM order_owners'),
      env.DB.prepare('DELETE FROM orders'),
    ]);
    return json({ ok: true, deleted: Number(results[1]?.meta?.changes || 0) });
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/products/active') {
    try { return await adminToggleProductActive(env.DB, body); }
    catch (error) { console.error('adminToggleProductActive error:', error); return json({ error: 'No se pudo cambiar el estado del producto.' }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/products/update-bulk') {
    try {
      return await adminBulkUpdateProducts(env.DB, body);
    } catch (error) {
      console.error('adminBulkUpdateProducts error:', error);
      return json({ error: `Error al actualizar productos: ${String(error?.message || error).slice(0, 240)}` }, 500);
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/products/bulk') {
    try {
      return await adminBulkSave(env.DB, body);
    } catch (error) {
      console.error('adminBulkSave error:', error);
      return json({ error: `Error al importar productos: ${String(error?.message || error).slice(0, 240)}` }, 500);
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/images/import-history') return adminListImageImports(env.DB);
  if (request.method === 'GET' && url.pathname === '/api/admin/products/missing-images') return adminMissingImages(env.DB);
  if (request.method === 'DELETE' && url.pathname === '/api/admin/images/import-history') {
    try { return await adminDeleteImageImport(env, body); }
    catch (error) { console.error('adminDeleteImageImport error:', error); return json({ error: 'No se pudieron quitar las imágenes de la importación. ' + String(error?.message || error).slice(0, 180) }, 500); }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/products/images') {
    try {
      return await adminAddImages(env, body);
    } catch (error) {
      console.error('adminAddImages error:', error);
      return json({ error: `Error al asignar imágenes: ${String(error?.message || error).slice(0, 240)}` }, 500);
    }
  }
  if (request.method === 'DELETE' && url.pathname === '/api/admin/products/images/all') {
    if (body.confirm !== 'DELETE_ALL_IMAGES') return json({ error: 'Confirmación inválida.' }, 400);
    try {
      return await adminDeleteAllImages(env);
    } catch (error) {
      console.error('adminDeleteAllImages error:', error);
      return json({ error: `No se pudieron borrar las imágenes: ${String(error?.message || error).slice(0, 220)}` }, 500);
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/products') {
    try {
      return await adminSave(env.DB, body);
    } catch (error) {
      console.error('adminSave error:', error);
      return json({ error: `Error al guardar producto: ${String(error?.message || error).slice(0, 240)}` }, 500);
    }
  }
  if (request.method === 'DELETE' && url.pathname === '/api/admin/products') return adminDelete(env.DB, body.id);
  if (request.method === 'DELETE' && url.pathname === '/api/admin/products/all') {
    if (!env.DB) return json({ error: 'No está disponible la base de datos del catálogo.' }, 503);
    if (body.confirm !== 'DELETE_ALL_PRODUCTS') return json({ error: 'Confirmación inválida.' }, 400);
    const count = await env.DB.prepare('SELECT COUNT(*) AS total FROM products').first();
    await env.DB.prepare('DELETE FROM products').run();
    await refreshCatalogMeta(env.DB);
    return json({ ok: true, deleted: Number(count?.total || 0) });
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/upload-auth') return imageKitUploadAuth(env, body);
  if (request.method === 'POST' && url.pathname === '/api/admin/upload') return uploadImage(env, body);
  if (request.method === 'POST' && url.pathname === '/api/admin/images/github-migrate') {
    try { return await adminMigrateImageKitToGithub(env, body); }
    catch (error) { console.error('adminMigrateImageKitToGithub error:', error); return json({ error: 'Error al migrar imágenes de ImageKit a GitHub. ' + String(error?.message || error).slice(0, 220) }, 500); }
  }
  return json({ error: 'Ruta de administración no encontrada.' }, 404);
}

function productPricingPlan(product) {
  const storedCost = Number(product.cost);
  const usesPriceAsBase = !Number.isFinite(storedCost) || storedCost <= 0;
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const currentCashVariant = variants.find((variant) => /contado|precio único|precio unico/i.test(String(variant.label || '')));
  const currentCreditVariant = variants.find((variant) => /cr[eé]dito/i.test(String(variant.label || '')));
  const currentCash = Number(currentCashVariant?.price) || Number(product.price) || 0;
  const currentCompareAt = Number(product.compareAt) || currentCash;
  const cost = usesPriceAsBase
    ? (currentCompareAt > currentCash ? currentCompareAt : currentCash)
    : storedCost;
  if (!Number.isFinite(cost) || cost <= 0) return null;
  const prices = priceForCost(cost);
  const manualDiscount = currentCompareAt > currentCash;
  const salePrice = manualDiscount
    ? Math.max(1, Math.min(prices.contado - 1, Math.round((prices.contado * currentCash / currentCompareAt) / 100) * 100))
    : prices.contado;
  const hasCredit = Boolean(currentCreditVariant) || Number(product.maxPrice) > currentCash;
  const currentCredit = Number(currentCreditVariant?.price) || Number(product.maxPrice) || currentCash;
  return {
    cost, usesPriceAsBase, cash: salePrice, regularCash: prices.contado,
    credit: hasCredit ? prices.credito : prices.contado,
    hasCredit, manualDiscount,
    currentCash, currentCredit,
    currentCompareAt,
  };
}

async function adminPricingPreview(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const rows = (await db.prepare('SELECT id, data FROM products ORDER BY rowid').all()).results || [];
  const summary = { total: rows.length, eligible: 0, priceBase: 0, withoutCost: 0, changed: 0, tiers: { below200k: 0, from200kTo500k: 0, from500kTo1500k: 0, from1500k: 0 }, examples: [] };
  for (const row of rows) {
    let product;
    try { product = JSON.parse(row.data); } catch { summary.withoutCost += 1; continue; }
    const plan = productPricingPlan(product);
    if (!plan) { summary.withoutCost += 1; continue; }
    summary.eligible += 1;
    if (plan.usesPriceAsBase) summary.priceBase += 1;
    if (plan.cost < 200000) summary.tiers.below200k += 1;
    else if (plan.cost < 500000) summary.tiers.from200kTo500k += 1;
    else if (plan.cost < 1500000) summary.tiers.from500kTo1500k += 1;
    else summary.tiers.from1500k += 1;
    const differs = plan.usesPriceAsBase
      || plan.cash !== plan.currentCash
      || (plan.hasCredit && plan.credit !== plan.currentCredit)
      || plan.regularCash !== plan.currentCompareAt;
    if (differs) summary.changed += 1;
    if (summary.examples.length < 15) {
      summary.examples.push({
        id: row.id, name: clean(product.name, 200), sku: clean(product.sku, 120), cost: plan.cost, usesPriceAsBase: plan.usesPriceAsBase,
        currentCash: plan.currentCash, newCash: plan.cash, regularCash: plan.regularCash,
        currentCredit: plan.hasCredit ? plan.currentCredit : null, newCredit: plan.hasCredit ? plan.credit : null,
      });
    }
  }
  return json(summary);
}

async function adminPricingPreviewSelected(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const skus = [...new Set((Array.isArray(body.skus) ? body.skus : []).map((value) => clean(value, 120).trim().toUpperCase()).filter(Boolean))];
  if (!skus.length || skus.length > 100) return json({ error: 'Envía entre 1 y 100 SKU por consulta.' }, 400);
  const placeholders = skus.map(() => '?').join(', ');
  const rows = (await db.prepare(`SELECT id, data FROM products WHERE UPPER(TRIM(json_extract(data, '$.sku'))) IN (${placeholders})`).bind(...skus).all()).results || [];
  const summary = { total: skus.length, matched: rows.length, missing: Math.max(0, skus.length - rows.length), eligible: 0, priceBase: 0, withoutCost: 0, changed: 0, tiers: { below200k: 0, from200kTo500k: 0, from500kTo1500k: 0, from1500k: 0 }, examples: [] };
  for (const row of rows) {
    let product; try { product = JSON.parse(row.data); } catch { summary.withoutCost += 1; continue; }
    const plan = productPricingPlan(product);
    if (!plan) { summary.withoutCost += 1; continue; }
    summary.eligible += 1;
    if (plan.usesPriceAsBase) summary.priceBase += 1;
    if (plan.cost < 200000) summary.tiers.below200k += 1;
    else if (plan.cost < 500000) summary.tiers.from200kTo500k += 1;
    else if (plan.cost < 1500000) summary.tiers.from500kTo1500000 += 1;
    else summary.tiers.from1500k += 1;
    if (plan.usesPriceAsBase || plan.cash !== plan.currentCash || (plan.hasCredit && plan.credit !== plan.currentCredit) || plan.regularCash !== plan.currentCompareAt) summary.changed += 1;
    if (summary.examples.length < 15) summary.examples.push({ id: row.id, name: clean(product.name, 200), sku: clean(product.sku, 120), cost: plan.cost, usesPriceAsBase: plan.usesPriceAsBase, currentCash: plan.currentCash, newCash: plan.cash, currentCredit: plan.hasCredit ? plan.currentCredit : null, newCredit: plan.hasCredit ? plan.credit : null });
  }
  return json(summary);
}

async function adminRepriceSelected(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const skus = [...new Set((Array.isArray(body.skus) ? body.skus : []).map((value) => clean(value, 120).trim().toUpperCase()).filter(Boolean))];
  if (!skus.length || skus.length > 100) return json({ error: 'Envía entre 1 y 100 SKU por lote.' }, 400);
  const placeholders = skus.map(() => '?').join(', ');
  const rows = (await db.prepare(`SELECT id, data FROM products WHERE UPPER(TRIM(json_extract(data, '$.sku'))) IN (${placeholders})`).bind(...skus).all()).results || [];
  const updates = [];
  let withoutCost = 0, unchanged = 0;
  for (const row of rows) {
    let product; try { product = JSON.parse(row.data); } catch { withoutCost += 1; continue; }
    const plan = productPricingPlan(product);
    if (!plan) { withoutCost += 1; continue; }
    const variants = Array.isArray(product.variants) ? product.variants.map((variant) => ({ ...variant })) : [];
    const cashIndex = variants.findIndex((variant) => /contado|precio único|precio unico/i.test(String(variant.label || '')));
    const creditIndex = variants.findIndex((variant) => /cr[eé]dito/i.test(String(variant.label || '')));
    if (cashIndex >= 0) variants[cashIndex].price = plan.cash;
    if (creditIndex >= 0) variants[creditIndex].price = plan.credit;
    const changed = plan.usesPriceAsBase || plan.cash !== plan.currentCash || (plan.hasCredit && plan.credit !== plan.currentCredit) || plan.regularCash !== plan.currentCompareAt;
    if (!changed) { unchanged += 1; continue; }
    product.price = plan.cash; product.compareAt = plan.regularCash; product.maxPrice = plan.hasCredit ? plan.credit : plan.cash;
    if (variants.length) product.variants = variants;
    product.pricingUpdatedAt = new Date().toISOString();
    updates.push({ id: row.id, data: JSON.stringify(product) });
  }
  if (updates.length) await db.batch(updates.map((item) => db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(item.data, item.id)));
  return json({ ok: true, processed: rows.length, updated: updates.length, unchanged, withoutCost, missing: Math.max(0, skus.length - rows.length) });
}

async function adminRepriceBatch(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(body.limit) || 100)));
  const rows = (await db.prepare('SELECT id, data FROM products ORDER BY rowid LIMIT ? OFFSET ?').bind(limit, offset).all()).results || [];
  const updates = [];
  let withoutCost = 0;
  let unchanged = 0;
  for (const row of rows) {
    let product;
    try { product = JSON.parse(row.data); } catch { withoutCost += 1; continue; }
    const plan = productPricingPlan(product);
    if (!plan) { withoutCost += 1; continue; }
    const variants = Array.isArray(product.variants) ? product.variants.map((variant) => ({ ...variant })) : [];
    const cashIndex = variants.findIndex((variant) => /contado|precio único|precio unico/i.test(String(variant.label || '')));
    const creditIndex = variants.findIndex((variant) => /cr[eé]dito/i.test(String(variant.label || '')));
    if (cashIndex >= 0) variants[cashIndex].price = plan.cash;
    if (creditIndex >= 0) variants[creditIndex].price = plan.credit;
    const changed = plan.usesPriceAsBase
      || plan.cash !== plan.currentCash
      || (plan.hasCredit && plan.credit !== plan.currentCredit)
      || plan.regularCash !== plan.currentCompareAt;
    if (!changed) { unchanged += 1; continue; }
    product.price = plan.cash;
    product.compareAt = plan.regularCash;
    product.maxPrice = plan.hasCredit ? plan.credit : plan.cash;
    product.cost = plan.cost;
    if (variants.length) product.variants = variants;
    product.pricingUpdatedAt = new Date().toISOString();
    updates.push({ id: row.id, data: JSON.stringify(product) });
  }
  if (updates.length) {
    await db.batch(updates.map((item) => db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(item.data, item.id)));
  }
  return json({ ok: true, offset, processed: rows.length, updated: updates.length, unchanged, withoutCost, done: rows.length < limit, nextOffset: offset + rows.length });
}

async function adminListDiscountRules(db) {
  if (!db) return json({ error: 'No está disponible la base de datos del catálogo.' }, 503);
  const row = await db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  let catalog = {};
  try { catalog = row?.data ? JSON.parse(row.data) : {}; } catch { catalog = {}; }
  return json({ rules: Array.isArray(catalog.discountRules) ? catalog.discountRules : [] });
}

async function adminSaveDiscountRules(db, body) {
  if (!db) return json({ error: 'No está disponible la base de datos del catálogo.' }, 503);
  const rows = Array.isArray(body.rules) ? body.rules : [];
  if (rows.length > 200) return json({ error: 'Puedes guardar hasta 200 reglas de descuento.' }, 400);
  const previousRow = await db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  let catalog = {};
  try { catalog = previousRow?.data ? JSON.parse(previousRow.data) : {}; } catch { catalog = {}; }
  const previousRules = Array.isArray(catalog.discountRules) ? catalog.discountRules : [];
  const oldById = new Map(previousRules.map((rule) => [rule.id, rule]));
  const cleaned = [];
  const ids = new Set();
  for (const raw of rows) {
    const rule = raw && typeof raw === 'object' ? raw : {};
    const id = clean(rule.id, 80);
    const name = clean(rule.name, 80);
    const type = String(rule.type || '');
    const percent = Number(rule.percent);
    if (!id || ids.has(id) || !name) return json({ error: 'Cada descuento necesita un nombre y un identificador único.' }, 400);
    if (!['category', 'subcategory', 'product', 'price'].includes(type)) return json({ error: 'El tipo de descuento no es válido.' }, 400);
    if (!Number.isFinite(percent) || percent < 1 || percent > 95) return json({ error: 'El porcentaje debe estar entre 1% y 95%.' }, 400);
    const item = { id, name, type, percent, active: rule.active !== false, createdAt: clean(rule.createdAt, 40) || oldById.get(id)?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
    if (type === 'category') {
      item.category = clean(rule.category, 100);
      if (!item.category) return json({ error: 'Elige la categoría de la promoción.' }, 400);
    }
    if (type === 'subcategory') {
      item.category = clean(rule.category, 100);
      item.subcategory = clean(rule.subcategory, 100);
      if (!item.category || !item.subcategory) return json({ error: 'Elige la categoría y la subcategoría.' }, 400);
    }
    if (type === 'product') {
      item.productId = clean(rule.productId, 120);
      item.sku = clean(rule.sku, 120).trim().toUpperCase();
      item.productLabel = clean(rule.productLabel, 220);
      if (!item.productId && !item.sku) return json({ error: 'Busca y selecciona el producto que recibirá el descuento.' }, 400);
    }
    if (type === 'price') {
      item.minPrice = Number(rule.minPrice);
      item.maxPrice = rule.maxPrice === null || rule.maxPrice === '' || typeof rule.maxPrice === 'undefined' ? null : Number(rule.maxPrice);
      if (!Number.isFinite(item.minPrice) || item.minPrice < 0 || (item.maxPrice !== null && (!Number.isFinite(item.maxPrice) || item.maxPrice < item.minPrice))) return json({ error: 'Revisa el rango de precios de la promoción.' }, 400);
    }
    ids.add(id);
    cleaned.push(item);
  }
  catalog.discountRules = cleaned;
  await db.prepare("INSERT INTO catalog_meta (id, data) VALUES ('catalog', ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").bind(JSON.stringify(catalog)).run();
  return json({ ok: true, rules: cleaned });
}

async function adminCreateCategory(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const name = clean(body.name, 100);
  if (!name) return json({ error: 'Escribe el nombre del catálogo.' }, 400);
  const row = await db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  let catalog = {};
  try { catalog = row?.data ? JSON.parse(row.data) : {}; } catch { catalog = {}; }
  const categories = Array.isArray(catalog.categories) ? catalog.categories : [];
  const existing = categories.find((item) => normalize(item?.name) === normalize(name));
  if (!existing) categories.push({ name });
  catalog.categories = categories;
  catalog.subcategories = catalog.subcategories && typeof catalog.subcategories === 'object' ? catalog.subcategories : {};
  await db.prepare("INSERT INTO catalog_meta (id, data) VALUES ('catalog', ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").bind(JSON.stringify(catalog)).run();
  return json({ ok: true, categories: catalog.categories, subcategoryMap: catalog.subcategories, name: existing?.name || name });
}

async function adminCreateSubcategory(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const categoryName = clean(body.category, 100);
  const name = clean(body.name, 100);
  if (!categoryName || !name) return json({ error: 'Elige un catálogo y escribe el nombre del subcatálogo.' }, 400);
  const row = await db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  let catalog = {};
  try { catalog = row?.data ? JSON.parse(row.data) : {}; } catch { catalog = {}; }
  const categories = Array.isArray(catalog.categories) ? catalog.categories : [];
  const parent = categories.find((item) => normalize(item?.name) === normalize(categoryName));
  if (!parent) return json({ error: 'Ese catálogo no existe. Créalo primero.' }, 404);
  const map = catalog.subcategories && typeof catalog.subcategories === 'object' ? catalog.subcategories : {};
  const key = parent.name;
  const values = Array.isArray(map[key]) ? map[key] : [];
  const existing = values.find((item) => normalize(item) === normalize(name));
  if (!existing) values.push(name);
  map[key] = values;
  catalog.categories = categories;
  catalog.subcategories = map;
  await db.prepare("INSERT INTO catalog_meta (id, data) VALUES ('catalog', ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").bind(JSON.stringify(catalog)).run();
  return json({ ok: true, categories, subcategoryMap: map, category: key, name: existing || name });
}

async function adminList(db, url, env) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const allProducts = (await db.prepare('SELECT data FROM products').all()).results.map((row) => normalizeAvailability(JSON.parse(row.data)));
  let products = allProducts;
  const id = url.searchParams.get('id');
  const q = normalize(url.searchParams.get('q') || '');
  const category = url.searchParams.get('category') || '';
  const subcategory = url.searchParams.get('subcategory') || '';
  const filter = url.searchParams.get('filter') || '';
  const summary = {
    total: products.length,
    available: products.filter((product) => product.active !== false).length,
    noImage: products.filter((product) => !product.image).length,
  };
  products = products.filter((product) => {
    if (id && product.id !== id) return false;
    if (q && !normalize(`${product.name} ${product.brand || ''} ${product.id} ${product.sku || ''} ${product.reference || ''} ${(product.variants || []).map((variant) => variant.sku || '').join(' ')} ${(product.categories || []).map((cat) => cat.name).join(' ')}`).includes(q)) return false;
    if (category && !(product.categories || []).some((cat) => cat.name === category)) return false;
    if (subcategory) {
      const wantedSubcategory = normalize(subcategory);
      const productCategories = (product.categories || []).map((item) => normalize(item.name));
      const productBrand = normalize(product.brand || '');
      const productName = normalize(product.name || '');
      const matchesSubcategory = productBrand === wantedSubcategory
        || productCategories.includes(wantedSubcategory)
        || productName.includes(wantedSubcategory);
      if (!matchesSubcategory) return false;
    }
    if (filter === 'no-image' && product.image) return false;
    if (filter === 'recent-images') {
      const hasImage = Boolean(product.image || (Array.isArray(product.images) && product.images.some(Boolean)));
      const addedAt = Date.parse(product.imagesAddedAt || '');
      if (!hasImage || !Number.isFinite(addedAt)) return false;
    }
    return true;
  });
  if (filter === 'recent-images') products.sort((a, b) => Date.parse(b.imagesAddedAt) - Date.parse(a.imagesAddedAt));
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  const meta = await db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  const catalog = meta?.data ? JSON.parse(meta.data) : { categories: [] };
  const subcategories = [...new Set(allProducts.map((product) => product.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  return json({ products: products.slice(offset, offset + limit).map((product) => withImageKit(product, env)), total: products.length, offset, limit, categories: catalog.categories || [], subcategories, subcategoryMap: catalog.subcategories || {}, summary });
}

function normalizeMatchCode(value) {
  return String(value || '').toLowerCase().replace(/[_\s]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
}

function productMatchCodes(product) {
  const codes = new Set();
  const add = (value) => { const code = normalizeMatchCode(value); if (code) codes.add(code); };
  add(product.sku);
  add(product.reference);
  add(String(product.id || '').replace(/^import-/, '').replace(/^admin-/, ''));
  for (const variant of product.variants || []) {
    const sku = normalizeMatchCode(variant.sku);
    if (!sku) continue;
    add(sku);
    add(sku.replace(/-(contado|credito|precio-unico)(-credito)?$/, ''));
  }
  return [...codes];
}

async function adminProductCodes(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const rows = (await db.prepare('SELECT data FROM products').all()).results || [];
  const products = rows.map((row) => {
    const product = JSON.parse(row.data);
    const images = Array.isArray(product.images) && product.images.length
      ? product.images.filter(Boolean)
      : (product.image ? [product.image] : []);
    return {
      id: product.id,
      name: product.name || '',
      brand: product.brand || '',
      category: (product.categories || [])[0]?.name || product.category || '',
      imageCount: images.length,
      images,
      importKeys: Array.isArray(product.imageImportKeys) ? product.imageImportKeys : [],
      codes: productMatchCodes(product),
    };
  });
  return json({ products, total: products.length });
}

async function adminListOrders(db, url) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const q = String(url.searchParams.get('q') || '').trim();
  const status = String(url.searchParams.get('status') || '').trim();
  const pattern = `%${q}%`;
  const where = "(? = '' OR status = ?) AND (? = '' OR data LIKE ?)";
  const bindings = [status, status, q, pattern];
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 30));
  const [rows, countRow, statusRows] = await Promise.all([
    db.prepare(`SELECT data FROM orders WHERE ${where} ORDER BY rowid DESC LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all(),
    db.prepare(`SELECT COUNT(*) AS total FROM orders WHERE ${where}`).bind(...bindings).first(),
    db.prepare('SELECT status, COUNT(*) AS total FROM orders GROUP BY status').all(),
  ]);
  const counts = Object.fromEntries((statusRows.results || []).map((row) => [row.status, Number(row.total)]));
  return json({
    orders: (rows.results || []).map((row) => JSON.parse(row.data)),
    total: Number(countRow?.total || 0), offset, limit,
    summary: { total: Object.values(counts).reduce((sum, value) => sum + value, 0), paid: counts.pagado || 0, pending: counts.pendiente || 0 },
  });
}

async function adminDeleteOrder(env, body) {
  const db = env.DB;
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const id = clean(body.id, 120);
  if (!id) return json({ error: 'Falta el número del pedido.' }, 400);
  const row = await db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'No se encontró el pedido.' }, 404);
  const order = JSON.parse(row.data);
  const payment = order.payment || {};
  if (payment.proofUrl && !payment.proofFileId) {
    return json({ error: 'No se borró el pedido porque no tiene guardado el identificador de su captura en ImageKit.' }, 409);
  }
  if (payment.proofFileId) {
    const cleanupError = await deletePaymentProofFile(env, payment.proofFileId);
    if (cleanupError) return json({ error: 'No se borró el pedido; primero debe eliminarse su captura. ' + cleanupError }, 502);
  }
  await ensureOrderOwnersSchema(db);
  const results = await db.batch([
    db.prepare('DELETE FROM orders WHERE id = ?').bind(id),
    db.prepare('DELETE FROM order_owners WHERE order_id = ?').bind(id),
  ]);
  if (!Number(results[0]?.meta?.changes || 0)) return json({ error: 'No se pudo borrar el pedido de la base de datos.' }, 500);
  return json({ ok: true, id, proofDeleted: Boolean(payment.proofFileId) });
}

async function deletePaymentProofFile(env, fileId) {
  if (!env.PAYMENT_IMAGEKIT_PRIVATE_KEY) return 'Falta PAYMENT_IMAGEKIT_PRIVATE_KEY en Cloudflare.';
  try {
    const response = await fetch('https://api.imagekit.io/v1/files/' + encodeURIComponent(fileId), {
      method: 'DELETE', headers: { Authorization: 'Basic ' + btoa(env.PAYMENT_IMAGEKIT_PRIVATE_KEY + ':') },
    });
    if (response.ok || response.status === 404) return '';
    const data = await response.json().catch(() => ({}));
    return 'ImageKit respondió HTTP ' + response.status + (data.message ? ': ' + data.message : '.');
  } catch {
    return 'No se pudo conectar con ImageKit.';
  }
}

async function deleteAllPaymentProofFiles(env) {
  if (!env.PAYMENT_IMAGEKIT_PRIVATE_KEY) return 'No se pudo completar la limpieza de comprobantes de ImageKit: las capturas podrían seguir en ImageKit: falta PAYMENT_IMAGEKIT_PRIVATE_KEY.';
  const folder = '/' + String(env.PAYMENT_IMAGEKIT_FOLDER || '/Comprobantes').replace(/^\/+|\/+$/g, '');
  const authorization = 'Basic ' + btoa(env.PAYMENT_IMAGEKIT_PRIVATE_KEY + ':');
  const fileIds = [];
  let skip = 0;
  try {
    while (skip < 50000) {
      const url = new URL('https://api.imagekit.io/v1/files');
      url.searchParams.set('type', 'file');
      url.searchParams.set('fileType', 'image');
      url.searchParams.set('path', folder);
      url.searchParams.set('limit', '1000');
      url.searchParams.set('skip', String(skip));
      const response = await fetch(url, { headers: { Authorization: authorization } });
      const assets = await response.json().catch(() => []);
      if (!response.ok || !Array.isArray(assets)) return 'No se pudo completar la limpieza de comprobantes de ImageKit: no se pudieron limpiar las capturas de ImageKit.';
      fileIds.push(...assets.filter((asset) => asset?.fileId).map((asset) => asset.fileId));
      if (assets.length < 1000) break;
      skip += assets.length;
    }
    for (let index = 0; index < fileIds.length; index += 1000) {
      const response = await fetch('https://api.imagekit.io/v1/files/batch/deleteByFileIds', {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: fileIds.slice(index, index + 1000) }),
      });
      if (!response.ok) return 'No se pudo completar la limpieza de comprobantes de ImageKit: algunas capturas no se pudieron eliminar de ImageKit.';
    }
    return '';
  } catch {
    return 'No se pudo completar la limpieza de comprobantes de ImageKit: no se pudo conectar con ImageKit para limpiar sus capturas.';
  }
}

async function adminUpdateOrderPaymentStatus(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const id = clean(body.id, 120);
  const paymentStatus = String(body.paymentStatus || '');
  if (!id || !['pagado', 'rechazado'].includes(paymentStatus)) return json({ error: 'Estado de pago inválido.' }, 400);
  const row = await db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'No se encontró el pedido.' }, 404);
  const order = JSON.parse(row.data);
  if (order.status === 'cancelado') return json({ error: 'El pedido está cancelado y no se puede confirmar el pago.' }, 409);
  if (order.cancellationRequest?.status === 'solicitada') return json({ error: 'El cliente solicitó cancelar este pedido. Revisa la solicitud antes de confirmar el pago.' }, 409);
  if (paymentStatus === 'pagado' && !order.payment?.proofUrl) return json({ error: 'El pedido todavía no tiene comprobante.' }, 409);
  const storedPaymentStatus = paymentStatus === 'rechazado' ? 'comprobante_rechazado' : 'pagado';
  order.payment = { ...(order.payment || {}), provider: order.payment?.provider || 'manual', status: storedPaymentStatus, verifiedAt: paymentStatus === 'pagado' ? new Date().toISOString() : null };
  order.status = paymentStatus === 'pagado' ? 'pagado' : 'pendiente';
  await db.prepare('UPDATE orders SET status = ?, data = ? WHERE id = ?').bind(order.status, JSON.stringify(order), id).run();
  return json({ ok: true, order });
}

async function adminUpdateOrderStatus(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const allowed = new Set(['pendiente', 'preparando', 'enviado', 'entregado', 'cancelado']);
  const id = clean(body.id, 120);
  const fulfillmentStatus = String(body.fulfillmentStatus || '');
  if (!id || !allowed.has(fulfillmentStatus)) return json({ error: 'Selecciona un estado de entrega válido.' }, 400);
  const row = await db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'No se encontró el pedido.' }, 404);
  const currentOrder = JSON.parse(row.data);
  if (currentOrder.status === 'cancelado' && fulfillmentStatus !== 'cancelado') return json({ error: 'Un pedido cancelado no puede volver a preparación.' }, 409);
  if (currentOrder.cancellationRequest?.status === 'solicitada' && ['enviado', 'entregado'].includes(fulfillmentStatus)) return json({ error: 'Resuelve la solicitud de cancelación antes de avanzar el pedido.' }, 409);
  const now = new Date().toISOString();
  const order = { ...currentOrder, fulfillmentStatus, fulfillmentUpdatedAt: now };
  let status = currentOrder.status;
  if (fulfillmentStatus === 'cancelado' && currentOrder.status !== 'cancelado') {
    const paid = currentOrder.status === 'pagado' || currentOrder.payment?.status === 'pagado';
    status = 'cancelado';
    order.status = 'cancelado';
    order.canceledAt = order.canceledAt || now;
    order.cancelReason = 'Cancelado por el administrador';
    order.cancellationRequest = order.cancellationRequest?.status === 'solicitada' ? { ...order.cancellationRequest, status: 'aprobada', reviewedAt: now } : (order.cancellationRequest || { status: 'admin_cancelled', reviewedAt: now });
    if (paid) {
      order.refund = order.refund || { status: 'pendiente', amount: Number(order.total) || 0, refundedAmount: 0, payments: [], requestedAt: now };
    } else {
      order.payment = { ...(order.payment || {}), status: 'cancelado' };
      order.refund = order.refund || { status: 'no_aplica', amount: 0, refundedAmount: 0 };
    }
  }
  await db.prepare('UPDATE orders SET status = ?, data = ? WHERE id = ?').bind(status, JSON.stringify(order), id).run();
  return json({ ok: true, order });
}
function priceForCost(cost) {
  const value = Math.max(0, Number(cost) || 0);
  let contado;
  let credito;
  if (value < 200000) { contado = value * 2; credito = value * 2; }
  else if (value < 500000) { contado = value * 1.35; credito = value * 1.4; }
  else if (value < 1500000) { contado = value * 1.3; credito = value * 1.4; }
  else { contado = value * 1.2; credito = value * 1.3; }
  const round = (amount) => Math.round(amount / 100) * 100;
  return { contado: round(contado), credito: round(credito) };
}

function isCellPhoneCategory(productOrNames) {
  const names = Array.isArray(productOrNames)
    ? productOrNames.map((item) => typeof item === 'string' ? item : item?.name || '')
    : [...(Array.isArray(productOrNames?.categories) ? productOrNames.categories : []), productOrNames?.category || ''].map((item) => typeof item === 'string' ? item : item?.name || '');
  return names.some((name) => /^(celulares|iphone|credito android|celulares exhibicion)$/.test(normalize(String(name || '')).replace(/[^a-z0-9 ]/g, '').trim()));
}
function cleanCreditInstallments(rows) {
  if (!Array.isArray(rows)) return [];
  const byCount = new Map();
  for (const row of rows) {
    const count = Math.floor(Number(row?.count));
    const amount = Number(row?.amount ?? row?.price);
    if (count >= 1 && count <= 60 && Number.isFinite(amount) && amount > 0) byCount.set(count, { count, amount: Math.round(amount) });
  }
  return [...byCount.values()].sort((a, b) => a.count - b.count).slice(0, 24);
}

async function adminBulkUpdateProducts(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const rows = Array.isArray(body.products) ? body.products : [];
  if (!rows.length || rows.length > 100) return json({ error: 'Envía entre 1 y 100 filas por lote.' }, 400);
  const normalizedRows = rows.map((row, index) => ({
    row: row && typeof row === 'object' ? row : {},
    sourceRow: Number(row?.sourceRow) || index + 2,
    sku: clean(row?.sku || row?.reference, 120).trim().toUpperCase(),
  }));
  const skus = [...new Set(normalizedRows.map((item) => item.sku).filter(Boolean))];
  let existingBySku = new Map();
  if (skus.length) {
    const placeholders = skus.map(() => '?').join(', ');
    const matches = await db.prepare(
      `SELECT id, data, UPPER(TRIM(json_extract(data, '$.sku'))) AS normalized_sku FROM products WHERE UPPER(TRIM(json_extract(data, '$.sku'))) IN (${placeholders})`,
    ).bind(...skus).all();
    for (const productRow of matches.results || []) {
      const key = String(productRow.normalized_sku || '').trim().toUpperCase();
      if (key && !existingBySku.has(key)) existingBySku.set(key, productRow);
    }
  }
  const results = [];
  const updates = [];
  let unmatched = 0;
  let unchanged = 0;
  let categoriesChanged = false;
  for (const entry of normalizedRows) {
    const { row, sourceRow, sku } = entry;
    if (!sku) { unmatched += 1; results.push({ row: sourceRow, ok: true, skipped: true, reason: 'Falta SKU' }); continue; }
    const match = existingBySku.get(sku);
    if (!match?.id) { unmatched += 1; results.push({ row: sourceRow, ok: true, skipped: true, reason: 'SKU no encontrado' }); continue; }
    let product;
    try { product = JSON.parse(match.data); } catch { results.push({ row: sourceRow, ok: false, error: 'Los datos del producto no se pudieron leer.' }); continue; }
    let changed = false;
    const nonEmpty = (value) => value !== null && value !== undefined && String(value).trim() !== '';
    if (nonEmpty(row.name) && clean(row.name, 200) !== product.name) { product.name = clean(row.name, 200); product.slug = normalize(product.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 160); changed = true; }
    if (nonEmpty(row.description) && clean(row.description, 5000) !== product.description) { product.description = clean(row.description, 5000); changed = true; }
    if (nonEmpty(row.category)) {
      const category = clean(row.category, 100);
      const oldNames = (Array.isArray(product.categories) ? product.categories : []).map((item) => item?.name).filter(Boolean);
      if (oldNames.length !== 1 || normalize(oldNames[0]) !== normalize(category)) {
        const icon = product.categories?.[0]?.icon || '📦';
        product.categories = [{ name: category, icon }];
        product.category = category;
        categoriesChanged = true;
        changed = true;
      }
    }
    const subcategoryValue = clean(row.subcategory || row.brand, 100);
    if (body.applySubcategories && row.hasSubcategory && nonEmpty(subcategoryValue)) {
      if (product.brand !== subcategoryValue || product.subcategory !== subcategoryValue) { product.brand = subcategoryValue; product.subcategory = subcategoryValue; changed = true; }
    } else if (nonEmpty(row.brand) && clean(row.brand, 100) !== product.brand) { product.brand = clean(row.brand, 100); changed = true; }
    if (row.hasActive && nonEmpty(row.active)) {
      const active = !['false', '0', 'no', 'inactivo', 'inactive'].includes(String(row.active).trim().toLowerCase());
      if (active !== (product.active !== false)) {
        product.active = active; product.available = active;
        if (Array.isArray(product.variants)) product.variants = product.variants.map((variant) => ({ ...variant, available: active }));
        changed = true;
      }
    }
    const cost = Number(row.cost);
    const hasCost = Boolean(row.hasCost && Number.isFinite(cost) && cost > 0);
    if (hasCost && Number(product.cost) !== cost) { product.cost = cost; changed = true; }
    if (body.applyPricingTemplate) {
      const base = hasCost ? cost : (row.hasPrice && Number(row.price) > 0 ? Number(row.price) : 0);
      if (base > 0) {
        const pricingSource = { ...product, cost: hasCost ? cost : undefined, price: base, compareAt: base };
        if (Array.isArray(product.variants)) pricingSource.variants = product.variants.map((variant) =>
          /contado|precio unico|precio único/i.test(String(variant.label || '')) ? { ...variant, price: base } : variant);
        const plan = productPricingPlan(pricingSource);
        if (plan) {
          product.price = plan.cash;
          product.compareAt = plan.regularCash;
          product.maxPrice = plan.hasCredit ? plan.credit : plan.cash;
          if (Array.isArray(product.variants)) product.variants = product.variants.map((variant) => {
            const label = String(variant.label || '');
            if (/contado|precio único|precio unico/i.test(label)) return { ...variant, price: plan.cash };
            if (/cr[eé]dito/i.test(label)) return { ...variant, price: plan.credit };
            return variant;
          });
          product.pricingUpdatedAt = new Date().toISOString();
          changed = true;
        }
      }
    } else {
      const cash = row.hasPrice && Number(row.price) > 0 ? Number(row.price) : 0;
      const credit = row.hasCreditPrice && Number(row.creditPrice) > 0 ? Number(row.creditPrice) : 0;
      const discount = row.hasDiscountPrice && Number(row.discountPrice) > 0 ? Number(row.discountPrice) : 0;
      if (cash > 0 || discount > 0) {
        const regular = cash || Number(product.compareAt) || Number(product.price) || 0;
        const sale = discount > 0 ? Math.min(discount, regular || discount) : regular;
        if (sale > 0) { product.price = sale; product.compareAt = regular > sale ? regular : sale; changed = true; }
      }
      if (credit > 0) { product.maxPrice = credit; changed = true; }
      if (Array.isArray(product.variants)) product.variants = product.variants.map((variant) => {
        const label = String(variant.label || '');
        if (cash > 0 && /contado|precio único|precio unico/i.test(label)) return { ...variant, price: discount > 0 ? Math.min(discount, cash) : cash };
        if (credit > 0 && /cr[eé]dito/i.test(label)) return { ...variant, price: credit };
        return variant;
      });
    }
    if (row.hasCreditInstallments && isCellPhoneCategory(product) && Array.isArray(row.creditInstallments)) {
      const installmentValues = cleanCreditInstallments(row.creditInstallments);
      if (installmentValues.length) { product.creditInstallments = installmentValues; changed = true; }
    }
    if (!changed) { unchanged += 1; results.push({ row: sourceRow, ok: true, skipped: true, reason: 'Sin cambios' }); continue; }
    // No se leen ni escriben image, images ni campos de imagen: la asociación de ImageKit queda intacta.
    updates.push({ id: match.id, data: JSON.stringify(product), row: sourceRow });
  }
  if (updates.length) {
    await db.batch(updates.map((item) => db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(item.data, item.id)));
    for (const item of updates) results.push({ row: item.row, ok: true, updated: true, id: item.id });
  }
  if (body.finalBatch && categoriesChanged) await refreshCatalogMeta(db);
  return json({ ok: true, updated: updates.length, unmatched, unchanged, failed: results.filter((item) => !item.ok).length, results });
}

async function adminToggleProductActive(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const id = clean(body.id, 120);
  if (!id || typeof body.active !== 'boolean') return json({ error: 'Indica el producto y su estado.' }, 400);
  const row = await db.prepare('SELECT data FROM products WHERE id = ?').bind(id).first();
  if (!row?.data) return json({ error: 'No se encontró el producto.' }, 404);
  const product = JSON.parse(row.data);
  product.active = body.active;
  product.available = body.active;
  if (Array.isArray(product.variants)) product.variants = product.variants.map((variant) => ({ ...variant, available: body.active }));
  await db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(JSON.stringify(product), id).run();
  await refreshCatalogMeta(db);
  return json({ ok: true, id, active: body.active });
}

async function adminBulkSave(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const rows = Array.isArray(body.products) ? body.products : [];
  if (!rows.length) return json({ error: 'El archivo no contiene productos válidos.' }, 400);
  if (rows.length > 100) return json({ error: 'Puedes importar máximo 100 productos por lote.' }, 400);
  const results = [];
  let skippedBySku = 0;
  let skippedByNameCategory = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const item = rows[index] && typeof rows[index] === 'object' ? { ...rows[index], csrf: body.csrf } : {};
    try {
      // El SKU es la clave principal; si viene vacío, se usa nombre y categoría.
      // La comparación ignora mayúsculas/minúsculas y espacios externos.
      const sku = clean(item.sku || item.reference, 120).trim().toUpperCase();
      const name = clean(item.name, 200).trim().toUpperCase();
      const category = clean(item.category, 100).trim().toUpperCase();
      const existing = await db.prepare(
        "SELECT id FROM products WHERE (? <> '' AND UPPER(TRIM(json_extract(data, '$.sku'))) = ?) OR (? = '' AND ? <> '' AND ? <> '' AND UPPER(TRIM(json_extract(data, '$.name'))) = ? AND UPPER(TRIM(json_extract(data, '$.categories[0].name'))) = ?) LIMIT 1",
      ).bind(sku, sku, sku, name, category, name, category).first();
      if (existing?.id) {
        const duplicateBy = sku ? 'sku' : 'name_category';
        if (duplicateBy === 'sku') skippedBySku += 1;
        else skippedByNameCategory += 1;
        results.push({ row: index + 2, ok: true, skipped: true, duplicateBy, id: existing.id });
        continue;
      }
      const response = await adminSave(db, item, false);
      const data = await response.json();
      if (!response.ok) results.push({ row: index + 2, ok: false, error: data.error || 'Fila inválida.' });
      else results.push({ row: index + 2, ok: true, id: data.product?.id || '' });
    } catch (error) {
      results.push({ row: index + 2, ok: false, error: String(error?.message || error).slice(0, 220) });
    }
  }
  const failed = results.filter((item) => !item.ok);
  const skipped = skippedBySku + skippedByNameCategory;
  const added = results.filter((item) => item.ok && !item.skipped).length;
  if (added) await refreshCatalogMeta(db);
  return json({ ok: failed.length === 0, processed: added, skipped, skippedBySku, skippedByNameCategory, failed: failed.length, results });
}

async function adminSave(db, body, refreshMeta = true) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const name = clean(body.name, 200);
  const category = clean(body.category, 100);
  const requestedPrice = Number(body.price);
  const providedCost = Number(body.cost);
  const hasProvidedCost = Number.isFinite(providedCost) && providedCost > 0;
  const hasCost = hasProvidedCost || (!body.id && Number.isFinite(requestedPrice) && requestedPrice > 0);
  const cost = hasProvidedCost ? providedCost : (hasCost ? requestedPrice : 0);
  const priced = hasCost ? priceForCost(cost) : null;
  const requestedDiscountPrice = Number(body.discountPrice);
  const priceDiscountRatio = !hasProvidedCost && !body.id && priced && requestedDiscountPrice > 0 && requestedDiscountPrice < requestedPrice
    ? requestedDiscountPrice / requestedPrice
    : 1;
  const price = priced
    ? Math.max(1, Math.round((priced.contado * priceDiscountRatio) / 100) * 100)
    : (Number.isFinite(requestedDiscountPrice) && requestedDiscountPrice > 0 ? requestedDiscountPrice : requestedPrice);
  const compareAtPrice = priced
    ? (priceDiscountRatio < 1 ? priced.contado : price)
    : (Number.isFinite(requestedPrice) && requestedPrice > price ? requestedPrice : Number(body.compareAt));
  const offerCredit = body.offerCredit !== false;
  const creditPrice = priced ? priced.credito : (offerCredit ? Number(body.creditPrice || price) : price);
  if (offerCredit && (!Number.isFinite(creditPrice) || creditPrice <= 0)) return json({ error: 'El precio a credito debe ser valido.' }, 400);
  if (!name || !category || !Number.isFinite(price) || price <= 0) return json({ error: 'Nombre, categoría y precio válido son obligatorios.' }, 400);
  const old = body.id ? await db.prepare('SELECT data FROM products WHERE id = ?').bind(body.id).first() : null;
  if (body.id && !old) return json({ error: 'No se encontró el producto.' }, 404);
  const previous = old ? JSON.parse(old.data) : {};
  const active = !['false', '0', 'no', 'inactivo', 'inactive'].includes(String(body.active ?? previous.active ?? true).toLowerCase());
  delete previous.imageBackground;
  delete previous.stock;
  const slug = clean(body.slug, 180) || normalize(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 160);
  const requestedImages = Array.isArray(body.images) ? body.images : null;
  const images = requestedImages
    ? [...new Set(requestedImages.map((item) => clean(item, 2000)).filter(Boolean))].slice(0, 4)
    : (clean(body.image, 2000) ? [clean(body.image, 2000)] : (previous.images?.length ? previous.images.slice(0, 4) : (previous.image ? [previous.image] : [])));
  const requestedPrimary = clean(body.image, 2000);
  const image = requestedPrimary && images.includes(requestedPrimary) ? requestedPrimary : (images[0] || '');
  const previousImages = previous.images?.length ? previous.images.filter(Boolean) : (previous.image ? [previous.image] : []);
  const hasNewImages = images.some((imageUrl) => !previousImages.includes(imageUrl));
  const imagesAddedAt = images.length ? (hasNewImages ? new Date().toISOString() : (previous.imagesAddedAt || '')) : '';
  const cashVariant = previous.variants?.find((variant) => /contado/i.test(variant.label)) || previous.variants?.[0];
  const creditVariant = previous.variants?.find((variant) => /credito/i.test(variant.sku) || /cr.dito/i.test(variant.label));
  const cashSku = cashVariant?.sku || `admin-${crypto.randomUUID().slice(0, 12)}-contado`;
  const paymentVariants = [
    { sku: cashSku, label: 'CONTADO', price, available: active },
    ...(offerCredit ? [{ sku: creditVariant?.sku || `${cashSku}-credito`, label: 'CR\u00c9DITO', price: creditPrice, available: active }] : []),
  ];
  const categoryNames = String(body.categories || category).split(/[,;|]/).map((item) => clean(item, 100)).filter(Boolean);
  const categoryIcon = previous.categories?.find((item) => item.name === categoryNames[0])?.icon || '📦';
  const variants = previous.variants?.length
    ? previous.variants.map((variant, index) => ({ ...variant, ...(index === 0 ? { price } : {}), available: active }))
    : [{ sku: `admin-${crypto.randomUUID().slice(0, 12)}`, label: 'Precio único', price, available: active }];
  const product = {
    ...previous, id: previous.id || `admin-${crypto.randomUUID()}`, slug, name,
    sku: clean(body.sku || body.reference, 120) || previous.sku || '',
    brand: clean(body.brand, 100), description: clean(body.description, 5000), price,
    cost: hasCost ? cost : (Number(previous.cost) || undefined),
    maxPrice: offerCredit ? creditPrice : price, compareAt: Number.isFinite(compareAtPrice) && compareAtPrice > price ? compareAtPrice : (Number(previous.compareAt) || price),
    image, images, imagesAddedAt, categories: categoryNames.map((item) => ({ name: item, icon: previous.categories?.find((cat) => cat.name === item)?.icon || categoryIcon })),
    variations: Array.isArray(body.variations) ? body.variations.map((item) => ({ name: clean(item.name, 100), option: clean(item.option, 180) })).filter((item) => item.name || item.option).slice(0, 2) : (previous.variations || []),
    variationPrice: Number(body.variationPrice) > 0 ? Number(body.variationPrice) : (previous.variationPrice || null),
    active, variants,
    creditInstallments: isCellPhoneCategory(categoryNames) ? (Array.isArray(body.creditInstallments) ? cleanCreditInstallments(body.creditInstallments) : cleanCreditInstallments(previous.creditInstallments)) : [],
    available: active, specs: previous.specs || {}, tags: previous.tags || [], source: previous.source || 'panel-admin',
  };
  product.variants = paymentVariants;
  if (JSON.stringify(images) !== JSON.stringify(previousImages)) delete product.imageImportKeys;
  await db.prepare('INSERT INTO products (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').bind(product.id, JSON.stringify(product)).run();
  if (refreshMeta) await refreshCatalogMeta(db);
  return json({ ok: true, product });
}

async function ensureImageImportSchema(db) {
  if (!db) return;
  if (!imageImportSchemaPromise) {
    imageImportSchemaPromise = db.prepare(`CREATE TABLE IF NOT EXISTS image_imports (
      id TEXT PRIMARY KEY,
      imported_at TEXT NOT NULL,
      zip_name TEXT NOT NULL,
      part_number INTEGER NOT NULL,
      part_count INTEGER NOT NULL,
      apply_template INTEGER NOT NULL DEFAULT 0,
      product_count INTEGER NOT NULL,
      image_count INTEGER NOT NULL,
      items_json TEXT NOT NULL
    )`).run().catch((error) => {
      imageImportSchemaPromise = null;
      throw error;
    });
  }
  return imageImportSchemaPromise;
}

async function adminMissingImages(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const result = await db.prepare(`SELECT id,
      COALESCE(json_extract(data, '$.sku'), '') AS sku,
      COALESCE(json_extract(data, '$.name'), '') AS name,
      COALESCE(json_extract(data, '$.category'), '') AS category,
      COALESCE(json_extract(data, '$.subcategory'), '') AS subcategory
    FROM products
    WHERE COALESCE(json_extract(data, '$.image'), '') = ''
      AND COALESCE(json_array_length(data, '$.images'), 0) = 0
    ORDER BY category COLLATE NOCASE, subcategory COLLATE NOCASE, name COLLATE NOCASE`).all();
  return json({ products: result.results || [] });
}

async function adminListImageImports(db) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureImageImportSchema(db);
  const [batchRows, productRows] = await Promise.all([
    db.prepare('SELECT id, imported_at, zip_name, part_number, part_count, apply_template, product_count, image_count, items_json FROM image_imports ORDER BY imported_at DESC').all(),
    db.prepare("SELECT id, data FROM products WHERE json_extract(data, '$.imagesAddedAt') IS NOT NULL").all(),
  ]);
  const imports = (batchRows.results || []).map((row) => {
    let items = [];
    try { items = JSON.parse(row.items_json || '[]'); } catch { items = []; }
    const unassigned = items.filter((item) => item?.unassigned);
    return {
      id: row.id, importedAt: row.imported_at, zipName: row.zip_name,
      part: Number(row.part_number) || 1, parts: Number(row.part_count) || 1,
      applyTemplate: Boolean(row.apply_template),
      productCount: Number(row.product_count) || 0, imageCount: Number(row.image_count) || 0,
      unassignedCount: unassigned.length, items,
    };
  });
  const legacyByDate = new Map();
  for (const row of productRows.results || []) {
    let product;
    try { product = JSON.parse(row.data); } catch { continue; }
    const images = [...new Set([...(Array.isArray(product.images) ? product.images : []), product.image].filter(Boolean))];
    if (!images.length || product.imageImportBatchId || !Array.isArray(product.imageImportKeys) || !product.imageImportKeys.some(Boolean)) continue;
    const importedAt = String(product.imagesAddedAt || '');
    if (!/^\d{4}-\d{2}-\d{2}/.test(importedAt)) continue;
    const date = importedAt.slice(0, 10);
    const legacy = legacyByDate.get(date) || { key: date, zipName: 'ZIP anterior sin nombre', importedAt, productCount: 0, imageCount: 0, items: [] };
    legacy.productCount += 1;
    legacy.imageCount += images.length;
    legacy.items.push({ id: row.id, name: product.name || '', sku: product.sku || '', importedAt, images: images.map((url, index) => ({ url, importKey: product.imageImportKeys?.[index] || '' })) });
    if (importedAt < legacy.importedAt) legacy.importedAt = importedAt;
    legacyByDate.set(date, legacy);
  }
  const legacy = [...legacyByDate.values()].sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
  for (const group of legacy) group.items.sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
  return json({ imports, legacy });
}

async function adminDeleteImageImport(env, body) {
  const db = env.DB;
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  await ensureImageImportSchema(db);
  let group;
  let isLegacy = false;
  const legacyDate = clean(body.legacyDate, 10);
  if (legacyDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(legacyDate)) return json({ error: 'La fecha de importación no es válida.' }, 400);
    const rows = await db.prepare("SELECT id, data FROM products WHERE json_extract(data, '$.imagesAddedAt') LIKE ? AND json_extract(data, '$.imageImportBatchId') IS NULL").bind(legacyDate + '%').all();
    const items = [];
    for (const row of rows.results || []) {
      try {
        const product = JSON.parse(row.data);
        const images = [...new Set([...(Array.isArray(product.images) ? product.images : []), product.image].filter(Boolean))];
        if (!images.length || !Array.isArray(product.imageImportKeys) || !product.imageImportKeys.some(Boolean)) continue;
        items.push({ id: row.id, images: images.map((url, index) => ({ url, importKey: product.imageImportKeys?.[index] || '' })) });
      } catch { /* omitir fila dañada */ }
    }
    group = { items };
    isLegacy = true;
  } else {
    const batchId = clean(body.batchId, 80);
    if (!batchId) return json({ error: 'Falta seleccionar una importación.' }, 400);
    const row = await db.prepare('SELECT items_json FROM image_imports WHERE id = ?').bind(batchId).first();
    if (!row) return json({ error: 'No se encontró esa importación.' }, 404);
    let items = [];
    try { items = JSON.parse(row.items_json || '[]'); } catch { return json({ error: 'El registro de importación está dañado.' }, 500); }
    group = { id: batchId, items };
  }
  const items = Array.isArray(group.items) ? group.items : [];
  if (!items.length) {
    if (!isLegacy) await db.prepare('DELETE FROM image_imports WHERE id = ?').bind(group.id).run();
    return json({ ok: true, deletedImages: 0, updatedProducts: 0, cleanup: { deleted: 0, failed: 0 } });
  }
  const ids = [...new Set(items.map((item) => clean(item.id, 120)).filter(Boolean))];
  const productRows = [];
  for (let offset = 0; offset < ids.length; offset += 80) {
    const chunk = ids.slice(offset, offset + 80);
    const placeholders = chunk.map(() => '?').join(',');
    const result = await db.prepare('SELECT id, data FROM products WHERE id IN (' + placeholders + ')').bind(...chunk).all();
    productRows.push(...(result.results || []));
  }
  const products = new Map();
  for (const row of productRows) {
    try { products.set(row.id, { row, data: JSON.parse(row.data) }); }
    catch { /* Una fila dañada no bloquea la limpieza de las demás fotos. */ }
  }
  const updates = [];
  const obsolete = new Set();
  let deletedImages = 0;
  let productsWithoutImages = 0;
  for (const item of items) {
    const id = clean(item.id, 120);
    const entry = products.get(id);
    if (!entry) continue;
    const product = entry.data;
    const target = new Set((Array.isArray(item.images) ? item.images : []).map((image) => typeof image === 'string' ? image : image?.url).filter(Boolean));
    if (!target.size) continue;
    const current = [...new Set([...(Array.isArray(product.images) ? product.images : []), product.image].filter(Boolean))];
    const remove = current.filter((url) => target.has(url));
    if (!remove.length) continue; // A later import already replaced these photos.
    remove.forEach((url) => obsolete.add(url));
    const keepWithIndex = current.map((url, index) => ({ url, index })).filter(({ url }) => !target.has(url));
    deletedImages += remove.length;
    if (!keepWithIndex.length) productsWithoutImages += 1;
    product.images = keepWithIndex.map((entry) => entry.url);
    product.image = product.images[0] || '';
    product.imageImportKeys = keepWithIndex.map(({ index }) => product.imageImportKeys?.[index] || '');
    product.imageImportFileIds = keepWithIndex.map(({ index }) => product.imageImportFileIds?.[index] || '');
    if (!product.images.length) {
      delete product.imagesAddedAt;
      delete product.imageImportBatchId;
      delete product.imageImportFileIds;
      delete product.imageImportKeys;
    } else {
      delete product.imageImportBatchId;
    }
    updates.push({ id, data: JSON.stringify(product) });
  }
  for (let offset = 0; offset < updates.length; offset += 100) {
    await db.batch(updates.slice(offset, offset + 100).map((item) =>
      db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(item.data, item.id)));
  }
  if (!isLegacy) await db.prepare('DELETE FROM image_imports WHERE id = ?').bind(group.id).run();
  if (productsWithoutImages) {
    await db.prepare("UPDATE catalog_meta SET data = json_set(data, '$.generatedAt', ?, '$.counts.withImage', MAX(0, COALESCE(json_extract(data, '$.counts.withImage'), 0) - ?)) WHERE id = 'catalog'")
      .bind(new Date().toISOString(), productsWithoutImages).run();
  }
  const cleanup = await deleteReplacedImageKitFiles(env, [...obsolete]);
  return json({ ok: true, deletedImages, updatedProducts: updates.length, cleanup });
}

async function adminAddImages(env, body) {
  const db = env.DB;
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 500);
  const unassignedItems = (Array.isArray(body.unassigned) ? body.unassigned : []).slice(0, 500).map((item) => ({
    unassigned: true,
    code: clean(item.code, 160),
    fileName: clean(item.fileName, 240),
    archivePath: clean(item.archivePath, 500),
    status: clean(item.status, 40),
    message: clean(item.message, 240),
    productName: clean(item.productName, 200),
    productSku: clean(item.productSku, 120),
  }));
  if (!items.length && !unassignedItems.length) return json({ error: 'No hay imágenes para asignar ni archivos pendientes para registrar.' }, 400);
  const safeImageUrl = (value) => {
    const url = clean(value, 2000);
    return /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : '';
  };
  // Lee solo los productos de este lote; evitar una lectura completa del catálogo por cada parte del ZIP.
  const ids = [...new Set(items.map((item) => clean(item.id, 120)).filter(Boolean))];
  const rows = [];
  for (let offset = 0; offset < ids.length; offset += 80) {
    const chunk = ids.slice(offset, offset + 80);
    const placeholders = chunk.map(() => '?').join(',');
    const result = await db.prepare('SELECT id, data FROM products WHERE id IN (' + placeholders + ')').bind(...chunk).all();
    rows.push(...(result.results || []));
  }
  const products = new Map(rows.map((row) => [row.id, JSON.parse(row.data)]));
  const updates = [];
  const results = [];
  const importId = crypto.randomUUID();
  const importedAt = new Date().toISOString();
  const importItems = [];
  const obsoleteImageUrls = new Set();
  const skipped = [];
  let newImageProducts = 0;
  for (const item of items) {
    const id = clean(item.id, 120);
    if (!id) continue;
    const product = products.get(id);
    if (!product) { skipped.push({ id, reason: 'No encontrado' }); continue; }
    const imageItems = (Array.isArray(item.images) ? item.images : []).map((url, index) => ({
      url: safeImageUrl(url),
      importKey: clean(Array.isArray(item.importKeys) ? item.importKeys[index] : '', 80),
      fileId: clean(Array.isArray(item.fileIds) ? item.fileIds[index] : '', 100),
    })).filter((entry) => entry.url).slice(0, 4);
    const additions = [...new Set(imageItems.map((entry) => entry.url))];
    if (!additions.length) { skipped.push({ id, reason: 'Sin imágenes válidas' }); continue; }
    const previous = [...new Set([
      ...(Array.isArray(product.images) ? product.images : []),
      product.image,
    ].filter(Boolean))];
    if (!previous.length) newImageProducts += 1;
    const images = additions;
    for (const oldUrl of previous) {
      if (!images.includes(oldUrl)) obsoleteImageUrls.add(oldUrl);
    }
    product.images = images;
    product.image = images[0];
    product.imageImportKeys = images.map((url) => imageItems.find((entry) => entry.url === url)?.importKey || '');
    product.imageImportFileIds = images.map((url) => imageItems.find((entry) => entry.url === url)?.fileId || '');
    product.imagesAddedAt = importedAt;
    product.imageImportBatchId = importId;
    const fileIds = images.map((url) => imageItems.find((entry) => entry.url === url)?.fileId || '');
    updates.push({ id, data: JSON.stringify(product) });
    results.push({ id, images, fileIds });
    importItems.push({ id, name: clean(product.name, 200), sku: clean(product.sku, 120), images: images.map((url, index) => ({ url, importKey: product.imageImportKeys[index], fileId: fileIds[index] })) });
  }
  if (!updates.length && !unassignedItems.length) return json({ error: 'No se encontraron productos para actualizar.', skipped }, 404);
  await ensureImageImportSchema(db);
  const zipName = clean(body.zipName || 'ZIP sin nombre', 240) || 'ZIP sin nombre';
  const partNumber = Math.max(1, Math.floor(Number(body.part) || 1));
  const partCount = Math.max(partNumber, Math.floor(Number(body.parts) || partNumber));
  const importRecord = db.prepare('INSERT INTO image_imports (id, imported_at, zip_name, part_number, part_count, apply_template, product_count, image_count, items_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(importId, importedAt, zipName, partNumber, partCount, body.applyTemplate ? 1 : 0, importItems.length, importItems.reduce((sum, item) => sum + item.images.length, 0), JSON.stringify([...importItems, ...unassignedItems]));
  for (let index = 0; index < updates.length; index += 100) {
    const statements = updates.slice(index, index + 100).map((item) =>
      db.prepare('UPDATE products SET data = ? WHERE id = ?').bind(item.data, item.id));
    if (index + 100 >= updates.length) statements.push(importRecord);
    await db.batch(statements);
  }
  if (!updates.length) await db.batch([importRecord]);
  // Solo se modifica una fila de metadatos; no se vuelve a leer todo el catálogo.
  await db.prepare("UPDATE catalog_meta SET data = json_set(data, '$.generatedAt', ?, '$.counts.withImage', COALESCE(json_extract(data, '$.counts.withImage'), 0) + ?) WHERE id = 'catalog'")
    .bind(new Date().toISOString(), newImageProducts).run();

  // Se actualiza primero el catálogo. Solo entonces se borran archivos antiguos
  // que pertenezcan a la carpeta ImageKit configurada para esta tienda.
  const cleanup = await deleteReplacedImageKitFiles(env, [...obsoleteImageUrls]);
  return json({ ok: true, updated: results.length, results, skipped, unassigned: unassignedItems.length, cleanup });
}

async function deleteReplacedImageKitFiles(env, imageUrls) {
  const endpoint = String(env.IMAGEKIT_URL_ENDPOINT || 'https://ik.imagekit.io/eayqxn9lnz').replace(/\/+$/, '');
  const folder = `/${String(env.IMAGEKIT_FOLDER || '/Latiendadealex').replace(/^\/+|\/+$/g, '')}`;
  const endpointUrl = new URL(endpoint);
  const folderPrefix = `${endpointUrl.pathname.replace(/\/+$/, '')}${folder}/`;
  const targetNames = new Set();

  for (const value of imageUrls) {
    try {
      const url = new URL(value);
      const path = decodeURIComponent(url.pathname);
      if (url.origin !== endpointUrl.origin || !path.startsWith(folderPrefix)) continue;
      const name = path.slice(folderPrefix.length);
      if (name && !name.includes('/')) targetNames.add(name);
    } catch { /* enlaces externos o inválidos: no se borran */ }
  }
  if (!targetNames.size) return { deleted: 0, failed: 0 };
  if (!env.IMAGEKIT_PRIVATE_KEY) {
    return { deleted: 0, failed: targetNames.size, warning: 'Falta IMAGEKIT_PRIVATE_KEY; las fotos antiguas siguen en ImageKit.' };
  }

  const authorization = `Basic ${btoa(`${env.IMAGEKIT_PRIVATE_KEY}:`)}`;
  const fileIds = new Set();
  const pageSize = 1000;
  let skip = 0;
  try {
    while (skip < 50000 && fileIds.size < targetNames.size) {
      const listUrl = new URL('https://api.imagekit.io/v1/files');
      listUrl.searchParams.set('type', 'file');
      listUrl.searchParams.set('fileType', 'image');
      listUrl.searchParams.set('path', `${folder}/`);
      listUrl.searchParams.set('limit', String(pageSize));
      listUrl.searchParams.set('skip', String(skip));
      const response = await fetch(listUrl, { headers: { Authorization: authorization } });
      const assets = await response.json().catch(() => []);
      if (!response.ok || !Array.isArray(assets)) {
        return { deleted: 0, failed: targetNames.size, warning: assets?.message || 'ImageKit no permitió consultar las fotos anteriores.' };
      }
      for (const asset of assets) {
        if (asset?.fileId && targetNames.has(asset.name)) fileIds.add(asset.fileId);
      }
      if (assets.length < pageSize) break;
      skip += assets.length;
    }

    const ids = [...fileIds];
    let deleted = 0;
    for (let index = 0; index < ids.length; index += 100) {
      const batchIds = ids.slice(index, index + 100);
      const response = await fetch('https://api.imagekit.io/v1/files/batch/deleteByFileIds', {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: batchIds }),
      });
      const result = await response.json().catch(() => ({}));
      const removed = new Set(result.successfullyDeletedFileIds || []);
      deleted += removed.size;
    }
    const failed = Math.max(0, targetNames.size - deleted);
    return {
      deleted,
      failed,
      ...(failed ? { warning: 'Algunas fotos anteriores no se pudieron borrar de ImageKit.' } : {}),
    };
  } catch (error) {
    return {
      deleted: 0,
      failed: targetNames.size,
      warning: String(error?.message || 'No se pudo contactar ImageKit.'),
    };
  }
}

async function adminDeleteAllImages(env) {
  if (!env.DB) return json({ error: 'Falta vincular la base de datos del catálogo.' }, 503);
  if (!env.GITHUB_TOKEN) return json({ error: 'Falta el secreto GITHUB_TOKEN para borrar las imágenes del repositorio.' }, 503);

  if (env.IMAGEKIT_PRIVATE_KEY) {
    const folder = `/${String(env.IMAGEKIT_FOLDER || '/Latiendadealex').replace(/^\/+|\/+$/g, '')}`;
    const authorization = `Basic ${btoa(`${env.IMAGEKIT_PRIVATE_KEY}:`)}`;
    const listUrl = new URL('https://api.imagekit.io/v1/files');
    listUrl.searchParams.set('type', 'file');
    listUrl.searchParams.set('fileType', 'image');
    listUrl.searchParams.set('path', `${folder}/`);
    listUrl.searchParams.set('limit', '100');
    listUrl.searchParams.set('skip', '0');
    const listResponse = await fetch(listUrl, { headers: { Authorization: authorization } });
    const assets = await listResponse.json().catch(() => []);
    if (!listResponse.ok || !Array.isArray(assets)) return json({ error: assets?.message || 'ImageKit no permitió consultar la carpeta anterior.' }, 502);
    const fileIds = [...new Set(assets.filter((asset) => asset?.type === 'file' && asset.fileType === 'image' && asset.fileId).map((asset) => asset.fileId))];
    if (fileIds.length) {
      const deleteResponse = await fetch('https://api.imagekit.io/v1/files/batch/deleteByFileIds', {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds }),
      });
      const result = await deleteResponse.json().catch(() => ({}));
      const deletedIds = new Set(result.successfullyDeletedFileIds || []);
      if (!deleteResponse.ok || (result.errors || []).length || deletedIds.size !== fileIds.length) {
        return json({ error: result.errors?.[0]?.error || result.message || 'ImageKit no pudo borrar todas las imágenes anteriores.', deletedImages: deletedIds.size }, 502);
      }
      return json({ ok: true, done: false, deletedImages: deletedIds.size, source: 'imagekit' });
    }
  }

  const owner = 'esteban456';
  const repo = 'Latiendadealex';
  const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + env.GITHUB_TOKEN, 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' };
  const gh = async (path, options = {}) => {
    const response = await fetch('https://api.github.com' + path, { ...options, headers: { ...headers, ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('GitHub HTTP ' + response.status + ': ' + String(data.message || 'Error de GitHub').slice(0, 180));
    return data;
  };
  let mediaRef = null;
  try { mediaRef = await gh('/repos/' + owner + '/' + repo + '/git/ref/heads/media'); }
  catch (error) { if (!String(error?.message || error).includes('HTTP 404')) return json({ error: 'No se pudo consultar el repositorio de imágenes. ' + String(error?.message || error) }, 502); }
  if (mediaRef) {
    const current = await gh('/repos/' + owner + '/' + repo + '/git/commits/' + mediaRef.object.sha);
    const treeResult = await gh('/repos/' + owner + '/' + repo + '/git/trees/' + current.tree.sha + '?recursive=1');
    if (treeResult.truncated) return json({ error: 'El árbol de GitHub es demasiado grande para borrar de una sola vez.' }, 413);
    const imagePaths = (treeResult.tree || []).filter((item) => item.type === 'blob' && item.path.startsWith('media/'));
    if (imagePaths.length) {
      const tree = await gh('/repos/' + owner + '/' + repo + '/git/trees', {
        method: 'POST',
        body: JSON.stringify({ base_tree: current.tree.sha, tree: imagePaths.map((item) => ({ path: item.path, mode: '100644', type: 'blob', sha: null })) }),
      });
      const commit = await gh('/repos/' + owner + '/' + repo + '/git/commits', {
        method: 'POST',
        body: JSON.stringify({ message: 'Remove store image files', tree: tree.sha, parents: [mediaRef.object.sha] }),
      });
      await gh('/repos/' + owner + '/' + repo + '/git/refs/heads/media', { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) });
    }
  }

  const rows = (await env.DB.prepare('SELECT id, data FROM products').all()).results || [];
  const updates = rows.map((row) => {
    const product = JSON.parse(row.data);
    product.image = '';
    product.images = [];
    delete product.imageImportKeys;
    delete product.imagesAddedAt;
    return { id: row.id, data: JSON.stringify(product) };
  });
  for (let index = 0; index < updates.length; index += 100) {
    await env.DB.batch(updates.slice(index, index + 100).map((item) =>
      env.DB.prepare('UPDATE products SET data = ? WHERE id = ?').bind(item.data, item.id)));
  }
  await refreshCatalogMeta(env.DB);
  return json({ ok: true, done: true, deletedImages: 0, productsUpdated: updates.length });
}
function normalizeCategoryImageKey(value) { return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ''); }

async function adminSaveBannerImage(env, body) {
  const db = env.DB;
  if (!db) return json({ error: 'No está disponible la base de datos D1.' }, 503);
  let image = '';
  try {
    const parsed = new URL(String(body.image || ''));
    const imageKitEndpoint = new URL(String(env.IMAGEKIT_URL_ENDPOINT || 'https://ik.imagekit.io/eayqxn9lnz'));
    const isImageKit = parsed.protocol === 'https:' && parsed.origin === imageKitEndpoint.origin;
    const isGithubMedia = parsed.protocol === 'https:' && parsed.origin === 'https://raw.githubusercontent.com'
      && parsed.pathname.startsWith('/esteban456/Latiendadealex/media/');
    if (!isImageKit && !isGithubMedia) throw new Error();
    image = parsed.href;
  } catch { return json({ error: 'La imagen debe venir de ImageKit durante la migración o del repositorio de medios de GitHub.' }, 400); }
  const row = await db.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  let catalog = {};
  try { catalog = row?.data ? JSON.parse(row.data) : {}; } catch { catalog = {}; }
  const previous = catalog.bannerImage || '';
  catalog.bannerImage = image;
  await db.prepare("INSERT INTO catalog_meta (id, data) VALUES ('catalog', ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").bind(JSON.stringify(catalog)).run();
  const cleanup = previous && previous !== image ? await deleteReplacedImageKitFiles(env, [previous]) : { deleted: 0, failed: 0 };
  return json({ ok: true, image, cleanup });
}

async function adminSaveCategoryImage(env, body) {
  if (!env.DB) return json({ error: 'No está disponible la base de datos D1.' }, 503);
  const name = clean(body.name, 100);
  if (!name) return json({ error: 'Elige un catálogo.' }, 400);
  const row = await env.DB.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first();
  let catalog = {};
  try { catalog = row?.data ? JSON.parse(row.data) : {}; } catch { catalog = {}; }
  const categories = Array.isArray(catalog.categories) ? catalog.categories : [];
  const categoryKey = normalizeCategoryImageKey(name);
  const matches = categories.filter((item) => normalizeCategoryImageKey(item?.name) === categoryKey);
  const category = matches.find((item) => item?.image) || matches[0] || { name };
  const uploadedResponse = await uploadImage(env, body);
  const uploaded = await uploadedResponse.json().catch(() => ({}));
  if (!uploadedResponse.ok || !uploaded.image) return json({ error: uploaded.error || 'ImageKit no pudo guardar la imagen.' }, uploadedResponse.status || 502);
  const previousImages = [...new Set(matches.map((item) => item?.image).filter((image) => image && image !== uploaded.image))];
  category.name = name;
  category.image = uploaded.image;
  const mergedCategories = [];
  let inserted = false;
  for (const item of categories) {
    if (normalizeCategoryImageKey(item?.name) === categoryKey) {
      if (!inserted) { mergedCategories.push(category); inserted = true; }
      continue;
    }
    mergedCategories.push(item);
  }
  if (!inserted) mergedCategories.push(category);
  catalog.categories = mergedCategories;
  await env.DB.prepare("INSERT INTO catalog_meta (id, data) VALUES ('catalog', ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").bind(JSON.stringify(catalog)).run();
  const cleanup = previousImages.length ? await deleteReplacedImageKitFiles(env, previousImages) : { deleted: 0, failed: 0 };
  return json({ ok: true, name: category.name, image: category.image, cleanup });
}

async function adminSaveImageKitPublicKey(db, body) {
  if (!db) return json({ error: 'No está disponible la base de datos D1.' }, 503);
  const publicKey = String(body.publicKey || '').trim();
  if (!/^public_[A-Za-z0-9_-]{8,250}$/.test(publicKey)) return json({ error: 'La clave debe ser la clave pública de ImageKit y empezar por public_.' }, 400);
  await db.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  await db.prepare("INSERT INTO app_settings (key, value) VALUES ('imagekit_public_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(publicKey).run();
  return json({ ok: true });
}

async function getImageKitPublicKey(env) {
  if (env.IMAGEKIT_PUBLIC_KEY) return String(env.IMAGEKIT_PUBLIC_KEY).trim();
  if (!env.DB) return '';
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'imagekit_public_key'").first();
    return String(row?.value || '').trim();
  } catch (error) {
    console.error('getImageKitPublicKey error:', error);
    return '';
  }
}

async function imageKitUploadAuth(env, body) {
  if (!env.IMAGEKIT_PRIVATE_KEY) return json({ error: 'Configura IMAGEKIT_PRIVATE_KEY en los secretos de Cloudflare.' }, 503);
  const publicKey = await getImageKitPublicKey(env);
  if (!publicKey) return json({ error: 'Configura la clave pública de ImageKit en Admin → Más opciones → Configurar ImageKit.' }, 503);
  const count = Math.min(200, Math.max(1, Math.floor(Number(body.count) || 1)));
  const expire = Math.floor(Date.now() / 1000) + 55 * 60;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.IMAGEKIT_PRIVATE_KEY),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const uploads = await Promise.all(Array.from({ length: count }, async () => {
    const token = crypto.randomUUID();
    const signatureBytes = new Uint8Array(await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(token + expire),
    ));
    const signature = [...signatureBytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return { token, expire, signature };
  }));
  return json({
    publicKey,
    folder: env.IMAGEKIT_FOLDER || '/Latiendadealex',
    uploads,
  });
}

async function getOrCreateGitHubMediaRef(gh, owner, repo) {
  const refPath = '/repos/' + owner + '/' + repo + '/git/ref/heads/media';
  try { return await gh(refPath); }
  catch (error) {
    if (!String(error?.message || error).includes('HTTP 404')) throw error;
    const main = await gh('/repos/' + owner + '/' + repo + '/git/ref/heads/main');
    try {
      await gh('/repos/' + owner + '/' + repo + '/git/refs', {
        method: 'POST',
        body: JSON.stringify({ ref: 'refs/heads/media', sha: main.object.sha }),
      });
    } catch (createError) {
      if (!String(createError?.message || createError).includes('HTTP 422')) throw createError;
    }
    return await gh(refPath);
  }
}

async function uploadImage(env, body) {
  if (!env.GITHUB_TOKEN) return json({ error: 'Falta el secreto GITHUB_TOKEN en Cloudflare para subir imágenes.' }, 503);
  const match = String(body.dataUrl || '').match(/^data:image\/webp;base64,([a-zA-Z0-9+/=]+)$/);
  if (!match) return json({ error: 'Formato de imagen no compatible. Sube una imagen JPG, PNG o WebP.' }, 400);
  const binary = atob(match[1]);
  if (!binary.length || binary.length > 4 * 1024 * 1024) return json({ error: 'La imagen debe pesar menos de 4 MB.' }, 413);
  const owner = 'esteban456';
  const repo = 'Latiendadealex';
  const filePath = 'media/uploads/producto-' + crypto.randomUUID() + '.webp';
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + env.GITHUB_TOKEN,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
  const gh = async (path, options = {}) => {
    const response = await fetch('https://api.github.com' + path, { ...options, headers: { ...headers, ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('GitHub HTTP ' + response.status + ': ' + String(data.message || 'Error de GitHub').slice(0, 180));
    return data;
  };
  try {
    await getOrCreateGitHubMediaRef(gh, owner, repo);
    await gh('/repos/' + owner + '/' + repo + '/contents/' + filePath.split('/').map(encodeURIComponent).join('/'), {
      method: 'PUT',
      body: JSON.stringify({ message: 'Add store image ' + filePath.split('/').pop(), content: match[1], branch: 'media' }),
    });
    const image = 'https://raw.githubusercontent.com/' + owner + '/' + repo + '/media/' + filePath.split('/').map(encodeURIComponent).join('/');
    return json({ image });
  } catch (error) {
    console.error('GitHub image upload:', String(error?.message || error).slice(0, 220));
    return json({ error: 'GitHub no pudo guardar la imagen. ' + String(error?.message || error).slice(0, 180) }, 502);
  }
}

async function adminMigrateImageKitToGithub(env, body) {
  if (!env.IMAGEKIT_PRIVATE_KEY) return json({ error: 'Configura IMAGEKIT_PRIVATE_KEY en los secretos de Cloudflare.' }, 503);
  if (!env.GITHUB_TOKEN) return json({ error: 'Falta el secreto GITHUB_TOKEN en Cloudflare. Se necesita Contents: Read and write para esteban456/Latiendadealex.' }, 503);
  if (!env.DB) return json({ error: 'Falta vincular la base de datos D1 para actualizar las imágenes del catálogo.' }, 503);

  const rootFolder = '/' + String(env.IMAGEKIT_FOLDER || '/Latiendadealex').replace(/^\/+|\/+$/g, '');
  const requestedFolder = String(body.folderPath || rootFolder).replace(/\/+/g, '/').replace(/\/$/, '') || '/';
  if (requestedFolder !== rootFolder && !requestedFolder.startsWith(rootFolder + '/')) {
    return json({ error: 'La carpeta debe estar dentro de la carpeta configurada de ImageKit.' }, 400);
  }
  const skip = Math.max(0, Math.floor(Number(body.skip) || 0));
  const batchSize = 1;
  const folderPageSize = 100;
  const maxFileBytes = 6 * 1024 * 1024;
  const imageKitAuth = 'Basic ' + btoa(env.IMAGEKIT_PRIVATE_KEY + ':');
  const imageKitList = async (type, limit, offset) => {
    const url = new URL('https://api.imagekit.io/v1/files');
    url.searchParams.set('path', requestedFolder);
    url.searchParams.set('type', type);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('skip', String(offset));
    if (type === 'file') url.searchParams.set('fileType', 'image');
    const response = await fetch(url, { headers: { Authorization: imageKitAuth } });
    const data = await response.json().catch(() => []);
    if (!response.ok || !Array.isArray(data)) {
      throw new Error('ImageKit no pudo listar ' + requestedFolder + ' (HTTP ' + response.status + ').');
    }
    return data;
  };
  const folderSkip = Math.max(0, Math.floor(Number(body.folderSkip) || 0));
  const mapChildFolders = (folders) => folders.map((folder) => {
    const path = String(folder.folderPath || '');
    if (path) return path.replace(/\/+/g, '/').replace(/\/$/, '');
    return requestedFolder.replace(/\/$/, '') + '/' + String(folder.name || '').replace(/^\/+|\/+$/g, '');
  }).filter((path) => path && path !== requestedFolder && path.startsWith(rootFolder + '/'));

  if (body.listFoldersOnly === true) {
    try {
      const folders = await imageKitList('folder', folderPageSize, folderSkip);
      return json({
        ok: true, rootFolder, folderPath: requestedFolder, childFolders: mapChildFolders(folders),
        folderScanDone: folders.length < folderPageSize, nextFolderOffset: folderSkip + folders.length,
      });
    } catch (error) {
      return json({ error: 'No se pudieron listar subcarpetas de ImageKit. ' + String(error?.message || error) }, 502);
    }
  }

  let files;
  try { files = await imageKitList('file', batchSize, skip); }
  catch (error) { return json({ error: String(error?.message || error) }, 502); }

  let childFolders = [];
  let folderScanDone = true;
  let nextFolderOffset = 0;
  if (skip === 0) {
    try {
      const folders = await imageKitList('folder', folderPageSize, 0);
      childFolders = mapChildFolders(folders);
      folderScanDone = folders.length < folderPageSize;
      nextFolderOffset = folders.length;
    } catch (error) {
      return json({ error: 'No se pudieron listar subcarpetas de ImageKit. ' + String(error?.message || error) }, 502);
    }
  }

  if (!files.length) {
    return json({
      ok: true, rootFolder, folderPath: requestedFolder, nextSkip: skip, folderDone: true,
      childFolders, folderScanDone, nextFolderOffset, processed: 0, skipped: [],
      message: 'No quedan imágenes en esta carpeta.',
    });
  }

  const owner = 'esteban456';
  const repo = 'Latiendadealex';
  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + env.GITHUB_TOKEN,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
  const gh = async (path, options = {}) => {
    const response = await fetch('https://api.github.com' + path, { ...options, headers: { ...ghHeaders, ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error('GitHub HTTP ' + response.status + ': ' + String(data.message || 'Error de GitHub').slice(0, 200));
    }
    return data;
  };
  try { await getOrCreateGitHubMediaRef(gh, owner, repo); }
  catch (error) { return json({ error: 'No se pudo abrir la rama media de GitHub. ' + String(error?.message || error) }, 502); }

  const skipped = [];
  const migratedFiles = [];
  const bytesToBase64 = (bytes) => {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + 0x8000, bytes.length)));
    }
    return btoa(binary);
  };
  const safeSegment = (value) => String(value || '')
    .replace(/[\\?#%]/g, '_')
    .replace(/[\u0000-\u001f]/g, '_')
    .replace(/^\.{1,2}$/, '_');
  const rootRelative = rootFolder.replace(/^\/+/, '');

  for (const file of files) {
    const name = safeSegment(file.name || ('image-' + String(file.fileId || crypto.randomUUID()) + '.img'));
    if (Number(file.size) > maxFileBytes) {
      skipped.push({ name, reason: 'Supera el máximo seguro de 6 MB por archivo.' });
      continue;
    }
    try {
      const sourceUrl = String(file.url || '');
      if (!sourceUrl) throw new Error('ImageKit no entregó la URL del archivo.');
      const imageResponse = await fetch(sourceUrl);
      if (!imageResponse.ok) throw new Error('ImageKit respondió HTTP ' + imageResponse.status + '.');
      const contentLength = Number(imageResponse.headers.get('content-length')) || Number(file.size) || 0;
      if (contentLength > maxFileBytes) throw new Error('Supera el máximo seguro de 6 MB por archivo.');
      const bytes = new Uint8Array(await imageResponse.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > maxFileBytes) throw new Error('La imagen está vacía o supera 6 MB.');

      let relative = String(file.filePath || requestedFolder + '/' + name).replace(/\\/g, '/').replace(/^\/+/, '');
      if (rootRelative && relative.startsWith(rootRelative + '/')) relative = relative.slice(rootRelative.length + 1);
      else if (relative === rootRelative) relative = name;
      relative = relative.split('/').filter((part) => part && part !== '.' && part !== '..').map(safeSegment).join('/');
      if (!relative) relative = name;

      const targetPath = 'media/imagekit/' + relative;
      const encodedPath = targetPath.split('/').map(encodeURIComponent).join('/');
      const encodedContent = bytesToBase64(bytes);
      const rawUrl = 'https://raw.githubusercontent.com/' + owner + '/' + repo + '/media/' + targetPath.split('/').map(encodeURIComponent).join('/');
      const writePayload = { message: 'Migrate ImageKit image ' + name, content: encodedContent, branch: 'media' };
      try {
        await gh('/repos/' + owner + '/' + repo + '/contents/' + encodedPath, {
          method: 'PUT',
          body: JSON.stringify(writePayload),
        });
      } catch (error) {
        if (!String(error?.message || error).includes('HTTP 422')) throw error;
        const existing = await gh('/repos/' + owner + '/' + repo + '/contents/' + encodedPath + '?ref=media');
        if (existing.type !== 'file' || !existing.sha) throw error;
        await gh('/repos/' + owner + '/' + repo + '/contents/' + encodedPath, {
          method: 'PUT',
          body: JSON.stringify({ ...writePayload, sha: existing.sha }),
        });
      }
      migratedFiles.push({ sourceUrl, githubUrl: rawUrl });
    } catch (error) {
      skipped.push({ name, reason: String(error?.message || error).slice(0, 180) });
    }
  }

  let updatedProducts = 0;
  let updatedCatalogSettings = 0;
  const replacements = migratedFiles.filter((item) => item.sourceUrl && item.sourceUrl !== item.githubUrl);
  if (replacements.length) {
    const item = replacements[0];
    const results = await env.DB.batch([
      env.DB.prepare('UPDATE products SET data = replace(data, ?, ?) WHERE instr(data, ?) > 0').bind(item.sourceUrl, item.githubUrl, item.sourceUrl),
      env.DB.prepare('UPDATE catalog_meta SET data = replace(data, ?, ?) WHERE instr(data, ?) > 0').bind(item.sourceUrl, item.githubUrl, item.sourceUrl),
    ]);
    updatedProducts = Number(results[0]?.meta?.changes || 0);
    updatedCatalogSettings = Number(results[1]?.meta?.changes || 0);
  }

  return json({
    ok: true, rootFolder, folderPath: requestedFolder, nextSkip: skip + files.length,
    folderDone: files.length < batchSize, childFolders, folderScanDone, nextFolderOffset,
    processed: migratedFiles.length, updatedProducts, updatedCatalogSettings, skipped,
  });
}

function normalizeAvailability(product) {
  const normalized = { ...product };
  delete normalized.stock;
  const active = !['false', '0', 'no', 'inactivo', 'inactive'].includes(String(product.active ?? true).toLowerCase());
  normalized.active = active;
  normalized.available = active;
  normalized.variants = Array.isArray(product.variants) && product.variants.length
    ? product.variants.map((variant) => ({ ...variant, available: active }))
    : [{ sku: product.sku || '', label: 'Precio único', price: Number(product.price) || 0, available: active }];
  return normalized;
}

function publicCatalogProduct(source, env) {
  const product = withImageKit(source, env);
  const variants = (Array.isArray(product.variants) ? product.variants : []).map((variant) => ({
    sku: String(variant.sku || ''),
    label: String(variant.label || ''),
    price: Number(variant.price) || 0,
    available: variant.available !== false,
  }));
  return {
    id: product.id, slug: product.slug, name: product.name, sku: product.sku || '',
    brand: product.brand || '', description: product.description || '',
    price: Number(product.price) || 0, compareAt: Number(product.compareAt) || 0,
    maxPrice: Number(product.maxPrice) || Number(product.price) || 0,
    image: product.image || '', images: Array.isArray(product.images) ? product.images : [],
    imageBackground: product.imageBackground || '',
    categories: Array.isArray(product.categories) ? product.categories : [],
    variations: Array.isArray(product.variations) ? product.variations : [],
    variationPrice: Number(product.variationPrice) || null,
    variants, active: product.active !== false, available: Boolean(product.available),
    createdAt: product.createdAt || '', sales: Number(product.sales) || 0,
    specs: product.specs && typeof product.specs === 'object' ? product.specs : {},
    tags: Array.isArray(product.tags) ? product.tags : [],
    discount: product.discount ? {
      name: String(product.discount.name || ''),
      percent: Number(product.discount.percent) || 0,
      amount: Number(product.discount.amount) || 0,
      originalPrice: Number(product.discount.originalPrice) || 0,
      price: Number(product.discount.price) || 0,
    } : null,
  };
}

function withImageKit(product, env) {
  product = normalizeAvailability(product);
  const endpoint = String(env.IMAGEKIT_URL_ENDPOINT || 'https://ik.imagekit.io/eayqxn9lnz').replace(/\/+$/, '');
  if (!endpoint) return product;
  const folder = `/${String(env.IMAGEKIT_FOLDER || '/Latiendadealex').replace(/^\/+|\/+$/g, '')}`;
  const mapImage = (image) => {
    if (!image || /^https?:\/\//i.test(image) || image.startsWith('data:')) return image;
    const filename = image.split('/').pop();
    return `${endpoint}${folder}/${encodeURIComponent(filename)}`;
  };
  return { ...product, image: mapImage(product.image), images: Array.isArray(product.images) ? product.images.map(mapImage) : product.images };
}

async function checkout(request, env) {
  if (!env.DB) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const raw = await readJson(request);
  const requestedItems = Array.isArray(raw.items) ? raw.items : [];
  if (!requestedItems.length) return json({ error: 'El carrito está vacío.' }, 400);
  if (requestedItems.length > 50) return json({ error: 'El pedido supera el máximo de 50 líneas.' }, 400);
  const productIds = [...new Set(requestedItems.map((item) => clean(item?.id, 120)).filter(Boolean))];
  if (!productIds.length) return json({ error: 'El carrito no contiene productos válidos.' }, 400);
  const placeholders = productIds.map(() => '?').join(', ');
  const [rows, catalogRow] = await Promise.all([
    env.DB.prepare(`SELECT data FROM products WHERE id IN (${placeholders})`).bind(...productIds).all(),
    env.DB.prepare("SELECT data FROM catalog_meta WHERE id = 'catalog'").first(),
  ]);
  let catalogMeta = {};
  try { catalogMeta = catalogRow?.data ? JSON.parse(catalogRow.data) : {}; } catch { catalogMeta = {}; }
  const rules = Array.isArray(catalogMeta.discountRules) ? catalogMeta.discountRules : [];
  const checkoutProducts = applyCatalogDiscounts((rows.results || []).map((row) => normalizeAvailability(JSON.parse(row.data))), rules);
  const byId = new Map(checkoutProducts.map((product) => [product.id, product]));
  const lines = [];
  for (const item of requestedItems) {
    const id = clean(item?.id, 120);
    const product = byId.get(id);
    const qtyValue = Number(item?.qty);
    const qty = Math.max(1, Math.min(99, Math.floor(Number.isFinite(qtyValue) ? qtyValue : 1)));
    if (!product) return json({ error: 'Uno de los productos ya no está disponible.' }, 400);
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const requestedSku = String(item?.sku || '').trim();
    let variant;
    if (variants.length) {
      variant = requestedSku
        ? variants.find((candidate) => String(candidate.sku || '') === requestedSku)
        : (variants.length === 1 ? variants[0] : null);
    } else {
      variant = { sku: product.sku || '', label: '', price: product.price, available: product.active !== false };
    }
    if (!variant) return json({ error: `La opción seleccionada de ${product.name} ya no está disponible. Actualiza el carrito.` }, 400);
    if (!variant.available || product.active === false) return json({ error: `${product.name} no está disponible.` }, 400);
    const variantPrice = Number(variant.price);
    const unitPrice = Number.isFinite(variantPrice) && variantPrice > 0 ? variantPrice : Number(product.price);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return json({ error: `El precio de ${product.name} no es válido. Contacta a la tienda.` }, 409);
    lines.push({ product, variant, qty, unitPrice });
  }
  const customer = { name: clean(raw.customer?.name, 120) || 'Cliente', email: clean(raw.customer?.email, 160), phone: clean(raw.customer?.phone, 40), city: clean(raw.customer?.city, 120), address: clean(raw.customer?.address, 200), notes: clean(raw.customer?.notes, 400) };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer.email)) return json({ error: 'Correo electrónico inválido.' }, 400);
  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
  const freeShippingRaw = Number(env.FREE_SHIPPING_FROM ?? 300000);
  const freeShipping = Number.isFinite(freeShippingRaw) && freeShippingRaw > 0 ? freeShippingRaw : 300000;
  const shippingRaw = Number(env.SHIPPING_FLAT ?? 25000);
  const shippingFlat = Number.isFinite(shippingRaw) && shippingRaw >= 0 ? shippingRaw : 25000;
  const shipping = subtotal >= freeShipping ? 0 : shippingFlat;
  const order = {
    id: `ALX-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
    createdAt: new Date().toISOString(), status: 'pendiente', customer,
    lines: lines.map(({ product, variant, qty, unitPrice }) => ({ id: product.id, name: product.name, variant: variant.label, sku: variant.sku, qty, unitPrice, total: unitPrice * qty, image: product.image })),
    subtotal, shipping, total: subtotal + shipping, currency: 'COP',
    payment: { provider: 'manual', status: 'pendiente_comprobante', proofUrl: '', proofFileId: '' },
  };
  const proofToken = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  order.proofTokenHash = await hashPaymentProofToken(proofToken);

  let guestToken = getCookie(request, 'alx_guest_orders') || '';
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(guestToken)) guestToken = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const ownerKeys = [await hashOrderOwnerKey('guest:' + guestToken)];
  const signedInUser = await verifyUserSession(request, env).catch(() => null);
  if (signedInUser?.sub) ownerKeys.push(await hashOrderOwnerKey('account:' + signedInUser.sub));
  await ensureOrderOwnersSchema(env.DB);
  const statements = [
    env.DB.prepare('INSERT INTO orders (id, status, data) VALUES (?, ?, ?)').bind(order.id, order.status, JSON.stringify(order)),
    ...ownerKeys.map((ownerKey) => env.DB.prepare('INSERT OR IGNORE INTO order_owners (owner_key, order_id) VALUES (?, ?)').bind(ownerKey, order.id)),
  ];
  await env.DB.batch(statements);
  const headers = guestToken === getCookie(request, 'alx_guest_orders')
    ? {}
    : { 'Set-Cookie': [cookie('alx_guest_orders', guestToken, request, 60 * 60 * 24 * 365, true)] };
  return json({ manualPayment: true, orderId: order.id, proofToken, total: order.total }, 200, headers);
}
async function ensureOrderOwnersSchema(db) {
  if (!orderOwnersSchemaPromise) {
    orderOwnersSchemaPromise = (async () => {
      await db.prepare('CREATE TABLE IF NOT EXISTS order_owners (owner_key TEXT NOT NULL, order_id TEXT NOT NULL, PRIMARY KEY (owner_key, order_id))').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_order_owners_order_id ON order_owners(order_id)').run();
    })().catch((error) => {
      orderOwnersSchemaPromise = null;
      throw error;
    });
  }
  return orderOwnersSchemaPromise;
}

async function hashOrderOwnerKey(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value || '')));
  return toBase64Url(new Uint8Array(digest));
}

async function claimLegacyOrders(request, env) {
  if (!env.DB) return json({ error: 'No está disponible el historial de pedidos.' }, 503);
  const body = await readJson(request, 200_000);
  const candidates = Array.isArray(body.orders) ? body.orders.slice(0, 50) : [];
  if (!candidates.length) return json({ ok: true, linked: 0 });
  let guestToken = getCookie(request, 'alx_guest_orders') || '';
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(guestToken)) guestToken = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const ownerKeys = [await hashOrderOwnerKey('guest:' + guestToken)];
  const user = await verifyUserSession(request, env);
  if (user?.sub) ownerKeys.push(await hashOrderOwnerKey('account:' + user.sub));
  await ensureOrderOwnersSchema(env.DB);
  let linked = 0;
  for (const candidate of candidates) {
    const id = clean(candidate?.id, 120);
    const token = String(candidate?.proofToken || '');
    if (!id || token.length < 32 || token.length > 200) continue;
    const row = await env.DB.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
    if (!row) continue;
    let order;
    try { order = JSON.parse(row.data); } catch { continue; }
    if (!order.proofTokenHash || !constantTimeEqual(await hashPaymentProofToken(token), order.proofTokenHash)) continue;
    const links = ownerKeys.map((ownerKey) =>
      env.DB.prepare('INSERT OR IGNORE INTO order_owners (owner_key, order_id) VALUES (?, ?)').bind(ownerKey, id));
    await env.DB.batch(links);
    linked++;
  }
  return json({ ok: true, linked }, 200, {
    'Set-Cookie': [cookie('alx_guest_orders', guestToken, request, 60 * 60 * 24 * 365, true)],
  });
}

async function listMyOrders(request, env) {
  if (!env.DB) return json({ error: 'No está disponible el historial de pedidos.' }, 503);
  const ownerKeys = [];
  const guestToken = getCookie(request, 'alx_guest_orders') || '';
  if (/^[A-Za-z0-9_-]{40,60}$/.test(guestToken)) ownerKeys.push(await hashOrderOwnerKey('guest:' + guestToken));
  const user = await verifyUserSession(request, env);
  if (user?.sub) ownerKeys.push(await hashOrderOwnerKey('account:' + user.sub));
  if (!ownerKeys.length) return json({ orders: [] });
  await ensureOrderOwnersSchema(env.DB);
  const placeholders = ownerKeys.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    `SELECT o.data FROM order_owners m JOIN orders o ON o.id = m.order_id WHERE m.owner_key IN (${placeholders}) ORDER BY o.rowid DESC LIMIT 100`,
  ).bind(...ownerKeys).all();
  const seen = new Set();
  const orders = (rows.results || []).map((row) => JSON.parse(row.data))
    .filter((order) => { if (seen.has(order.id)) return false; seen.add(order.id); return true; })
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, 50)
    .map(publicOrder);
  return json({ orders });
}

async function cancelMyOrder(request, env) {
  if (!env.DB) return json({ error: 'No está disponible el historial de pedidos.' }, 503);
  let origin = '';
  try { origin = new URL(request.headers.get('Origin') || '').origin; } catch {}
  if (!origin || origin !== new URL(request.url).origin) return json({ error: 'No se pudo verificar el origen de la solicitud.' }, 403);
  const body = await readJson(request, 10_000);
  const id = clean(body.id, 120);
  if (!id) return json({ error: 'Falta el número del pedido.' }, 400);

  const ownerKeys = [];
  const guestToken = getCookie(request, 'alx_guest_orders') || '';
  if (/^[A-Za-z0-9_-]{40,60}$/.test(guestToken)) ownerKeys.push(await hashOrderOwnerKey('guest:' + guestToken));
  const user = await verifyUserSession(request, env);
  if (user?.sub) ownerKeys.push(await hashOrderOwnerKey('account:' + user.sub));
  if (!ownerKeys.length) return json({ error: 'No encontramos este pedido asociado a tu navegador o cuenta.' }, 404);

  await ensureOrderOwnersSchema(env.DB);
  const placeholders = ownerKeys.map(() => '?').join(',');
  const query = 'SELECT o.data FROM order_owners m JOIN orders o ON o.id = m.order_id WHERE m.order_id = ? AND m.owner_key IN (' + placeholders + ') LIMIT 1';
  const row = await env.DB.prepare(query).bind(id, ...ownerKeys).first();
  if (!row) return json({ error: 'No encontramos este pedido asociado a tu navegador o cuenta.' }, 404);

  const order = JSON.parse(row.data);
  if (order.status === 'cancelado' || order.fulfillmentStatus === 'cancelado') {
    return json({ ok: true, alreadyCanceled: true, order: publicOrder(order) });
  }
  const fulfillmentStatus = order.fulfillmentStatus || 'pendiente';
  if (!['pendiente', 'preparando'].includes(fulfillmentStatus) || !['pendiente', 'pagado'].includes(order.status)) {
    return json({ error: 'Este pedido ya fue enviado o entregado. Escríbenos por WhatsApp para recibir ayuda.' }, 409);
  }
  if (order.cancellationRequest?.status === 'solicitada') {
    return json({ ok: true, requestOnly: true, alreadyRequested: true, order: publicOrder(order) });
  }

  const paymentStatus = order.payment?.status || '';
  const proofPending = Boolean(order.payment?.proofUrl) && paymentStatus !== 'comprobante_rechazado';
  const isPaid = order.status === 'pagado' || paymentStatus === 'pagado';
  if (isPaid || proofPending) {
    order.cancellationRequest = { status: 'solicitada', requestedAt: new Date().toISOString(), reason: 'Solicitud de cancelación del cliente' };
    const result = await env.DB.prepare("UPDATE orders SET data = ? WHERE id = ? AND status IN ('pendiente', 'pagado')").bind(JSON.stringify(order), id).run();
    if (Number(result.meta?.changes || 0) !== 1) return json({ error: 'El pedido cambió de estado. Actualiza la página e inténtalo de nuevo.' }, 409);
    return json({ ok: true, requestOnly: true, order: publicOrder(order) });
  }

  order.status = 'cancelado';
  order.fulfillmentStatus = 'cancelado';
  order.canceledAt = new Date().toISOString();
  order.cancelReason = 'Cancelado por el cliente';
  order.payment = { ...(order.payment || {}), status: 'cancelado' };
  order.refund = { status: 'no_aplica', amount: 0 };
  const result = await env.DB.prepare("UPDATE orders SET status = 'cancelado', data = ? WHERE id = ? AND status = 'pendiente'").bind(JSON.stringify(order), id).run();
  if (Number(result.meta?.changes || 0) !== 1) return json({ error: 'El pedido cambió de estado. Actualiza la página e inténtalo de nuevo.' }, 409);
  return json({ ok: true, order: publicOrder(order) });
}

async function adminReviewCancellation(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const id = clean(body.id, 120);
  const action = String(body.action || '');
  if (!id || !['approve', 'reject'].includes(action)) return json({ error: 'La acción de cancelación no es válida.' }, 400);
  const row = await db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'No se encontró el pedido.' }, 404);
  const order = JSON.parse(row.data);
  if (order.cancellationRequest?.status !== 'solicitada') return json({ error: 'Este pedido no tiene una solicitud de cancelación pendiente.' }, 409);
  const now = new Date().toISOString();
  if (action === 'reject') {
    order.cancellationRequest = { ...order.cancellationRequest, status: 'rechazada', reviewedAt: now };
    await db.prepare('UPDATE orders SET data = ? WHERE id = ?').bind(JSON.stringify(order), id).run();
    return json({ ok: true, order });
  }
  if (['enviado', 'entregado', 'cancelado'].includes(order.fulfillmentStatus || 'pendiente')) {
    return json({ error: 'El pedido ya fue enviado, entregado o cancelado; no se puede aprobar esta solicitud desde aquí.' }, 409);
  }
  const paid = order.status === 'pagado' || order.payment?.status === 'pagado';
  order.status = 'cancelado';
  order.fulfillmentStatus = 'cancelado';
  order.canceledAt = now;
  order.cancelReason = 'Solicitud del cliente aprobada';
  order.cancellationRequest = { ...order.cancellationRequest, status: 'aprobada', reviewedAt: now };
  if (paid) {
    order.refund = { status: 'pendiente', amount: Number(order.total) || 0, refundedAmount: 0, payments: [], requestedAt: now, method: '', reference: '' };
  } else {
    order.payment = { ...(order.payment || {}), status: 'cancelado' };
    order.refund = { status: 'no_aplica', amount: 0 };
  }
  const result = await db.prepare("UPDATE orders SET status = 'cancelado', data = ? WHERE id = ? AND status IN ('pendiente', 'pagado')").bind(JSON.stringify(order), id).run();
  if (Number(result.meta?.changes || 0) !== 1) return json({ error: 'El estado del pedido cambió. Actualiza la lista e inténtalo de nuevo.' }, 409);
  return json({ ok: true, order, refundRequired: paid });
}

async function adminRegisterRefund(db, body) {
  if (!db) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const id = clean(body.id, 120);
  const method = clean(body.method, 80);
  const reference = clean(body.reference, 120);
  const amount = Number(body.amount);
  if (!id || !method || !reference || !Number.isFinite(amount) || amount <= 0) return json({ error: 'Indica el monto devuelto, el medio y la referencia de la transferencia.' }, 400);
  const row = await db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'No se encontró el pedido.' }, 404);
  const order = JSON.parse(row.data);
  if (order.status !== 'cancelado' || order.refund?.status !== 'pendiente') return json({ error: 'Este pedido no tiene un reembolso pendiente de registrar.' }, 409);
  const refundTotal = Number(order.refund.amount) || Number(order.total) || 0;
  const refundedAmount = Number(order.refund.refundedAmount) || 0;
  const remaining = Math.max(0, refundTotal - refundedAmount);
  if (amount > remaining) return json({ error: 'El valor supera el saldo pendiente de devolución: ' + remaining + ' COP.' }, 400);
  const payments = Array.isArray(order.refund.payments) ? order.refund.payments.slice(0, 19) : [];
  payments.push({ amount, method, reference, processedAt: new Date().toISOString() });
  const totalRefunded = refundedAmount + amount;
  const complete = totalRefunded >= refundTotal;
  order.refund = { ...order.refund, status: complete ? 'completado' : 'pendiente', amount: refundTotal, refundedAmount: totalRefunded, payments, method, reference, processedAt: new Date().toISOString() };
  await db.prepare('UPDATE orders SET data = ? WHERE id = ?').bind(JSON.stringify(order), id).run();
  return json({ ok: true, order, remaining: Math.max(0, refundTotal - totalRefunded) });
}
async function hashPaymentProofToken(token) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(String(token || '')));
  return toBase64Url(new Uint8Array(bytes));
}

async function authorizedProofOrder(db, orderId, token) {
  if (!db) return { error: json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503) };
  const id = clean(orderId, 120);
  if (!id || !token) return { error: json({ error: 'Falta el número del pedido o su código de seguridad.' }, 400) };
  const row = await db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return { error: json({ error: 'No se encontró el pedido.' }, 404) };
  const order = JSON.parse(row.data);
  if (!order.proofTokenHash || !constantTimeEqual(await hashPaymentProofToken(token), order.proofTokenHash)) {
    return { error: json({ error: 'El enlace de comprobante no es válido. Contacta a la tienda.' }, 403) };
  }
  if (order.status === 'pagado') return { error: json({ error: 'Este pedido ya fue confirmado como pagado.' }, 409) };
  return { id, row, order };
}

async function paymentProofAuth(request, env) {
  if (!env.DB) return json({ error: 'No está disponible la base de datos de pedidos.' }, 503);
  if (!env.PAYMENT_IMAGEKIT_PRIVATE_KEY || !env.PAYMENT_IMAGEKIT_PUBLIC_KEY) {
    return json({ error: 'Faltan PAYMENT_IMAGEKIT_PUBLIC_KEY y PAYMENT_IMAGEKIT_PRIVATE_KEY en Cloudflare.' }, 503);
  }
  const body = await readJson(request, 20_000);
  const authorized = await authorizedProofOrder(env.DB, body.orderId, body.proofToken);
  if (authorized.error) return authorized.error;
  if (authorized.order.payment?.proofUrl && authorized.order.payment?.status !== 'comprobante_rechazado') {
    return json({ error: 'Ya recibimos un comprobante para este pedido.' }, 409);
  }
  const token = crypto.randomUUID();
  const expire = Math.floor(Date.now() / 1000) + 10 * 60;
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.PAYMENT_IMAGEKIT_PRIVATE_KEY), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(token + expire)));
  const signature = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return json({ publicKey: env.PAYMENT_IMAGEKIT_PUBLIC_KEY, folder: env.PAYMENT_IMAGEKIT_FOLDER || '/Comprobantes', token, expire, signature });
}

async function attachPaymentProof(request, env) {
  if (!env.DB) return json({ error: 'No está disponible la base de datos de pedidos.' }, 503);
  const body = await readJson(request, 20_000);
  const authorized = await authorizedProofOrder(env.DB, body.orderId, body.proofToken);
  if (authorized.error) return authorized.error;
  const payment = authorized.order.payment || {};
  if (payment.proofUrl && payment.status !== 'comprobante_rechazado') return json({ error: 'Ya recibimos el comprobante de este pedido.' }, 409);
  const fileUrl = clean(body.url, 2000);
  const fileId = clean(body.fileId, 200);
  const endpointValue = String(env.PAYMENT_IMAGEKIT_URL_ENDPOINT || '').replace(/\/+$/, '');
  if (!endpointValue || !fileUrl || !fileId) return json({ error: 'Configura PAYMENT_IMAGEKIT_URL_ENDPOINT y vuelve a enviar la captura.' }, 503);
  let endpoint;
  let uploaded;
  try { endpoint = new URL(endpointValue); uploaded = new URL(fileUrl); } catch { return json({ error: 'El enlace de ImageKit no es válido.' }, 400); }
  const folder = `/${String(env.PAYMENT_IMAGEKIT_FOLDER || '/Comprobantes').replace(/^\/+|\/+$/g, '')}/`;
  const prefix = endpoint.pathname.replace(/\/+$/, '') + folder;
  if (uploaded.origin !== endpoint.origin || !uploaded.pathname.startsWith(prefix)) return json({ error: 'La captura no pertenece a la carpeta de comprobantes de ImageKit.' }, 400);
  authorized.order.payment = { ...payment, provider: 'manual', status: 'comprobante_enviado', proofUrl: fileUrl, proofFileId: fileId, proofSubmittedAt: new Date().toISOString() };
  await env.DB.prepare('UPDATE orders SET data = ? WHERE id = ?').bind(JSON.stringify(authorized.order), authorized.id).run();
  return json({ ok: true, paymentStatus: 'comprobante_enviado' });
}

async function webhook(request, url, env) {
  if (!env.DB) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const raw = await request.text();
  if (env.MP_WEBHOOK_SECRET && !(await verifyPaymentSignature(request, url, env.MP_WEBHOOK_SECRET))) return json({ error: 'Firma inválida.' }, 401);
  let event;
  try { event = JSON.parse(raw || '{}'); } catch { return json({ error: 'Evento inválido.' }, 400); }
  const paymentId = event?.data?.id || url.searchParams.get('data_id') || url.searchParams.get('id');
  if (!paymentId || !env.MP_ACCESS_TOKEN) return json({ received: true });
  const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Bearer ${env.MP_ACCESS_TOKEN}` } });
  if (!response.ok) return json({ received: true });
  const payment = await response.json();
  const id = payment.external_reference || payment.metadata?.orderId;
  if (!id) return json({ received: true });
  const row = await env.DB.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ received: true });
  const order = JSON.parse(row.data);
  if (order.status === 'cancelado') return json({ received: true, ignored: true });
  const approved = payment.status === 'approved';
  order.payment = { provider: 'mercadopago', paymentId: payment.id, status: payment.status, statusDetail: payment.status_detail, paidAt: approved ? new Date().toISOString() : null };
  if (approved) order.status = 'pagado';
  else if (['rejected', 'cancelled'].includes(payment.status)) order.status = 'fallido';
  await env.DB.prepare('UPDATE orders SET status = ?, data = ? WHERE id = ?').bind(order.status, JSON.stringify(order), id).run();
  return json({ received: true });
}

async function saveLead(request, env) {
  if (!env.DB) return json({ error: 'Falta vincular la base de datos D1 (DB).' }, 503);
  const body = await readJson(request);
  const lead = { id: crypto.randomUUID(), at: new Date().toISOString(), name: clean(body.name, 120), email: clean(body.email, 160), phone: clean(body.phone, 40), message: clean(body.message, 600), source: clean(body.source, 60) || 'web' };
  if (!lead.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(lead.email)) return json({ error: 'Correo electrónico inválido.' }, 400);
  await env.DB.prepare('INSERT INTO leads (id, data) VALUES (?, ?)').bind(lead.id, JSON.stringify(lead)).run();
  return json({ ok: true, id: lead.id });
}

async function lookupOrder(request, env) {
  if (!env.DB) return json({ error: 'No está disponible la consulta de pedidos.' }, 503);
  const body = await readJson(request, 10_000);
  const id = clean(body.id, 120);
  const email = clean(body.email, 160).toLowerCase();
  if (!id || !email) return json({ error: 'Escribe el número del pedido y el correo de compra.' }, 400);
  const ownerKeys = [];
  const guestToken = getCookie(request, 'alx_guest_orders') || '';
  if (/^[A-Za-z0-9_-]{40,60}$/.test(guestToken)) ownerKeys.push(await hashOrderOwnerKey('guest:' + guestToken));
  const user = await verifyUserSession(request, env).catch(() => null);
  if (user?.sub) ownerKeys.push(await hashOrderOwnerKey('account:' + user.sub));
  if (!ownerKeys.length) return json({ error: 'No encontramos un pedido asociado a este navegador o cuenta.' }, 404);
  await ensureOrderOwnersSchema(env.DB);
  const placeholders = ownerKeys.map(() => '?').join(', ');
  const row = await env.DB.prepare(
    `SELECT o.data FROM order_owners m JOIN orders o ON o.id = m.order_id WHERE m.order_id = ? AND m.owner_key IN (${placeholders}) LIMIT 1`,
  ).bind(id, ...ownerKeys).first();
  if (!row) return json({ error: 'No encontramos un pedido asociado a este navegador o cuenta.' }, 404);
  const order = JSON.parse(row.data);
  if (String(order.customer?.email || '').trim().toLowerCase() !== email) return json({ error: 'No encontramos un pedido asociado a este navegador o cuenta.' }, 404);
  return json(publicOrder(order));
}

async function getOrder(request, url, env) {
  if (!env.DB) return json({ error: 'No está disponible la consulta de pedidos.' }, 503);
  const id = clean(url.searchParams.get('id'), 120);
  const proofToken = request.headers.get('X-Order-Proof') || '';
  if (!id || !proofToken || proofToken.length > 200) return json({ error: 'Pedido no encontrado.' }, 404);
  const row = await env.DB.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'Pedido no encontrado.' }, 404);
  const order = JSON.parse(row.data);
  if (!order.proofTokenHash || !constantTimeEqual(await hashPaymentProofToken(proofToken), order.proofTokenHash)) {
    return json({ error: 'Pedido no encontrado.' }, 404);
  }
  return json(publicOrder(order));
}

async function googleLogin(request, env) {
  const body = await readJson(request);
  if (!body.csrf || body.csrf !== getCookie(request, 'google_csrf')) return json({ error: 'La sesión expiró. Recarga e inténtalo de nuevo.' }, 403);
  try {
    const user = await verifyGoogleCredential(body.credential, env.GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID);
    return json({ ok: true, user }, 200, { 'Set-Cookie': [
      cookie('google_session', await signedToken({ ...user, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }, env), request, 604800, true),
      cookie('google_csrf', '', request, 0),
    ] });
  } catch (error) { return json({ error: error.message || 'No se pudo validar la cuenta de Google.' }, 401); }
}

async function verifyGoogleCredential(token, clientId) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Credencial de Google inválida.');
  const header = JSON.parse(decodeBase64Url(parts[0]));
  const claims = JSON.parse(decodeBase64Url(parts[1]));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Firma de Google no válida.');
  if (!googleKeysCache || Date.now() > googleKeysExpiry) {
    const response = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!response.ok) throw new Error('No se pudieron verificar los servidores de Google.');
    googleKeysCache = await response.json();
    googleKeysExpiry = Date.now() + (Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1]) || 3600) * 1000;
  }
  const jwk = (googleKeysCache.keys || []).find((key) => key.kid === header.kid && key.alg === 'RS256');
  if (!jwk) { googleKeysExpiry = 0; throw new Error('La firma de Google expiró. Intenta de nuevo.'); }
  const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, decodeBase64UrlBytes(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  const now = Math.floor(Date.now() / 1000);
  const correctAudience = Array.isArray(claims.aud) ? claims.aud.includes(clientId) : claims.aud === clientId;
  if (!valid || !correctAudience || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)
    || claims.exp <= now || claims.iat > now + 60 || !claims.sub || !claims.email || ![true, 'true'].includes(claims.email_verified)) {
    throw new Error('No se pudo verificar la cuenta de Google.');
  }
  return { sub: claims.sub, email: claims.email, name: claims.name || claims.email, picture: claims.picture || '' };
}

async function accountAuth(request, env, mode) {
  if (isLoginThrottled(request)) return json({ error: 'Demasiados intentos. Espera un momento.' }, 429);
  if (!env.DB) return json({ error: 'Falta configurar la base de datos para las cuentas.' }, 503);
  const body = await readJson(request, 20_000);
  if (!body.csrf || body.csrf !== getCookie(request, 'google_csrf')) return json({ error: 'La sesión expiró. Recarga e inténtalo de nuevo.' }, 403);
  const identifier = String(mode === 'register' ? body.email || '' : body.identifier || body.email || '').trim().toLowerCase();
  const email = mode === 'register' ? identifier : (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier) ? identifier : `${identifier}@usuario.invalid`);
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (mode === 'login' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier) && !/^[a-z0-9._-]{3,30}$/.test(identifier)) return json({ error: 'Escribe un correo o usuario válido.' }, 400);
  if (mode === 'register' && !/^[a-z0-9._-]{3,30}$/.test(username)) return json({ error: 'El usuario debe tener entre 3 y 30 caracteres.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) return json({ error: 'Escribe un correo electrónico válido.' }, 400);
  if (password.length < 10 || password.length > 128) return json({ error: 'La contraseña debe tener entre 10 y 128 caracteres.' }, 400);

  let account;
  if (mode === 'register') {
    const name = clean(body.name, 100);
    if (!name) return json({ error: 'Escribe tu nombre para crear la cuenta.' }, 400);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordHash = await hashPassword(password, salt);
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare('INSERT INTO users (id,email,username,name,password_salt,password_hash,created_at) VALUES (?,?,?,?,?,?,?)')
        .bind(id, email, username, name, toBase64Url(salt), passwordHash, new Date().toISOString()).run();
    } catch {
      return json({ error: 'Ya existe una cuenta con ese correo. Inicia sesión.' }, 409);
    }
    account = { id, email, name, picture: '' };
  } else {
    account = await env.DB.prepare('SELECT id,email,name,picture,password_salt,password_hash FROM users WHERE email = ? OR username = ?').bind(identifier, identifier).first();
    if (!account?.password_hash || !await verifyPassword(password, account.password_salt, account.password_hash)) {
      return json({ error: 'Correo o contraseña incorrectos.' }, 401);
    }
  }
  const user = { sub: `account:${account.id}`, email: account.email, name: account.name, picture: account.picture || '' };
  return json({ ok: true, user }, 200, { 'Set-Cookie': cookie('account_session', await signedToken({ ...user, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }, env), request, 604800, true) });
}

async function providerLogin(request, env) {
  if (isLoginThrottled(request)) return json({ error: 'Demasiados intentos. Espera un momento.' }, 429);
  const body = await readJson(request, 20_000);
  if (!body.csrf || body.csrf !== getCookie(request, 'google_csrf')) return json({ error: 'La sesión expiró. Recarga e inténtalo de nuevo.' }, 403);
  try {
    const provider = String(body.provider || '').toLowerCase();
    const identity = await verifyExternalCredential(provider, body.credential, env);
    if (!env.DB) return json({ error: 'Falta configurar la base de datos de cuentas.' }, 503);
    let account = await env.DB.prepare('SELECT users.id,users.email,users.name,users.picture FROM user_identities JOIN users ON users.id = user_identities.user_id WHERE user_identities.provider = ? AND user_identities.provider_sub = ?')
      .bind(provider, identity.sub).first();
    if (!account) {
      account = await env.DB.prepare('SELECT id,email,name,picture FROM users WHERE email = ?').bind(identity.email).first();
      if (account) return json({ error: 'Ya existe una cuenta con ese correo. Inicia sesión con el método que usaste al crearla.' }, 409);
      account = { id: crypto.randomUUID(), email: identity.email, name: identity.name, picture: identity.picture || '' };
      await env.DB.prepare('INSERT INTO users (id,email,name,picture,password_salt,password_hash,created_at) VALUES (?,?,?,?,NULL,NULL,?)')
        .bind(account.id, account.email, account.name, account.picture, new Date().toISOString()).run();
      try {
        await env.DB.prepare('INSERT INTO user_identities (provider,provider_sub,user_id,created_at) VALUES (?,?,?,?)')
          .bind(provider, identity.sub, account.id, new Date().toISOString()).run();
      } catch {
        return json({ error: 'No se pudo vincular esta cuenta. Inicia sesión con el método original.' }, 409);
      }
    }
    const user = { sub: `account:${account.id}`, email: account.email, name: account.name || identity.name, picture: account.picture || identity.picture || '' };
    return json({ ok: true, user }, 200, { 'Set-Cookie': cookie('account_session', await signedToken({ ...user, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }, env), request, 604800, true) });
  } catch (error) { return json({ error: error.message || 'No se pudo verificar la cuenta del proveedor.' }, 401); }
}

async function verifyExternalCredential(provider, token, env) {
  if (provider === 'google') return verifyGoogleCredential(token, env.GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID);
  const config = provider === 'apple'
    ? { clientId: env.APPLE_CLIENT_ID, issuer: 'https://appleid.apple.com', jwks: 'https://appleid.apple.com/auth/keys' }
    : provider === 'microsoft'
      ? { clientId: env.MICROSOFT_CLIENT_ID, issuer: '', jwks: 'https://login.microsoftonline.com/common/discovery/v2.0/keys' }
      : null;
  if (!config) throw new Error('Proveedor de acceso no compatible.');
  if (!config.clientId) throw new Error(`Falta configurar ${provider === 'apple' ? 'APPLE_CLIENT_ID' : 'MICROSOFT_CLIENT_ID'} en Cloudflare.`);
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Credencial del proveedor inválida.');
  const header = JSON.parse(decodeBase64Url(parts[0]));
  const claims = JSON.parse(decodeBase64Url(parts[1]));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Firma del proveedor no válida.');
  let keySet = oidcKeysCache.get(provider);
  if (!keySet || keySet.expires < Date.now()) {
    const response = await fetch(config.jwks);
    if (!response.ok) throw new Error('No se pudieron verificar los servidores del proveedor.');
    keySet = { keys: await response.json(), expires: Date.now() + 3_600_000 };
    oidcKeysCache.set(provider, keySet);
  }
  const jwk = (keySet.keys.keys || []).find((key) => key.kid === header.kid && key.alg === 'RS256');
  if (!jwk) { oidcKeysCache.delete(provider); throw new Error('La firma del proveedor expiró. Intenta de nuevo.'); }
  const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, decodeBase64UrlBytes(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  const now = Math.floor(Date.now() / 1000);
  const audienceValid = Array.isArray(claims.aud) ? claims.aud.includes(config.clientId) : claims.aud === config.clientId;
  const issuerTenant = String(claims.iss || '').split('/')[3] || '';
  const issuerValid = provider === 'apple'
    ? claims.iss === config.issuer
    : /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]+\/v2\.0$/i.test(claims.iss || '') && Boolean(claims.tid) && issuerTenant.toLowerCase() === String(claims.tid).toLowerCase();
  const email = String(claims.email || claims.preferred_username || '').trim().toLowerCase();
  if (!valid || !audienceValid || !issuerValid || claims.exp <= now || claims.iat > now + 60 || !claims.sub || !email || (provider === 'apple' && ![true, 'true'].includes(claims.email_verified))) {
    throw new Error('No se pudo verificar tu cuenta. Revisa el proveedor e inténtalo de nuevo.');
  }
  return { provider, sub: claims.sub, email, name: claims.name || email, picture: '' };
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const result = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 210_000 }, key, 256);
  return toBase64Url(new Uint8Array(result));
}
async function verifyPassword(password, salt, expected) {
  return constantTimeEqual(await hashPassword(password, decodeBase64UrlBytes(salt)), expected);
}

async function verifyUserSession(request, env) {
  const session = await verifySignedToken(getCookie(request, 'account_session') || getCookie(request, 'google_session'), env);
  return session?.sub && session?.exp > Date.now() ? { sub: session.sub, email: session.email, name: session.name, picture: session.picture } : null;
}
async function activeAdminClaims(request, env, touch = false) {
  const session = await verifySignedToken(getCookie(request, 'admin_session'), env);
  if (session?.admin !== true || Number(session.exp) <= Date.now()) return null;
  if (!session.sid) return null;
  if (!env.DB) return session;
  try {
    await ensureAdminSessionSchema(env.DB);
    const row = await env.DB.prepare('SELECT revoked_at FROM admin_sessions WHERE id = ?').bind(session.sid).first();
    if (!row || row.revoked_at) return null;
    if (touch) await env.DB.prepare('UPDATE admin_sessions SET last_seen = ? WHERE id = ? AND revoked_at IS NULL').bind(new Date().toISOString(), session.sid).run();
    return session;
  } catch (error) {
    console.error('admin session lookup failed:', error?.message || error);
    return null;
  }
}
async function verifyAdminSession(request, env) { return Boolean(await activeAdminClaims(request, env)); }
async function revokeAdminSession(db, sessionId, reason = 'Sesión cerrada') {
  if (!db || !sessionId) return false;
  try {
    await ensureAdminSessionSchema(db);
    const now = new Date().toISOString();
    await db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now, sessionId).run();
    return true;
  } catch (error) {
    console.error('admin session revoke failed:', error?.message || error);
    return false;
  }
}

async function getSessionSecret(env) {
  if (env.GOOGLE_SESSION_SECRET) return env.GOOGLE_SESSION_SECRET;
  if (cachedSessionSecret) return cachedSessionSecret;
  if (!env.DB) throw new Error('Configura GOOGLE_SESSION_SECRET en Pages.');
  try { await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run(); } catch { /* ya existe */ }
  const existing = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind('session_secret').first();
  if (existing?.value) { cachedSessionSecret = existing.value; return cachedSessionSecret; }
  const generated = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  try { await env.DB.prepare('INSERT INTO app_settings (key,value) VALUES (?,?)').bind('session_secret', generated).run(); } catch { /* otro lo creó */ }
  const stored = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind('session_secret').first();
  cachedSessionSecret = stored?.value || generated;
  return cachedSessionSecret;
}
async function signedToken(payload, env) {
  const encoded = toBase64Url(encoder.encode(JSON.stringify(payload)));
  return `${encoded}.${await hmac(encoded, env)}`;
}
async function verifySignedToken(token, env) {
  const [payload, signature] = String(token || '').split('.');
  if (!payload || !signature) return null;
  let secret;
  try { secret = await getSessionSecret(env); } catch { return null; }
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify('HMAC', key, decodeBase64UrlBytes(signature), encoder.encode(payload)))) return null;
  try { return JSON.parse(decodeBase64Url(payload)); } catch { return null; }
}
async function hmac(value, env) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(await getSessionSecret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
}

async function verifyPaymentSignature(request, url, secret) {
  const header = request.headers.get('x-signature') || '';
  const requestId = request.headers.get('x-request-id') || '';
  const parts = Object.fromEntries(header.split(',').map((piece) => { const i = piece.indexOf('='); return i > 0 ? [piece.slice(0, i).trim(), piece.slice(i + 1).trim()] : ['', '']; }).filter(([key]) => key));
  if (!parts.ts || !parts.v1) return false;
  const dataId = (url.searchParams.get('data.id') || '').toLowerCase();
  let manifest = '';
  if (dataId) manifest += `id:${dataId};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(manifest)));
  return constantTimeEqual([...digest].map((byte) => byte.toString(16).padStart(2, '0')).join(''), parts.v1);
}

function publicOrder(order) {
  const fulfillmentStatus = order.fulfillmentStatus || 'pendiente';
  const paymentStatus = order.payment?.status || null;
  const paymentProofSubmitted = Boolean(order.payment?.proofUrl) && paymentStatus !== 'comprobante_rechazado';
  const cancellationRequest = order.cancellationRequest ? { status: order.cancellationRequest.status, requestedAt: order.cancellationRequest.requestedAt || null, reviewedAt: order.cancellationRequest.reviewedAt || null } : null;
  const refund = order.refund ? { status: order.refund.status, amount: Number(order.refund.amount) || 0, refundedAmount: Number(order.refund.refundedAmount) || 0, method: order.refund.method || '', reference: order.refund.reference || '', processedAt: order.refund.processedAt || null, payments: Array.isArray(order.refund.payments) ? order.refund.payments : [] } : null;
  const cancellationAllowed = ['pendiente', 'pagado'].includes(order.status) && ['pendiente', 'preparando'].includes(fulfillmentStatus) && cancellationRequest?.status !== 'solicitada';
  const cancellationMode = order.status === 'pagado' || paymentStatus === 'pagado' || paymentProofSubmitted ? 'solicitud' : 'cancelar';
  return { id: order.id, status: order.status, fulfillmentStatus, total: order.total, subtotal: order.subtotal, shipping: order.shipping, createdAt: order.createdAt, canceledAt: order.canceledAt || null, customer: { name: order.customer.name, email: order.customer.email, city: order.customer.city }, lines: order.lines.map(({ image, ...line }) => ({ ...line, image: image || '' })), paymentStatus, paymentProofSubmitted, cancellationRequest, refund, cancellationAllowed, cancellationMode };
}
function storeConfig(env) { return { name: env.STORE_NAME || 'La Tienda de Alex', whatsapp: env.STORE_WHATSAPP || '573124885850', email: env.STORE_EMAIL || '', address: env.STORE_ADDRESS || '', paymentInstructions: env.PAYMENT_INSTRUCTIONS || 'Solicita a la tienda los datos de pago por WhatsApp antes de realizar la transferencia.', freeShippingFrom: Number(env.FREE_SHIPPING_FROM ?? 300000), shippingFlat: Number(env.SHIPPING_FLAT ?? 25000) }; }
async function readJson(request, maxBytes = 1_000_000) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maxBytes) throw new Error('El archivo es demasiado grande.');
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new Error('El archivo es demasiado grande.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes) || '{}');
}
function clean(value, max = 200) { return String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max); }
function normalize(value) { return String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function getCookie(request, name) { for (const part of (request.headers.get('cookie') || '').split(';')) { const index = part.indexOf('='); if (index >= 0 && part.slice(0, index).trim() === name) { try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return ''; } } } return ''; }
function cookie(name, value, request, maxAge, httpOnly = false) { const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''; return `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Max-Age=${maxAge}${httpOnly ? '; HttpOnly' : ''}${secure}`; }
function json(data, status = 200, headers = {}) {
  const responseHeaders = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'set-cookie' && Array.isArray(value)) for (const cookieValue of value) responseHeaders.append('Set-Cookie', cookieValue);
    else responseHeaders.set(key, value);
  }
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}
function isLoginThrottled(request) {
  const now = Date.now();
  const key = request.headers.get('cf-connecting-ip') || 'unknown';
  const recent = (loginAttempts.get(key) || []).filter((timestamp) => now - timestamp < 60_000);
  if (recent.length >= 8) return true;
  recent.push(now);
  loginAttempts.set(key, recent);
  return false;
}
function constantTimeEqual(first, second) { const a = encoder.encode(String(first)); const b = encoder.encode(String(second)); let diff = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] || 0) ^ (b[i] || 0); return diff === 0; }
function toBase64Url(bytes) { let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function decodeBase64UrlBytes(value) { const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/'); const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4)); return Uint8Array.from(binary, (char) => char.charCodeAt(0)); }
function decodeBase64Url(value) { return new TextDecoder().decode(decodeBase64UrlBytes(value)); }
