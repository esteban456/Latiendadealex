const CART_KEY = 'alx.cart.v1';
export const PLACEHOLDER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#eef0f6"/><text x="100" y="108" font-family="sans-serif" font-size="16" fill="#9aa3b5" text-anchor="middle">Sin imagen</text></svg>',
  );

export const money = (value) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function plainText(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function toast(message, type = '') {
  let node = $('.toast');
  if (!node) {
    node = document.createElement('div');
    node.className = 'toast';
    document.body.appendChild(node);
  }
  node.textContent = message;
  node.className = `toast show ${type}`;
  clearTimeout(node._timer);
  node._timer = setTimeout(() => {
    node.className = 'toast';
  }, 3200);
}

export const readStore = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

export const writeStore = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* modo privado */
  }
  window.dispatchEvent(new CustomEvent('cart:change'));
};

export const cart = {
  all: () => {
    const items = readStore(CART_KEY, []);
    if (!Array.isArray(items)) return [];
    return items.filter((item) => item && item.sku && Number(item.qty) > 0 && Number(item.price) >= 0);
  },
  save: (items) => writeStore(CART_KEY, items),
  add(item, qty = 1) {
    const items = this.all();
    const found = items.find((i) => i.sku === item.sku);
    if (found) found.qty = Math.min(99, found.qty + qty);
    else items.push({ ...item, qty: Math.min(99, qty) });
    this.save(items);
  },
  setQty(sku, qty) {
    const items = this.all()
      .map((i) => (i.sku === sku ? { ...i, qty: Math.max(0, Math.min(99, qty)) } : i))
      .filter((i) => i.qty > 0);
    this.save(items);
  },
  remove(sku) {
    this.save(this.all().filter((i) => i.sku !== sku));
  },
  clear() {
    this.save([]);
  },
  count() {
    return this.all().reduce((sum, i) => sum + i.qty, 0);
  },
  subtotal() {
    return this.all().reduce((sum, i) => sum + i.price * i.qty, 0);
  },
};

export async function loadCatalog() {
  const response = await fetch('/api/catalog');
  if (!response.ok) throw new Error('No se pudo cargar el catalogo');
  return response.json();
}

export async function loadConfig() {
  try {
    const response = await fetch('/api/config');
    return response.ok ? response.json() : { store: {}, paymentReady: false, mode: 'demo' };
  } catch {
    return { store: {}, paymentReady: false, mode: 'demo' };
  }
}

function getDeliveryDate() {
  const date = new Date();
  date.setDate(date.getDate() + 3);
  const options = { weekday: 'long', day: 'numeric', month: 'long' };
  return date.toLocaleDateString('es-CO', options);
}

// El fondo se quita al subir o editar la foto desde el admin (queda montada
// sobre la plantilla), asi que aqui solo se optimiza a WebP.
const IMAGEKIT_TR = 'f-webp';

function imagenSinFondo(url, extra) {
  if (!url || !/^https?:\/\/(?:[a-z0-9-]+\.)*ik\.imagekit\.io\//i.test(url)) return url;
  const [sin, query] = url.split('?');
  const params = new URLSearchParams(query || '');
  const previo = params.get('tr');
  const cadena = [extra, IMAGEKIT_TR].filter(Boolean).join(',');
  params.set('tr', previo ? `${previo},${cadena}` : cadena);
  return `${sin}?${params.toString()}`;
}

// Solo las imagenes locales viven en la carpeta productos-webp; en una URL
// remota (ImageKit) cambiar la extension rompe la imagen.
function localToWebp(imagePath) {
  if (/^https?:\/\//i.test(imagePath)) return imagePath;
  return imagePath.replace('/productos/', '/productos-webp/').replace(/\.(jpg|jpeg|png)$/i, '.webp');
}

export function getImageSrc(imagePath) {
  if (!imagePath) return PLACEHOLDER;
  return imagenSinFondo(localToWebp(imagePath), null);
}

// En los listados la miniatura recortada pesa ~8 KB contra ~21 KB de la completa.
export function getThumbSrc(imagePath) {
  if (!imagePath) return PLACEHOLDER;
  const base = localToWebp(imagePath);
  if (base.startsWith('/assets/img/productos-webp/')) return base.replace(/\.webp$/, '-400.webp');
  return imagenSinFondo(base, 'w-400');
}

const PHONE_IMAGE_BACKGROUNDS = new Set(['phone-ice', 'phone-sky', 'phone-lilac']);

export function productImageBackground(product = {}) {
  const categories = (product.categories || []).map((category) => typeof category === 'string' ? category : category?.name || '');
  const isPhone = categories.some((category) => /celular|smartphone|tel[eé]fono|android/i.test(category));
  const isApple = /apple|iphone/i.test(`${product.brand || ''} ${product.name || ''} ${categories.join(' ')}`);
  if (!isPhone || isApple) return '';
  return PHONE_IMAGE_BACKGROUNDS.has(product.imageBackground) ? product.imageBackground : 'phone-ice';
}

export function productCard(product) {
  const off = !product.available;
  const creditVariant = (product.variants || []).find((variant) => /cr[eé]dito/i.test(variant.label));
  const price = Number(product.price) || 0;
  const creditPrice = Number(creditVariant?.price) > price ? Number(creditVariant.price) : (Number(product.maxPrice) > price ? Number(product.maxPrice) : 0);
  const listPrice = Number(product.compareAt) > price ? Number(product.compareAt) : 0;
  const hasOffer = listPrice > 0;
  const isBestSeller = (product.sales || 0) > 50;
  const hasFreeShipping = product.price >= 300000;
  const isNew = product.createdAt && (Date.now() - new Date(product.createdAt).getTime()) < 30 * 24 * 60 * 60 * 1000;
  const installments = Math.min(12, Math.max(3, Math.floor(product.price / 100000) * 3));
  const installmentPrice = Math.round(product.price / installments);
  const deliveryDate = getDeliveryDate();
  const description = plainText(product.description);

  let badges = '';
  if (off) badges += '<span class="tag tag-out">No disponible</span>';
  if (isBestSeller && !off) badges += '<span class="badge badge-best">Más vendido</span>';
  if (hasOffer && !off) badges += '<span class="badge badge-offer">Oferta</span>';
  if (hasFreeShipping && !off) badges += '<span class="badge badge-shipping">Envío gratis</span>';
  if (isNew && !off) badges += '<span class="badge badge-new">Nuevo</span>';

  const imgSrc = escapeHtml(getThumbSrc(product.image));
  const imgFull = escapeHtml(getImageSrc(product.image));
  const imgAlt = escapeHtml(product.name);
  const imageBackground = productImageBackground(product);

  return `
    <article class="card ${off ? 'stock-off' : ''}">
      <a class="card-media" data-image-background="${imageBackground}" href="producto.html?slug=${encodeURIComponent(product.slug)}" aria-label="${escapeHtml(product.name)}">
        ${badges}
        <img data-src="${imgSrc}" data-full="${imgFull}" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3C/svg%3E" alt="${imgAlt}" loading="lazy" data-fallback class="lazy-img" />
      </a>
      <div class="card-body">
        ${product.brand ? `<span class="card-brand">${escapeHtml(product.brand)}</span>` : ''}
        <a href="producto.html?slug=${encodeURIComponent(product.slug)}" class="card-name">${escapeHtml(product.name)}</a>
        ${description ? `<p class="card-description">${escapeHtml(description)}</p>` : ''}
        <div class="card-foot">
          <div>
            <div class="card-price-row">
              <span class="card-price">${money(product.price)}</span>
              ${hasOffer ? `<span class="price-old">${money(listPrice)}</span>` : ''}
            </div>
            ${creditPrice ? `<div class="card-credit">o a crédito ${money(creditPrice)}</div>` : ''}
            <div class="card-installments">
              en ${installments} cuotas de ${money(installmentPrice)} ${hasFreeShipping ? '<span class="free">sin interés</span>' : ''}
            </div>
            ${hasFreeShipping ? '<div class="card-shipping">🚚 Envío gratis</div>' : ''}
            <div class="card-delivery">📅 Recíbelo el ${deliveryDate}</div>
          </div>
          <div class="card-buy-actions">
            <label class="card-quantity" aria-label="Cantidad">
              <span>Cant.</span><input type="number" min="1" max="99" value="1" data-card-qty="${escapeHtml(product.slug)}" ${off ? 'disabled' : ''} />
            </label>
            <button class="btn btn-sm" data-add-to-cart="${escapeHtml(product.slug)}" ${off ? 'disabled' : ''}>
              ${off ? 'No disponible' : 'Agregar al carrito'}
            </button>
          </div>
        </div>
      </div>
    </article>`;
}

export function productFromCatalog(catalog, slug) {
  return (catalog.products || []).find((p) => p.slug === slug);
}

export function variantFromProduct(product, sku) {
  return (product.variants || []).find((v) => v.sku === sku) || (product.variants || [])[0];
}

export function addToCart(product, variant, qty = 1) {
  cart.add(
    {
      id: product.id,
      slug: product.slug,
      name: product.name,
      image: product.image,
      sku: variant.sku,
      variant: variant.label,
      price: variant.price || product.price,
    },
    qty,
  );
  toast(`${product.name} agregado al carrito`, 'ok');
}

export function bindAddButtons(catalog) {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add-to-cart]');
    if (!button) return;
    event.preventDefault();
    const product = productFromCatalog(catalog, button.dataset.addToCart);
    if (!product) return;
    const variant = variantFromProduct(product);
    const quantity = button.closest('.card')?.querySelector('[data-card-qty]');
    addToCart(product, variant, Math.max(1, Math.min(99, Number(quantity?.value) || 1)));

    // Confirmar visualmente la acción y restaurar el botón sin cambiar el layout.
    if (button._addedTimer) clearTimeout(button._addedTimer);
    button.classList.add('is-added');
    button.textContent = 'Agregado ✓';
    button.disabled = true;
    button._addedTimer = setTimeout(() => {
      button.classList.remove('is-added');
      button.textContent = 'Agregar al carrito';
      button.disabled = false;
      button._addedTimer = null;
    }, 1300);
  });
}

export function initImageFallback() {
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      // Las tarjetas cargan la miniatura -400. Si esa falla se prueba la imagen
      // completa y, solo si tampoco existe, se cae al placeholder.
      if (img.dataset.full) {
        const completa = img.dataset.full;
        delete img.dataset.full;
        img.src = completa;
        return;
      }
      if (img.dataset.fallback !== undefined && img.src !== PLACEHOLDER) {
        img.dataset.fallback = 'done';
        img.src = PLACEHOLDER;
      }
    },
    true,
  );
}

export function initLazyLoading() {
  const imageObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const img = entry.target;
          if (img.dataset.src) {
            img.src = img.dataset.src;
            img.removeAttribute('data-src');
          }
          imageObserver.unobserve(img);
        }
      });
    },
    { rootMargin: '200px 0px', threshold: 0.01 },
  );

  const observar = (raiz) => {
    raiz.querySelectorAll('img[data-src]').forEach((img) => imageObserver.observe(img));
  };

  // Observar todas las imágenes con data-src
  observar(document);

  // Las tarjetas se pintan despues del arranque, asi que hay que vigilar el DOM:
  // si no, las imagenes se quedan en el SVG transparente y el producto sale sin
  // foto. Antes dependia de que cada pagina llamara a la funcion devuelta, y
  // ninguna lo hacia.
  if (typeof MutationObserver !== 'undefined' && document.body) {
    new MutationObserver((mutaciones) => {
      for (const m of mutaciones) {
        for (const nodo of m.addedNodes) {
          if (nodo.nodeType !== 1) continue;
          if (nodo.matches?.('img[data-src]')) imageObserver.observe(nodo);
          if (nodo.querySelectorAll) observar(nodo);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  // Retornar función para observar nuevas imágenes dinámicamente
  return observar;
}

export function initCartBadge() {
  const paint = () => {
    const count = cart.count();
    $$('[data-cart-count]').forEach((node) => {
      node.textContent = count;
      node.hidden = count === 0;
    });
  };
  window.addEventListener('cart:change', paint);
  window.addEventListener('storage', paint);
  paint();
}

export function initScrollReveal() {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.1, rootMargin: '0px 0px -40px 0px' },
  );
  $$('.reveal').forEach((el) => observer.observe(el));
}

export function initHeaderScroll() {
  const header = $('.header');
  if (!header) return;
  const onScroll = () => {
    header.classList.toggle('scrolled', window.scrollY > 8);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

function initColorTheme(nav) {
  const toggle = nav.matches?.('[data-theme-toggle]') ? nav : nav.querySelector('[data-theme-toggle]');
  if (!toggle) return;
  let theme = 'light';
  try { theme = localStorage.getItem('alx.theme') === 'dark' ? 'dark' : 'light'; } catch { /* almacenamiento bloqueado */ }
  const paint = () => {
    const dark = theme === 'dark';
    document.documentElement.dataset.theme = theme;
    toggle.innerHTML = dark
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg><span>Tema</span>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 13A8.5 8.5 0 0 1 11 3.2 8.8 8.8 0 1 0 20.8 13Z"/></svg><span>Tema</span>';
    toggle.setAttribute('aria-label', `Cambiar a modo ${dark ? 'claro' : 'oscuro'}`);
    toggle.setAttribute('aria-pressed', String(dark));
    toggle.title = `Cambiar a modo ${dark ? 'claro' : 'oscuro'}`;
  };
  paint();
  toggle.addEventListener('click', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('alx.theme', theme); } catch { /* almacenamiento bloqueado */ }
    paint();
  });
}
export function initMobileAppNavigation() {
  if (!document.body || document.querySelector('[data-mobile-app-nav]')) return;
  const page = location.pathname.split('/').pop() || 'index.html';
  const active = page === 'carrito.html' ? 'cart'
    : page === 'mis-pedidos.html' ? 'orders'
    : page === 'continuar-google.html' ? 'account'
    : ['catalogo.html', 'productos.html', 'producto.html'].includes(page) ? 'search'
    : 'home';
  const tabs = [
    { key: 'home', href: 'index.html', label: 'Inicio', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>' },
    { key: 'search', href: 'catalogo.html', label: 'Buscar', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/><path d="M8 10.8h5.6M10.8 8v5.6"/></svg>' },
    { key: 'orders', href: 'mis-pedidos.html', label: 'Pedidos', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18H5z"/><path d="M8 7h8M8 11h8M8 15h5"/></svg>' },
    { key: 'account', href: 'continuar-google.html', label: 'Cuenta', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></svg>' },
    { key: 'cart', href: 'carrito.html', label: 'Carrito', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.4 12.2a2 2 0 0 0 2 1.6h8.5a2 2 0 0 0 2-1.6L22 7H6"/></svg>' },
  ];
  const nav = document.createElement('nav');
  nav.className = 'mobile-app-nav';
  nav.dataset.mobileAppNav = '';
  nav.setAttribute('aria-label', 'Navegación principal');
  nav.innerHTML = tabs.map((tab) => `<a class="mobile-app-tab${tab.key === active ? ' active' : ''}" href="${tab.href}"${tab.key === active ? ' aria-current="page"' : ''}>${tab.icon}<span>${tab.label}</span>${tab.key === 'cart' ? '<b class="mobile-app-count" data-cart-count hidden>0</b>' : ''}</a>`).join('');
  const themeButton = document.createElement('button');
  themeButton.type = 'button';
  themeButton.dataset.themeToggle = '';
  themeButton.setAttribute('aria-pressed', 'false');
  let searchForm = document.querySelector('#search-form, .search[role="search"]');
  // Un buscador escondido dentro del menú móvil no sirve para anclar el botón de
  // tema: quedaría invisible. En ese caso se usa la barra de acciones del header.
  if (searchForm && searchForm.closest('[data-mobile-search]')) searchForm = null;
  const headerActions = document.querySelector('.header-actions');
  if (headerActions && !headerActions.querySelector('[data-orders-link]')) {
    const ordersLink = document.createElement('a');
    ordersLink.href = 'mis-pedidos.html';
    ordersLink.className = 'header-orders-link';
    ordersLink.dataset.ordersLink = '';
    ordersLink.setAttribute('aria-label', 'Mis pedidos');
    ordersLink.title = 'Consultar mis pedidos';
    ordersLink.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3.75h14v16.5H5z"/><path d="M8.5 7.5h7M8.5 11h7M8.5 14.5h4"/><path d="M9 3.75v-1h6v1"/></svg><span class="header-orders-link__label">Mis pedidos</span>';
    const anchor = headerActions.querySelector('[data-account-icon], .cart-btn') || headerActions.firstChild;
    headerActions.insertBefore(ordersLink, anchor);
  }
  if (searchForm) {
    themeButton.className = 'search-theme-toggle';
    searchForm.append(themeButton);
  } else if (headerActions) {
    themeButton.className = 'icon-btn header-theme-toggle';
    headerActions.append(themeButton);
  } else {
    themeButton.className = 'mobile-app-tab mobile-theme-toggle';
    nav.append(themeButton);
  }
  document.body.append(nav);
  initColorTheme(themeButton);
}
const CATEGORY_BUTTONS = [
  { name: 'Juguetes', label: 'Juguetes', icon: '🧸' },
  { name: 'Navidad', label: 'Navidad', icon: '🎄' },
  { name: 'Barriles', label: 'Barriles', icon: '🛢️' },
  { name: 'Celulares', label: 'Celulares', icon: '📱' },
  { name: 'Tecnología para tu negocio', label: 'Tecnología para tu negocio', icon: '🏪' },
  { name: 'Ejercicio y salud', label: 'Ejercicio y salud', icon: '🏋️' },
  { name: 'Almacenamiento', label: 'Almacenamiento', icon: '💾' },
  { name: 'Accesorios Computador', label: 'Accesorios computador', icon: '⌨️' },
  { name: 'Bebés', label: 'Bebés', icon: '🍼' },
  { name: 'Mascotas', label: 'Mascotas', icon: '🐾' },
  { name: 'Gafas', label: 'Gafas', icon: '🕶️' },
  { name: 'Iluminación y decoración', label: 'Iluminación y decoración', icon: '💡' },
  { name: 'Energía solar', label: 'Energía solar', icon: '☀️' },
  { name: 'Accesorios Motos/Carros', label: 'Accesorios motos / carros', icon: '🏍️' },
  { name: 'Proyectores', label: 'Proyectores', icon: '📽️' },
  { name: 'Portátiles y Monitores', label: 'Portátiles y monitores', icon: '💻' },
  { name: 'Patinetas Eléctricas', label: 'Patinetas eléctricas', icon: '🛴' },
  { name: 'Ferretería', label: 'Ferretería', icon: '🛠️' },
  { name: 'Juegos y Pasatiempos', label: 'Juegos y pasatiempos', icon: '♟️' },
  { name: 'Impresoras', label: 'Impresoras', icon: '🖨️' },
  { name: 'Consolas y Videojuegos', label: 'Consolas y videojuegos', icon: '🎮' },
  { name: 'Accesorios Celular', label: 'Accesorios celular', icon: '🔌' },
  { name: 'Audio y Micrófonos', label: 'Audio y micrófonos', icon: '🎙️' },
  { name: 'Belleza y Cuidado Personal', label: 'Belleza y cuidado personal', icon: '💄' },
  { name: 'Cámara de Seguridad', label: 'Cámara de seguridad', icon: '📹' },
  { name: 'Cámara y Trípodes', label: 'Cámara y trípodes', icon: '📷' },
  { name: 'Cargadores y Power Bank', label: 'Cargadores y power bank', icon: '🔋' },
  { name: 'Cocina', label: 'Cocina', icon: '🍳' },
  { name: 'Tablets', label: 'Tablets', icon: '📲' },
  { name: 'Hogar', label: 'Hogar', icon: '🏠' },
  { name: 'Smartwatch', label: 'Smartwatch', icon: '⌚' },
  { name: 'Drones', label: 'Drones', icon: '🚁' },
  { name: 'Tu TV', label: 'Tu TV!', icon: '📺' },
  { name: 'Motos Eléctricas', label: 'Motos eléctricas', icon: '🛵' },
  { name: 'Audífonos', label: 'Audífonos', icon: '🎧' },
  { name: 'Sonido', label: 'Sonido', icon: '🔊' },
];

const CATEGORY_SUBCATALOGS = {
  'Celulares': ['SAMSUNG', 'APPLE', 'REDMI', 'MOTOROLA', 'INFINIX', 'HONOR', 'OPPO', 'POCO', 'TECNO', 'XIAOMI', 'ZTE', 'REALME', 'KALLEY', 'ULEFONE', 'ALCATEL', 'TCL', 'VIVO', 'FLECHAS / ROMPEMUROS'],
  'Accesorios Computador': ['MOUSE', 'ROUTERS', 'TECLADOS', 'CAMARA PC'],
  'Proyectores': ['PROYECTORES', 'TELONES', 'APUNTADORES'],
  'Portátiles y Monitores': ['MONITORES', 'HP', 'LENOVO', 'MAC', 'ACER', 'DELL'],
  'Impresoras': ['EPSON', 'IMPRESORAS PORTATILES', 'ROLLOS Y PAPEL FOTOGRÁFICO'],
  'Consolas y Videojuegos': ['XBOX', 'PLAYSTATION', 'CONSOLAS RETRO', 'CONTROLES', 'CARGADORES', 'CABLES Y CONECTORES'],
  'Audio y Micrófonos': ['MICROFONO CELULAR', 'MICROFONO PARLANTE'],
  'Cámara y Trípodes': ['Camara', 'Tripodes'],
  'Cargadores y Power Bank': ['CARGADORES', 'CABLES', 'POWER BANK'],
  'Cocina': ['Neveras', 'Ollas a Presión', 'Ollas Arroceras', 'Sartenes', 'SET de cubiertos', 'Sanducheras', 'Asadores', 'Cafeteras', 'CUCHILLOS', 'Recipientes herméticos', 'Termos', 'Parrilla para Arepas', 'PURIFICADORES', 'DISPENSADORES', 'SET DE OLLAS', 'OLLAS MULTIDUNCIONAL', 'VAJILLAS', 'MOLINOS Y PROCESADORES', 'BASCULAS Y GRAMERAS', 'HORNOS TOSTADORES', 'MICROONDAS', 'EXPRIMIDORES Y EXTRACTORES', 'BATIDORAS', 'WAFFLERAS', 'PRENSAS', 'LONCHERAS', 'LICUADORAS', 'REFRACTARIAS', 'CHOCOLATERAS', 'FREIDORA', 'HERVIDORES'],
  'Tablets': ['IPAD', 'LENOVO', 'SAMSUNG', 'KRONO', 'INFINIX', 'HUAWEI', 'TECNO', 'TABLETS'],
  'Hogar': ['LAVADORAS', 'AIRE ACONDICIONADO', 'VENTILADORES', 'ASPIRADORAS', 'ENCHUFES', 'TIMBRES', 'SEGURIDAD', 'PORTARETRATOS', 'ADAPTADORES ROCETAS', 'ALMUHADAS', 'PLANCHAS'],
  'Smartwatch': ['REDMI', 'XIAOMI', 'APPLE WATCH', 'HUAWEI', 'KALLEY', 'SMARTWATCH'],
  'Tu TV': ['TELEVISORES', 'Decodificadores y ONN para tu TV!', 'Base Televisor', 'MONITORES'],
  'Sonido': ['JBL', 'FOL', 'TCL', 'KALLEY', 'XIAOMI', 'BOSE', 'harman kardon', 'OTROS'],
};

function categoryNavKey(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}
function productMatchesCategory(product, name) {
  const aliases = categoryNavKey(name) === categoryNavKey('Celulares')
    ? ['IPhone', 'Celulares Exhibición', 'Crédito Android']
    : categoryNavKey(name) === categoryNavKey('Ferretería') ? ['Maquinaria'] : [];
  const keys = [name, ...aliases].map(categoryNavKey);
  return (product.categories || []).some((item) => {
    const value = categoryNavKey(typeof item === 'string' ? item : item?.name);
    return keys.some((key) => value === key || value.startsWith(key));
  });
}
function renderCategoryBrowser(catalog) {
  const browser = $('[data-category-browser]');
  if (!browser) return;
  const rail = $('[data-category-items]', browser);
  const subRail = $('[data-subcategory-items]', browser);
  if (!rail || !subRail) return;
  const params = new URLSearchParams(location.search);
  const selectedName = params.get('c') || '';
  const selected = CATEGORY_BUTTONS.find((item) => categoryNavKey(item.name) === categoryNavKey(selectedName));
  const savedCategories = catalog.categories || [];
  const products = catalog.products || [];
  rail.innerHTML = CATEGORY_BUTTONS.map((item) => {
    const saved = savedCategories.find((category) => categoryNavKey(category.name) === categoryNavKey(item.name) && category.image)
      || savedCategories.find((category) => categoryNavKey(category.name) === categoryNavKey(item.name));
    const product = products.find((entry) => productMatchesCategory(entry, item.name) && entry.image);
    const image = saved?.image || product?.image || '';
    const thumb = image ? getThumbSrc(image) : '';
    const active = selected && categoryNavKey(selected.name) === categoryNavKey(item.name);
    const href = 'catalogo.html?c=' + encodeURIComponent(item.name);
    return '<a class="category-tile' + (active ? ' is-active' : '') + '" href="' + href + '"' + (active ? ' aria-current="page"' : '') + '><span class="category-tile__art">' + (thumb ? '<img src="' + escapeHtml(thumb) + '" alt="" loading="lazy" />' : '<span aria-hidden="true">' + item.icon + '</span>') + '</span><span class="category-tile__label">' + escapeHtml(item.label) + '</span></a>';
  }).join('');
  const subcategories = selected ? CATEGORY_SUBCATALOGS[selected.name] || [] : [];
  subRail.hidden = !subcategories.length;
  if (!subcategories.length) {
    subRail.innerHTML = '';
  } else {
    const currentBrand = params.get('brand') || params.get('sub') || '';
    const base = 'catalogo.html?c=' + encodeURIComponent(selected.name);
    subRail.innerHTML = ['<a class="subcategory-chip' + (currentBrand ? '' : ' is-active') + '" href="' + base + '"' + (currentBrand ? '' : ' aria-current="page"') + '>Todo</a>',
      ...subcategories.map((name) => {
        const href = base + '&brand=' + encodeURIComponent(name);
        const active = categoryNavKey(currentBrand) === categoryNavKey(name);
        return '<a class="subcategory-chip' + (active ? ' is-active' : '') + '" href="' + href + '"' + (active ? ' aria-current="page"' : '') + '>' + escapeHtml(name) + '</a>';
      })].join('');
  }
  browser.querySelectorAll('[data-category-scroll]').forEach((button) => {
    button.onclick = () => rail.scrollBy({ left: Number(button.dataset.categoryScroll) * Math.max(260, rail.clientWidth * 0.8), behavior: 'smooth' });
  });
}

export async function initChrome({ catalog, config: suppliedConfig } = {}) {
  initMobileAppNavigation();
  initCartBadge();
  initImageFallback();
  initLazyLoading();
  initScrollReveal();
  initHeaderScroll();

  const accountIcon = $('[data-account-icon]');
  if (accountIcon) {
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        const picture = data?.user?.picture;
        if (!picture) return;
        const avatar = document.createElement('img');
        avatar.className = 'account-avatar';
        avatar.src = picture;
        avatar.alt = '';
        avatar.referrerPolicy = 'no-referrer';
        avatar.onerror = () => avatar.remove();
        accountIcon.replaceChildren(avatar);
        accountIcon.setAttribute('aria-label', `Mi cuenta: ${data.user.name || data.user.email}`);
        accountIcon.title = data.user.name || data.user.email || 'Mi cuenta';
      })
      .catch(() => {});
  }

  const data = catalog || (await loadCatalog().catch(() => ({ categories: [], products: [] })));
  renderCategoryBrowser(data);

  const nav = $('[data-nav]');
  nav?.remove();

  const footCats = $('[data-footer-cats]');
  if (footCats) {
    footCats.innerHTML = (data.categories || [])
      .slice(0, 10)
      .map((c) => `<li><a href="catalogo.html?c=${encodeURIComponent(c.name)}">${escapeHtml(c.name)}</a></li>`)
      .join('');
  }

  const demo = $('[data-demo-banner]');
  const config = await (suppliedConfig || loadConfig());
  if (demo && !config.paymentReady) {
    demo.className = 'banner-demo';
    demo.textContent = 'Modo demostracion: el pago real se activa cuando el cliente cargue sus llaves de Mercado Pago (.env).';
  }

  const waDigits = String(config.store?.whatsapp || '').replace(/\D/g, '');
  if (waDigits) {
    $$('[data-whatsapp]').forEach((node) => {
      node.href = `https://wa.me/${waDigits}`;
    });
  }

  return data;
}

