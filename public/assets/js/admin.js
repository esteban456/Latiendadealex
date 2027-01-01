const $ = (selector) => document.querySelector(selector);
const categoryOptions = ['Navidad'];
const state = { csrf: '', offset: 0, limit: 50, total: 0, search: '', category: '', subcategory: '', filter: '', categories: [], subcategories: [], uploadingImage: false, adminRole: 'owner' };
const adminThemeToggle = $('#admin-theme-toggle');
let adminTheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
function paintAdminTheme() {
  const dark = adminTheme === 'dark';
  document.documentElement.dataset.theme = adminTheme;
  if (!adminThemeToggle) return;
  adminThemeToggle.innerHTML = dark
    ? '<span aria-hidden="true">☀</span> Tema claro'
    : '<span aria-hidden="true">◐</span> Tema oscuro';
  adminThemeToggle.setAttribute('aria-label', `Cambiar a tema ${dark ? 'claro' : 'oscuro'}`);
  adminThemeToggle.setAttribute('aria-pressed', String(dark));
  adminThemeToggle.title = `Cambiar a tema ${dark ? 'claro' : 'oscuro'}`;
}
paintAdminTheme();
adminThemeToggle?.addEventListener('click', () => {
  adminTheme = adminTheme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('alx.theme', adminTheme); } catch { /* almacenamiento bloqueado */ }
  paintAdminTheme();
});

const defaultCatalogSubcategories = {
  'Tu TV!': ['TELEVISORES', 'Decodificadores y ONN para tu TV!', 'Base Televisor', 'MONITORES'],
  Smartwatch: ['REDMI', 'XIAOMI', 'APPLE WATCH', 'HUAWEI', 'KALLEY', 'SMARTWATCH'],
  Hogar: ['LAVADORAS', 'AIRE ACONDICIONADO', 'VENTILADORES', 'ASPIRADORAS', 'ENCHUFES', 'TIMBRES', 'SEGURIDAD', 'PORTARETRATOS', 'ADAPTADORES ROCETAS', 'ALMUHADAS', 'PLANCHAS'],
  Tablets: ['IPAD', 'LENOVO', 'SAMSUNG', 'KRONO', 'INFINIX', 'HUAWEI', 'TECNO', 'TABLETS'],
  Cocina: ['Neveras', 'Ollas a Presión', 'Ollas Arroceras', 'Sartenes', 'SET de cubiertos', 'Sanducheras', 'Asadores', 'Cafeteras', 'CUCHILLOS', 'Recipientes herméticos', 'Termos', 'Parrilla para Arepas', 'PURIFICADORES', 'DISPENSADORES', 'SET DE OLLAS', 'OLLAS MULTIDUNCIONAL', 'VAJILLAS', 'MOLINOS Y PROCESADORES', 'BASCULAS Y GRAMERAS', 'HORNOS TOSTADORES', 'MICROONDAS', 'EXPRIMIDORES Y EXTRACTORES', 'BATIDORAS', 'WAFFLERAS', 'PRENSAS', 'LONCHERAS', 'LICUADORAS', 'REFRACTARIAS', 'CHOCOLATERAS', 'FREIDORA', 'HERVIDORES'],
  'Cargadores y Power Bank': ['CARGADORES', 'CABLES', 'POWER BANK'],
  'Camara y Tripodes': ['Camara', 'Tripodes'],
  'Audio y Microfonos': ['MICROFONO CELULAR', 'MICROFONO PARLANTE'],
  'Consolas y Videojuegos': ['XBOX', 'PLAYSTATION', 'CONSOLAS RETRO', 'CONTROLES', 'CARGADORES', 'CABLES Y CONECTORES'],
  Impresoras: ['EPSON', 'IMPRESORAS PORTATILES', 'ROLLOS Y PAPEL FOTOGRÁFICO'],
  'Portatiles y Monitores': ['MONITORES', 'HP', 'LENOVO', 'MAC', 'ACER', 'DELL'],
  Proyectores: ['PROYECTORES', 'TELONES', 'APUNTADORES'],
  'Accesorios Computador': ['MOUSE', 'ROUTERS', 'TECLADOS', 'CAMARA PC'],
  'Credito Android': ['SAMSUNG', 'ZTE', 'REDMI', 'OPPO', 'TECNO', 'INFINIX', 'MOTOROLA', 'HONOR'],
  Celulares: ['SAMSUNG', 'APPLE', 'REDMI', 'MOTOROLA', 'INFINIX', 'HONOR', 'OPPO', 'POCO', 'TECNO', 'XIAOMI', 'ZTE', 'REALME', 'KALLEY', 'ULEFONE', 'ALCATEL', 'TCL', 'VIVO', 'FLECHAS / ROMPEMUROS'],
  Sonido: ['JBL', 'FOL', 'TCL', 'KALLEY', 'XIAOMI', 'BOSE', 'harman kardon', 'OTROS'],
};
let catalogSubcategories = { ...defaultCatalogSubcategories };
function paintSubcategoryOptions() {
  const select = $('#subcategory-filter');
  if (!select) return;
  const keyFor = (value) => String(value || '').toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '');
  const parent = Object.keys(catalogSubcategories).find((name) => keyFor(name) === keyFor(state.category));
  const options = parent ? catalogSubcategories[parent] : [];
  select.innerHTML = '<option value="">Todo</option>' + options.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  select.disabled = !parent;
  if (!options.includes(state.subcategory)) state.subcategory = '';
  select.value = state.subcategory;
}

let productImages = [];
const authView = $('#admin-login-view');
const appView = $('#admin-app');
const productForm = $('#product-form');
document.querySelectorAll('input[type="password"]').forEach((input) => {
  const wrapper = document.createElement('span');
  wrapper.className = 'password-visibility';
  input.parentNode.insertBefore(wrapper, input);
  wrapper.appendChild(input);
  const toggle = document.createElement('button');
  toggle.className = 'password-visibility-toggle';
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'Mostrar contraseña');
  toggle.setAttribute('aria-pressed', 'false');
  toggle.title = 'Mostrar contraseña';
  toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12 18.3 18.2 12 18.2 2.2 12 2.2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
  toggle.addEventListener('click', () => {
    const showing = input.type === 'password';
    input.type = showing ? 'text' : 'password';
    toggle.setAttribute('aria-label', showing ? 'Ocultar contraseña' : 'Mostrar contraseña');
    toggle.setAttribute('aria-pressed', String(showing));
    toggle.title = showing ? 'Ocultar contraseña' : 'Mostrar contraseña';
  });
  wrapper.appendChild(toggle);
});
const editor = $('#product-editor');

function setAdminTab(name) {
  const panels = [...document.querySelectorAll('[data-admin-tab-panel]')];
  const panel = panels.find((item) => item.dataset.adminTabPanel === name);
  if (!panel) return false;
  panels.forEach((item) => { item.hidden = item !== panel; });
  document.querySelectorAll('.admin-side-nav [data-admin-tab]').forEach((item) => {
    const active = item.dataset.adminTab === name;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  return true;
}
$('.admin-side-nav').addEventListener('click', (event) => {
  const link = event.target.closest('[data-admin-tab]');
  if (!link) return;
  event.preventDefault();
  setAdminTab(link.dataset.adminTab);
});
document.addEventListener('click', (event) => {
  const link = event.target.closest('[data-admin-tab-open]');
  if (!link) return;
  event.preventDefault();
  setAdminTab(link.dataset.adminTabOpen);
});

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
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

function applyCost() {
  const cost = Number($('#field-cost').value);
  if (!cost) { $('#field-price').value = ''; $('#field-credit-price').value = ''; return; }
  const { contado, credito } = priceForCost(cost);
  $('#field-price').value = contado;
  $('#field-credit-price').value = $('#field-credit-enabled').checked ? credito : '';
}

function notice(message, kind = '') {
  const node = !editor.hidden ? $('#editor-notice') : $(authView.hidden ? '#admin-notice-app' : '#admin-notice-login');
  node.textContent = message;
  node.className = `notice ${kind}`;
  node.hidden = !message;
}

async function request(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  const raw = await response.text().catch(() => '');
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (!response.ok) {
    const excerpt = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
    const message = String(data.error || excerpt || 'El servidor no devolvió detalles del error.');
    const detail = data.detail ? ' — ' + String(data.detail).slice(0, 240) : '';
    throw new Error('HTTP ' + response.status + ': ' + message + detail);
  }
  return data;
}

let adminHeartbeatTimer = null;
let adminLiveRefreshTimer = null;
let adminLoggedIn = false;
function stopAdminLiveUpdates() {
  adminLoggedIn = false;
  clearInterval(adminHeartbeatTimer);
  clearInterval(adminLiveRefreshTimer);
  adminHeartbeatTimer = null;
  adminLiveRefreshTimer = null;
}
function startAdminLiveUpdates() {
  adminLoggedIn = true;
  clearInterval(adminHeartbeatTimer);
  clearInterval(adminLiveRefreshTimer);
  const heartbeat = async () => {
    try {
      const session = await request('/api/admin/session');
      if (!session.authenticated) {
        stopAdminLiveUpdates();
        state.csrf = '';
        showLogin();
        notice('La sesión del administrador terminó o fue revocada.', 'error');
        return;
      }
    } catch { /* se conserva la vista durante interrupciones breves de red */ }
  };
  heartbeat();
  adminHeartbeatTimer = setInterval(heartbeat, 15000);
  adminLiveRefreshTimer = setInterval(() => {
    if (!adminLoggedIn || appView.hidden || $('#command-audit-section').hidden) return;
    refreshAdminAudit(true);
    refreshAdminPresence(true);
    if (state.adminRole === 'owner') refreshAdminUsers(true);
  }, 8000);
}
function showLogin() {
  stopAdminLiveUpdates();
  authView.hidden = false;
  appView.hidden = true;
  $('#admin-choice-view').hidden = true;
  $('#switch-admin-panel').hidden = true;
  $('#logout-button').hidden = true;
  $('#setup-form').hidden = true;
  $('#login-form').hidden = false;
}

function showSetup() {
  authView.hidden = false;
  appView.hidden = true;
  $('#admin-choice-view').hidden = true;
  $('#switch-admin-panel').hidden = true;
  $('#logout-button').hidden = true;
  $('#login-form').hidden = true;
  $('#setup-form').hidden = false;
  $('#admin-setup-name').focus();
}

function showAdminChoice() {
  authView.hidden = true;
  appView.hidden = true;
  $('#admin-choice-view').hidden = false;
  $('#logout-button').hidden = false;
  $('#switch-admin-panel').hidden = true;
}

async function enterPanel() {
  const response = await fetch('/api/admin/products?limit=1', { credentials: 'same-origin' });
  if (response.status === 401) return showLogin();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'No se pudo cargar el catálogo del panel.');
  if (typeof data.total !== 'number' || !Number.isFinite(data.total)) throw new Error(data.error || 'El servidor no devolvió el catálogo del panel.');
  authView.hidden = true;
  $('#admin-choice-view').hidden = true;
  appView.hidden = false;
  $('#logout-button').hidden = false;
  $('#switch-admin-panel').hidden = false;
  state.total = data.total;
  $('#admin-total').textContent = data.total.toLocaleString('es-CO');
  try {
    await loadProducts();
    await loadDiscountRules();
  } catch (error) {
    notice(`Sesión válida, pero no se pudo cargar toda la información del panel: ${error.message}`, 'error');
  }
}

async function openPanel() {
  try {
    const session = await request('/api/admin/session');
    if (session.authenticated) {
      state.csrf = session.csrf || '';
      state.adminRole = session.role === 'staff' ? 'staff' : 'owner';
      startAdminLiveUpdates();
      return showAdminChoice();
    }
    if (session.setupRequired) return showSetup();
    showLogin();
  } catch (error) {
    showLogin();
    notice(error.message || 'No se pudo verificar la sesión del administrador.', 'error');
  }
}

async function loadProducts() {
  const params = new URLSearchParams({ offset: String(state.offset), limit: String(state.limit), q: state.search, category: state.category, subcategory: state.subcategory, filter: state.filter });
  const data = await request(`/api/admin/products?${params}`);
  state.total = data.total;
  state.categories = data.categories || [];
  catalogSubcategories = { ...defaultCatalogSubcategories, ...(data.subcategoryMap || {}) };
  refreshDiscountTaxonomy();
  $('#category-filter').innerHTML = '<option value="">Todas las categorías</option>' + state.categories.map((category) => `<option value="${escapeHtml(category.name)}">${escapeHtml(category.name)}</option>`).join('');
  $('#category-filter').value = state.category;
  paintSubcategoryOptions();
  const categorySelect = $('#new-subcategory-category');
  if (categorySelect) {
    const selectedParent = categorySelect.value;
    categorySelect.innerHTML = '<option value="">Elige un catálogo</option>' + state.categories.map((category) => '<option value="' + escapeHtml(category.name) + '">' + escapeHtml(category.name) + '</option>').join('');
    if (state.categories.some((category) => category.name === selectedParent)) categorySelect.value = selectedParent;
  }
  const summary = data.summary || {};
  $('#stat-total').textContent = Number(summary.total ?? state.total).toLocaleString('es-CO');
  $('#stat-available').textContent = Number(summary.available || 0).toLocaleString('es-CO');
  $('#stat-no-image').textContent = Number(summary.noImage || 0).toLocaleString('es-CO');
  $('#admin-total').textContent = data.total.toLocaleString('es-CO');
  $('#product-rows').innerHTML = data.products.map((product) => `
    <tr>
      <td><img class="product-thumb" src="${escapeHtml(product.image || 'icon.png')}" alt="" onerror="this.src='icon.png'"></td>
      <td><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.id)}</small></td>
      <td>${escapeHtml(product.categories?.[0]?.name || 'Sin categoría')}</td>
      <td>${Number(product.price || 0).toLocaleString('es-CO')}</td>
      <td><label class="admin-product-active"><input class="admin-switch-input" type="checkbox" role="switch" data-active-toggle="${escapeHtml(product.id)}" aria-label="${product.active === false ? 'Activar' : 'Desactivar'} ${escapeHtml(product.name)}" ${product.active === false ? '' : 'checked'}><span class="admin-switch-label">${product.active === false ? 'Inactivo' : 'Activo'}</span></label></td>
      <td><div class="row-actions"><button class="small-button" data-edit="${escapeHtml(product.id)}">Editar</button><button class="small-button danger-text" data-delete="${escapeHtml(product.id)}" data-name="${escapeHtml(product.name)}">Eliminar</button></div></td>
    </tr>`).join('');
  $('#page-label').textContent = state.total ? `${state.offset + 1}–${Math.min(state.offset + data.products.length, state.total)} de ${state.total}` : '0 productos';
  $('#page-prev').disabled = state.offset === 0;
  $('#page-next').disabled = state.offset + state.limit >= state.total;
  $('#empty-state').hidden = data.products.length !== 0;
  $('#product-table').hidden = data.products.length === 0;
}

function formatMoney(value) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number(value) || 0);
}

function showEditor(product = null) {
  productForm.reset();
  $('#edit-id').value = product?.id || '';
  $('#edit-title').textContent = product ? 'Editar producto' : 'Agregar producto';
  $('#field-name').value = product?.name || '';
  $('#field-brand').value = product?.brand || '';
  const brandOptions = [...new Set([...state.subcategories, ...Object.values(catalogSubcategories).flat()])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
  $('#brand-options').innerHTML = brandOptions.map((name) => '<option value="' + escapeHtml(name) + '"></option>').join('');
  const contado = product?.variants?.find((variant) => /contado/i.test(variant.label)) || product?.variants?.find((variant) => /precio único/i.test(variant.label));
  const credito = product?.variants?.find((variant) => /cr[eé]dito/i.test(variant.label));
  $('#field-cost').value = product?.cost || contado?.price || product?.price || '';
  $('#field-credit-enabled').checked = product ? Boolean(credito) : true;
  $('#field-credit-price').disabled = !$('#field-credit-enabled').checked;
  applyCost();
  $('#field-category').value = product?.categories?.[0]?.name || '';
  $('#field-description').value = product?.description || '';
  productImages = [...new Set((product?.images?.length ? product.images : (product?.image ? [product.image] : [])).filter(Boolean))].slice(0, 4);
  $('#field-image').value = productImages[0] || '';
  $('#image-preview').src = productImages[0] || '';
  $('#image-preview').hidden = !productImages[0];
  $('#image-file').value = '';
  renderProductImageGallery();
  $('#category-options').innerHTML = [...new Map([...state.categories.map((category) => category.name), ...categoryOptions].map((name) => [name.toLocaleLowerCase('es'), name])).values()].map((name) => `<option value="${escapeHtml(name)}"></option>`).join('');
  editor.hidden = false;
  document.body.classList.add('modal-open');
  $('#field-name').focus();
}

function hideEditor() {
  editor.hidden = true;
  document.body.classList.remove('modal-open');
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  notice('Verificando acceso…');
  try {
    const data = await request('/api/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: $('#admin-identifier').value.trim(), password: $('#admin-password').value }),
    });
    state.csrf = data.csrf;
    state.adminRole = data.role === 'staff' ? 'staff' : 'owner';
    startAdminLiveUpdates();
    notice('');
    showAdminChoice();
  } catch (error) { notice(error.message, 'error'); }
});

$('#setup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  notice('Creando la cuenta de administrador…');
  try {
    const data = await request('/api/admin/setup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('#admin-setup-name').value.trim(),
        username: $('#admin-setup-username').value.trim(),
        email: $('#admin-setup-email').value.trim(),
        password: $('#admin-setup-password').value,
      }),
    });
    state.csrf = data.csrf;
    state.adminRole = data.role === 'staff' ? 'staff' : 'owner';
    startAdminLiveUpdates();
    notice('');
    showAdminChoice();
  } catch (error) { notice(error.message, 'error'); }
});

$('#open-content-admin').addEventListener('click', async (event) => {
  event.preventDefault();
  try { await enterPanel(); }
  catch (error) { showAdminChoice(); $('#admin-notice-app').textContent = error.message; $('#admin-notice-app').className = 'notice error'; $('#admin-notice-app').hidden = false; }
});
$('#switch-admin-panel').addEventListener('click', () => showAdminChoice());

$('#logout-button').addEventListener('click', async () => {
  stopAdminLiveUpdates();
  try { await request('/api/admin/logout', { method: 'POST' }); } catch { /* limpiar la vista igualmente */ }
  $('#admin-password').value = '';
  showLogin();
});

$('#reclassify-categories').addEventListener('click', async () => {
  const button = $('#reclassify-categories');
  if (button.disabled) return;
  button.disabled = true;
  const oldText = button.textContent;
  button.textContent = 'Clasificando…';
  notice('Clasificando productos según su nombre, marca y categoría actual…');
  try {
    const result = await request('/api/admin/categories/reclassify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrf: state.csrf }),
    });
    const countSummary = Object.entries(result.counts || {}).map(([name, count]) => `${name}: ${count}`).join(' · ');
    const remaining = Number(result.unclassifiedTotal || 0);
    const subcategoryReview = Number(result.subcategoriesUnassigned || 0);
    const pendingCount = remaining + subcategoryReview;
    const examples = [
      ...(result.unclassifiedExamples || []),
      ...(result.unassignedSubcategoryExamples || []),
      ...(result.ambiguousExamples || []),
    ].slice(0, 3).map((product) => product.name).filter(Boolean).join(', ');
    const pendingText = pendingCount
      ? ` Pendientes de revisión: ${remaining} sin catálogo y ${subcategoryReview} sin subcatálogo${examples ? `. Ejemplos: ${examples}.` : '.'}`
      : '';
    notice(`Listo: ${result.updated} productos corregidos; ${result.subcategoriesAssigned || 0} subcatálogos asignados.${pendingText}${countSummary ? ` Catálogos: ${countSummary}` : ''}`, pendingCount ? '' : 'success');
    await loadProducts();
  } catch (error) {
    notice(error.message, 'error');
  } finally {
    button.disabled = false;
    button.textContent = oldText;
  }
});
$('#new-product').addEventListener('click', () => showEditor());
$('#cancel-editor').addEventListener('click', hideEditor);
$('#close-editor').addEventListener('click', hideEditor);
editor.addEventListener('click', (event) => { if (event.target === editor) hideEditor(); });

$('#product-rows').addEventListener('change', async (event) => {
  const toggle = event.target.closest('[data-active-toggle]');
  if (!toggle) return;
  const previous = !toggle.checked;
  toggle.disabled = true;
  try {
    await request('/api/admin/products/active', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: toggle.dataset.activeToggle, active: toggle.checked, csrf: state.csrf }),
    });
    notice(toggle.checked ? 'Producto activado.' : 'Producto desactivado. Se conserva en el administrador.', 'success');
    await loadProducts();
  } catch (error) {
    toggle.checked = previous;
    toggle.disabled = false;
    notice(error.message || 'No se pudo cambiar el estado del producto.', 'error');
  }
});

$('#product-rows').addEventListener('click', async (event) => {
  const editButton = event.target.closest('[data-edit]');
  if (editButton) {
    try {
      const data = await request(`/api/admin/products?id=${encodeURIComponent(editButton.dataset.edit)}&limit=1`);
      const product = data.products.find((item) => item.id === editButton.dataset.edit);
      if (product) showEditor(product);
    } catch (error) { notice(error.message, 'error'); }
  }
  const deleteButton = event.target.closest('[data-delete]');
  if (deleteButton && confirm(`¿Eliminar “${deleteButton.dataset.name}” del catálogo?`)) {
    try {
      await request('/api/admin/products', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteButton.dataset.delete, csrf: state.csrf }),
      });
      notice('Producto eliminado.', 'success');
      if (state.offset && state.offset >= state.total - 1) state.offset -= state.limit;
      await loadProducts();
    } catch (error) { notice(error.message, 'error'); }
  }
});

$('#product-search').addEventListener('input', () => {
  clearTimeout(window.searchTimer);
  window.searchTimer = setTimeout(() => {
    state.search = $('#product-search').value.trim();
    state.offset = 0;
    loadProducts().catch((error) => notice(error.message, 'error'));
  }, 250);
});

const imageKitSettingsModal = $('#imagekit-settings-modal');
const imageKitSettingsNotice = $('#imagekit-settings-notice');
function imageKitSettingsMessage(message, kind = '') {
  imageKitSettingsNotice.textContent = message;
  imageKitSettingsNotice.className = 'notice ' + kind;
  imageKitSettingsNotice.hidden = !message;
}
function closeImageKitSettings() {
  imageKitSettingsModal.hidden = true;
  document.body.classList.remove('modal-open');
}
$('#imagekit-settings-open').addEventListener('click', () => {
  imageKitSettingsMessage('');
  $('#imagekit-public-key').value = '';
  imageKitSettingsModal.hidden = false;
  document.body.classList.add('modal-open');
  $('#imagekit-public-key').focus();
});
$('#imagekit-settings-close').addEventListener('click', closeImageKitSettings);
$('#imagekit-settings-cancel').addEventListener('click', closeImageKitSettings);
imageKitSettingsModal.addEventListener('click', (event) => { if (event.target === imageKitSettingsModal) closeImageKitSettings(); });
$('#imagekit-settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#imagekit-settings-save');
  button.disabled = true;
  imageKitSettingsMessage('Guardando la clave pública…');
  try {
    await request('/api/admin/settings/imagekit-public-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publicKey: $('#imagekit-public-key').value.trim(), csrf: state.csrf }) });
    $('#imagekit-public-key').value = '';
    imageKitSettingsMessage('Clave pública guardada. Ya puedes volver a cargar las imágenes.');
  } catch (error) { imageKitSettingsMessage(error.message, 'error'); }
  finally { button.disabled = false; }
});

const taxonomyModal = $('#taxonomy-modal');
const taxonomyNotice = $('#taxonomy-notice');
function taxonomyMessage(message, kind = '') {
  taxonomyNotice.textContent = message;
  taxonomyNotice.className = 'notice ' + kind;
  taxonomyNotice.hidden = !message;
}
function openTaxonomyModal(mode) {
  taxonomyMessage('');
  $('#category-create-form').hidden = mode === 'subcategory';
  $('#subcategory-create-form').hidden = mode === 'category';
  taxonomyModal.hidden = false;
  document.body.classList.add('modal-open');
  (mode === 'category' ? $('#new-category-name') : $('#new-subcategory-category')).focus();
}
function closeTaxonomyModal() {
  taxonomyModal.hidden = true;
  document.body.classList.remove('modal-open');
}
$('#create-category-open').addEventListener('click', () => openTaxonomyModal('category'));
$('#create-subcategory-open').addEventListener('click', () => openTaxonomyModal('subcategory'));
$('#taxonomy-close').addEventListener('click', closeTaxonomyModal);
taxonomyModal.addEventListener('click', (event) => { if (event.target === taxonomyModal) closeTaxonomyModal(); });
$('#category-create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  taxonomyMessage('Guardando catálogo…');
  try {
    const result = await request('/api/admin/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#new-category-name').value.trim(), csrf: state.csrf }) });
    $('#new-category-name').value = '';
    state.categories = result.categories || state.categories;
    state.category = result.name || '';
    state.subcategory = '';
    state.offset = 0;
    await loadProducts();
    taxonomyMessage('Catálogo creado y listo para usar.');
  } catch (error) { taxonomyMessage(error.message, 'error'); }
  finally { button.disabled = false; }
});
$('#subcategory-create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  taxonomyMessage('Guardando subcatálogo…');
  try {
    const result = await request('/api/admin/subcategories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: $('#new-subcategory-category').value, name: $('#new-subcategory-name').value.trim(), csrf: state.csrf }) });
    catalogSubcategories = { ...catalogSubcategories, ...(result.subcategoryMap || {}) };
    state.category = result.category || '';
    state.subcategory = result.name || '';
    state.offset = 0;
    await loadProducts();
    taxonomyMessage('Subcatálogo creado y listo para usar.');
  } catch (error) { taxonomyMessage(error.message, 'error'); }
  finally { button.disabled = false; }
});

const CATEGORY_IMAGE_ORDER = ['Juguetes', 'Navidad', 'Barriles', 'Celulares', 'Tecnología para tu negocio', 'Ejercicio y salud', 'Almacenamiento', 'Accesorios Computador', 'Bebés', 'Mascotas', 'Gafas', 'Iluminación y decoración', 'Energía solar', 'Accesorios Motos/Carros', 'Proyectores', 'Portátiles y Monitores', 'Patinetas Eléctricas', 'Ferretería', 'Juegos y Pasatiempos', 'Impresoras', 'Consolas y Videojuegos', 'Accesorios Celular', 'Audio y Micrófonos', 'Belleza y Cuidado Personal', 'Cámara de Seguridad', 'Cámara y Trípodes', 'Cargadores y Power Bank', 'Cocina', 'Tablets', 'Hogar', 'Smartwatch', 'Drones', 'Tu TV', 'Motos Eléctricas', 'Audífonos', 'Sonido'];
const categoryImageModal = $('#category-image-modal');
const categoryImageForm = $('#category-image-form');
let pendingCategoryImage = '';
function categoryImageKey(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}
function categoryImageMessage(message, kind = '') {
  const node = $('#category-image-notice');
  node.textContent = message;
  node.className = 'notice ' + kind;
  node.hidden = !message;
}
function savedCategoryImage(name) {
  const key = categoryImageKey(name);
  return state.categories.find((item) => categoryImageKey(item.name) === key && item.image)?.image
    || state.categories.find((item) => categoryImageKey(item.name) === key)?.image || '';
}
function paintCategoryImagePreview(image) {
  const preview = $('#category-image-preview');
  const placeholder = $('#category-image-placeholder');
  preview.src = image || '';
  preview.hidden = !image;
  placeholder.hidden = Boolean(image);
}
function refreshCategoryImageOptions() {
  const select = $('#category-image-category');
  const selected = select.value;
  const seen = new Set();
  const choices = CATEGORY_IMAGE_ORDER.filter((name) => {
    const key = categoryImageKey(name);
    if (!name || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  select.innerHTML = choices.map((name) => '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>').join('');
  if (choices.some((name) => categoryImageKey(name) === categoryImageKey(selected))) {
    select.value = choices.find((name) => categoryImageKey(name) === categoryImageKey(selected));
  }
  paintCategoryImagePreview(savedCategoryImage(select.value));
}
function closeCategoryImageModal() {
  categoryImageModal.hidden = true;
  document.body.classList.remove('modal-open');
  pendingCategoryImage = '';
  $('#category-image-file').value = '';
  $('#category-image-save').disabled = true;
  categoryImageMessage('');
}
$('#category-images-open').addEventListener('click', () => {
  refreshCategoryImageOptions();
  categoryImageMessage('');
  categoryImageModal.hidden = false;
  document.body.classList.add('modal-open');
});
$('#category-image-close').addEventListener('click', closeCategoryImageModal);
$('#category-image-cancel').addEventListener('click', closeCategoryImageModal);
categoryImageModal.addEventListener('click', (event) => { if (event.target === categoryImageModal) closeCategoryImageModal(); });
$('#category-image-category').addEventListener('change', () => {
  pendingCategoryImage = '';
  $('#category-image-file').value = '';
  $('#category-image-save').disabled = true;
  paintCategoryImagePreview(savedCategoryImage($('#category-image-category').value));
});
async function prepareCategoryImage(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) return categoryImageMessage('Elige o pega una imagen JPG, PNG o WebP.', 'error');
  try {
    categoryImageMessage('Preparando imagen…');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(700 / bitmap.width, 700 / bitmap.height, 1);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo procesar la imagen en este navegador.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    pendingCategoryImage = canvas.toDataURL('image/webp', 0.82);
    if (pendingCategoryImage.length > 5_000_000) throw new Error('La imagen pesa demasiado. Prueba con otra más pequeña.');
    paintCategoryImagePreview(pendingCategoryImage);
    $('#category-image-save').disabled = false;
    categoryImageMessage('Vista previa lista. Pulsa Guardar imagen para aplicarla.', 'success');
  } catch (error) {
    pendingCategoryImage = '';
    paintCategoryImagePreview(savedCategoryImage($('#category-image-category').value));
    categoryImageMessage(error.message || 'No se pudo procesar la imagen.', 'error');
  }
}
$('#category-image-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  await prepareCategoryImage(file);
});

const categoryImageDropZone = $('.category-image-preview-box');
categoryImageDropZone.addEventListener('dragenter', (event) => {
  event.preventDefault();
  categoryImageDropZone.classList.add('drag-active');
});
categoryImageDropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
categoryImageDropZone.addEventListener('dragleave', (event) => {
  if (!categoryImageDropZone.contains(event.relatedTarget)) categoryImageDropZone.classList.remove('drag-active');
});
categoryImageDropZone.addEventListener('drop', async (event) => {
  event.preventDefault();
  categoryImageDropZone.classList.remove('drag-active');
  await prepareCategoryImage(Array.from(event.dataTransfer?.files || []).find((file) => file.type.startsWith('image/')));
});
categoryImageForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingCategoryImage) return categoryImageMessage('Primero elige una imagen.', 'error');
  const button = $('#category-image-save');
  button.disabled = true;
  button.textContent = 'Subiendo…';
  categoryImageMessage('Subiendo a ImageKit y guardando…');
  try {
    const result = await request('/api/admin/categories/image-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('#category-image-category').value, dataUrl: pendingCategoryImage, csrf: state.csrf }),
    });
    state.categories = state.categories.map((item) => categoryImageKey(item.name) === categoryImageKey(result.name) ? { ...item, image: result.image } : item);
    if (!state.categories.some((item) => categoryImageKey(item.name) === categoryImageKey(result.name))) state.categories.push({ name: result.name, image: result.image });
    paintCategoryImagePreview(result.image);
    pendingCategoryImage = '';
    button.disabled = true;
    categoryImageMessage(result.cleanup?.warning ? 'Imagen guardada. No se pudo borrar de ImageKit la imagen anterior.' : 'Imagen guardada. Ya aparecerá en los botones del inicio y del catálogo.', result.cleanup?.warning ? 'error' : 'success');
    await loadProducts();
  } catch (error) {
    categoryImageMessage(error.message || 'No se pudo guardar la imagen.', 'error');
    button.disabled = !pendingCategoryImage;
  } finally {
    button.textContent = 'Guardar imagen';
  }
});

$('#subcategory-filter').addEventListener('change', () => { state.subcategory = $('#subcategory-filter').value; state.offset = 0; loadProducts().catch((error) => notice(error.message, 'error')); });
$('#category-filter').addEventListener('change', () => {
  state.category = $('#category-filter').value;
  state.subcategory = '';
  paintSubcategoryOptions();
  state.offset = 0;
  loadProducts().catch((error) => notice(error.message, 'error'));
});

$('#product-filter').addEventListener('change', () => {
  state.filter = $('#product-filter').value;
  state.offset = 0;
  loadProducts().catch((error) => notice(error.message, 'error'));
});

$('#reset-filters').addEventListener('click', () => {
  state.search = '';
  state.category = '';
  state.subcategory = '';
  state.filter = '';
  state.offset = 0;
  $('#product-search').value = '';
  $('#category-filter').value = '';
  $('#subcategory-filter').value = '';
  $('#product-filter').value = '';
  loadProducts().catch((error) => notice(error.message, 'error'));
});

async function collectProducts(filtered = true) {
  const products = [];
  let total = 0;
  let offset = 0;
  let categories = [];
  do {
    const params = new URLSearchParams({ offset: String(offset), limit: '100' });
    if (filtered) {
      params.set('q', state.search);
      params.set('category', state.category);
      params.set('filter', state.filter);
    }
    const data = await request(`/api/admin/products?${params}`);
    total = data.total;
    categories = data.categories || categories;
    if (!data.products.length) break;
    products.push(...data.products);
    offset += data.products.length;
    if (products.length >= total) break;
  } while (offset < total);
  return { products, categories };
}

function downloadFile(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

async function exportProducts(format) {
  const button = format === 'csv' ? $('#export-csv') : $('#backup-json');
  button.disabled = true;
  notice(format === 'csv' ? 'Preparando el CSV con los filtros actuales…' : 'Preparando el respaldo completo del catálogo…');
  try {
    const { products, categories } = await collectProducts(format === 'csv');
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      const columns = ['id', 'sku', 'name', 'brand', 'category', 'price', 'image', 'description'];
      const rows = products.map((product) => [
        product.id, product.sku || '', product.name, product.brand, product.categories?.[0]?.name || '', product.price, product.image,
        String(product.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
      ]);
      const content = [columns, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
      downloadFile(`catalogo-filtrado-${stamp}.csv`, `\uFEFF${content}`, 'text/csv;charset=utf-8');
      notice(`CSV descargado: ${products.length.toLocaleString('es-CO')} productos.`, 'success');
    } else {
      const backup = { exportedAt: new Date().toISOString(), total: products.length, categories, products };
      downloadFile(`respaldo-catalogo-${stamp}.json`, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      notice(`Respaldo JSON descargado: ${products.length.toLocaleString('es-CO')} productos.`, 'success');
    }
  } catch (error) { notice(error.message || 'No se pudo preparar la descarga.', 'error'); }
  finally { button.disabled = false; }
}

$('#export-csv').addEventListener('click', () => exportProducts('csv'));
$('#backup-json').addEventListener('click', () => exportProducts('json'));

$('#page-prev').addEventListener('click', () => { state.offset = Math.max(0, state.offset - state.limit); loadProducts().catch((error) => notice(error.message, 'error')); });
$('#page-next').addEventListener('click', () => { state.offset += state.limit; loadProducts().catch((error) => notice(error.message, 'error')); });

let productOverlayPromise;
async function loadProductOverlay() {
  if (!productOverlayPromise) {
    productOverlayPromise = fetch('/assets/img/plantilla-producto.png', { cache: 'force-cache' })
      .then((response) => {
        if (!response.ok) throw new Error('No se pudo cargar la plantilla del producto.');
        return response.blob();
      })
      .then((blob) => createImageBitmap(blob));
  }
  return productOverlayPromise;
}

async function uploadProductImage(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) return notice('Selecciona una imagen JPG, PNG o WebP.', 'error');
  if (file.size > 15 * 1024 * 1024) return notice('La foto supera 15 MB. Redúcela o elige una más pequeña.', 'error');
  const saveButton = $('#save-product');
  const existingImage = productImages[0] || '';
  let localPreviewReady = false;
  state.uploadingImage = true;
  saveButton.disabled = true;
  saveButton.textContent = 'Subiendo imagen…';
  try {
    notice('Preparando imagen…');
    const [productBitmap, overlay] = await Promise.all([
      createImageBitmap(file, { resizeWidth: 1400, resizeQuality: 'high' }),
      loadProductOverlay(),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = overlay.width;
    canvas.height = overlay.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo preparar la imagen en este navegador.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const maxWidth = canvas.width * 0.94;
    const maxHeight = canvas.height * 0.94;
    const scale = Math.min(maxWidth / productBitmap.width, maxHeight / productBitmap.height);
    const width = productBitmap.width * scale;
    const height = productBitmap.height * scale;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(productBitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    context.drawImage(overlay, 0, 0, canvas.width, canvas.height);
    productBitmap.close();
    const dataUrl = canvas.toDataURL('image/webp', 0.82);
    if (dataUrl.length > 5_300_000) throw new Error('La imagen sigue siendo muy pesada. Prueba con otra más pequeña.');
    $('#image-preview').src = dataUrl;
    $('#image-preview').hidden = false;
    localPreviewReady = true;
    notice('Subiendo imagen…');
    const controller = new AbortController();
    const uploadTimeout = setTimeout(() => controller.abort(), 45_000);
    let uploaded;
    try {
      uploaded = await request('/api/admin/upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl, csrf: state.csrf }), signal: controller.signal,
      });
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('La subida tardó más de 45 segundos y se canceló. Puedes guardar el producto sin imagen e intentarlo luego.');
      throw error;
    } finally { clearTimeout(uploadTimeout); }
    addProductImage(uploaded.image);
    notice('Imagen subida. Guarda el producto para aplicar los cambios.', 'success');
  } catch (error) {
    if (!localPreviewReady) {
      $('#image-preview').src = existingImage;
      $('#image-preview').hidden = !existingImage;
    }
    const detail = error.message || 'No se pudo subir la imagen.';
    notice(localPreviewReady ? `${detail} La vista previa se conserva; el producto puede guardarse sin esta imagen.` : detail, 'error');
  } finally {
    state.uploadingImage = false;
    saveButton.disabled = false;
    saveButton.textContent = 'Guardar producto';
  }
}
const imageDropZone = $('.image-row');
function renderProductImageGallery() {
  const gallery = $('#image-gallery');
  if (!gallery) return;
  $('#image-gallery-count').textContent = `${productImages.length} de 4`;
  $('#field-image').value = productImages[0] || '';
  $('#image-preview').src = productImages[0] || '';
  $('#image-preview').hidden = !productImages[0];
  gallery.innerHTML = productImages.map((src, index) => `<div class="image-gallery-item ${index === 0 ? 'is-primary' : ''}"><img src="${escapeHtml(src)}" alt="Foto ${index + 1}" loading="lazy" /><div><button type="button" data-gallery-primary="${index}">${index === 0 ? 'Principal' : 'Hacer principal'}</button><button type="button" data-gallery-remove="${index}">Quitar</button></div></div>`).join('');
}
function addProductImage(src) {
  if (!src || productImages.includes(src)) return;
  if (productImages.length >= 4) return notice('La galería admite hasta 4 fotos.', 'error');
  productImages.push(src);
  renderProductImageGallery();
  notice('Foto agregada a la galería. Guarda el producto para conservarla.', 'success');
}
$('#image-gallery').addEventListener('click', (event) => {
  const primary = event.target.closest('[data-gallery-primary]');
  const remove = event.target.closest('[data-gallery-remove]');
  if (primary) { const [item] = productImages.splice(Number(primary.dataset.galleryPrimary), 1); productImages.unshift(item); }
  else if (remove) productImages.splice(Number(remove.dataset.galleryRemove), 1);
  renderProductImageGallery();
});
function isZipFile(file) {
  return window.AlxZip ? window.AlxZip.isZip(file) : /\.zip$/i.test(file?.name || '');
}

async function expandImageSelection(files) {
  const images = [];
  for (const file of files) {
    if (!isZipFile(file)) {
      if (file.type.startsWith('image/')) images.push(file);
      continue;
    }
    if (!window.AlxZip) {
      notice('No se pudo cargar el lector de ZIP. Recarga la página e inténtalo de nuevo.', 'error');
      continue;
    }
    notice(`Abriendo ${file.name}…`);
    try {
      const extracted = await window.AlxZip.extractImages(file);
      if (!extracted.length) {
        notice(`El ZIP ${file.name} no contiene imágenes JPG, PNG o WebP.`, 'error');
        continue;
      }
      images.push(...extracted);
      notice(`${file.name}: ${extracted.length} imagen(es) encontrada(s).`);
    } catch (error) {
      notice(error.message || `No se pudo abrir ${file.name}.`, 'error');
    }
  }
  return images;
}

async function uploadImageSelection(files) {
  if (!files.length) return;
  const room = 4 - productImages.length;
  if (room <= 0) return notice('La galería ya tiene 4 fotos. Quita alguna antes de agregar más.', 'error');
  const selected = files.slice(0, room);
  const skipped = files.length - selected.length;
  const before = productImages.length;
  for (const file of selected) {
    if (productImages.length >= 4) break;
    await uploadProductImage(file);
  }
  if (skipped > 0) {
    notice(`Se agregaron ${productImages.length - before} foto(s). ${skipped} no se agregaron porque cada producto admite 4.`, 'error');
  }
}

$('#image-file').addEventListener('change', async (event) => {
  const files = [...(event.target.files || [])];
  event.target.value = '';
  const images = await expandImageSelection(files);
  await uploadImageSelection(images);
});

imageDropZone.addEventListener('dragenter', (event) => {
  event.preventDefault();
  imageDropZone.classList.add('drag-active');
});
imageDropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
imageDropZone.addEventListener('dragleave', (event) => {
  if (!imageDropZone.contains(event.relatedTarget)) imageDropZone.classList.remove('drag-active');
});
imageDropZone.addEventListener('drop', async (event) => {
  event.preventDefault();
  imageDropZone.classList.remove('drag-active');
  const files = [...(event.dataTransfer?.files || [])];
  const images = await expandImageSelection(files);
  if (!images.length) return notice('Arrastra imágenes o un archivo ZIP con imágenes.', 'error');
  await uploadImageSelection(images);
});

document.addEventListener('paste', async (event) => {
  const clipboardImages = [...(event.clipboardData?.items || [])]
    .filter((item) => item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter(Boolean);
  if (!clipboardImages.length) return;

  if (!categoryImageModal.hidden) {
    event.preventDefault();
    await prepareCategoryImage(clipboardImages[0]);
    return;
  }
  if ($('#product-editor').hidden) return;
  event.preventDefault();
  await uploadImageSelection(clipboardImages);
});

productForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.uploadingImage) return notice('Espera a que termine la subida de la imagen.', 'error');
  const name = $('#field-name').value.trim();
  const cost = Number($('#field-cost').value);
  const category = $('#field-category').value.trim();
  if (!name) { notice('Escribe el nombre del producto.', 'error'); $('#field-name').focus(); return; }
  if (!Number.isFinite(cost) || cost <= 0) { notice('Escribe un costo mayor que cero.', 'error'); $('#field-cost').focus(); return; }
  if (!category) { notice('Escribe o selecciona una categoría.', 'error'); $('#field-category').focus(); return; }
  const button = $('#save-product');
  button.disabled = true;
  button.textContent = 'Guardando…';
  notice('Enviando el producto al servidor…');
  const product = {
    id: $('#edit-id').value || undefined, name, brand: $('#field-brand').value,
    cost, price: Number($('#field-price').value),
    offerCredit: $('#field-credit-enabled').checked,
    creditPrice: $('#field-credit-enabled').checked ? Number($('#field-credit-price').value || $('#field-price').value) : null,
    category,
    description: $('#field-description').value, image: productImages[0] || '', images: productImages, csrf: state.csrf,
  };
  const saveController = new AbortController();
  const saveTimeout = setTimeout(() => saveController.abort(), 30_000);
  try {
    await request('/api/admin/products', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(product), signal: saveController.signal,
    });
    hideEditor();
    notice('Producto guardado correctamente.', 'success');
    try { await loadProducts(); }
    catch (error) { notice(`El producto sí se guardó, pero no se pudo actualizar la lista: ${error.message}`, 'error'); }
  } catch (error) {
    notice(error.name === 'AbortError' ? 'El servidor no respondió en 30 segundos. Revisa si el producto aparece en la lista antes de volver a guardarlo.' : error.message, 'error');
  } finally { clearTimeout(saveTimeout); button.disabled = false; button.textContent = 'Guardar producto'; }
});
$('#field-credit-enabled').addEventListener('change', (event) => {
  $('#field-credit-price').disabled = !event.target.checked;
  applyCost();
});

$('#field-cost').addEventListener('input', applyCost);

$('#field-image').addEventListener('input', () => {
  const image = $('#field-image').value.trim();
  $('#image-preview').src = image;
  $('#image-preview').hidden = !image;
});

openPanel();

$('#delete-all-products')?.addEventListener('click', async () => {
  if (!confirm('¿Seguro que quieres borrar TODOS los productos del catálogo? Esta acción no se puede deshacer.')) return;
  if (!confirm('Confirmación final: se eliminarán todos los productos. ¿Continuar?')) return;
  const button = $('#delete-all-products');
  button.disabled = true;
  try {
    const result = await request('/api/admin/products/all', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: state.csrf, confirm: 'DELETE_ALL_PRODUCTS' }) });
    notice(`Se eliminaron ${result.deleted} productos.`, 'success');
    state.offset = 0;
    await loadProducts();
  } catch (error) { notice(error.message, 'error'); }
  finally { button.disabled = false; }
});

$('#delete-all-images')?.addEventListener('click', async () => {
  if (!confirm('Se eliminarán de forma permanente las imágenes de GitHub y las imágenes antiguas de ImageKit, y se quitarán las fotos de todos los productos. Esta acción no se puede deshacer. ¿Continuar?')) return;
  if (!confirm('Confirmación final: ¿borrar todas las imágenes de la tienda y vaciar sus galerías?')) return;
  const button = $('#delete-all-images');
  button.disabled = true;
  let deletedImages = 0;
  try {
    let done = false;
    let attempts = 0;
    while (!done && attempts < 1000) {
      attempts += 1;
      notice(deletedImages
        ? `Eliminando imágenes de GitHub/ImageKit… ${deletedImages.toLocaleString('es-CO')} borradas.`
        : 'Conectando con los repositorios de imágenes…');
      const result = await request('/api/admin/products/images/all', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csrf: state.csrf, confirm: 'DELETE_ALL_IMAGES' }),
      });
      deletedImages += Number(result.deletedImages || 0);
      done = Boolean(result.done);
      if (done) {
        state.offset = 0;
        await loadProducts();
        notice(`Listo: se borraron ${deletedImages.toLocaleString('es-CO')} imágenes de ImageKit y se vaciaron las galerías de ${Number(result.productsUpdated || 0).toLocaleString('es-CO')} productos.`, 'success');
      } else {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (!done) throw new Error('El proceso llegó al límite de pasos. Vuelve a pulsar el botón para continuar.');
  } catch (error) {
    notice(`Se habían borrado ${deletedImages.toLocaleString('es-CO')} imágenes antes del error. ${error.message}`, 'error');
  } finally {
    button.disabled = false;
  }
});


// Herramienta sencilla para actualizar la portada principal desde el panel de contenido.
(() => {
  const modal = document.querySelector('#banner-image-modal');
  const open = document.querySelector('#banner-image-open');
  if (!modal || !open) return;
  const preview = document.querySelector('#banner-image-preview');
  const placeholder = document.querySelector('#banner-image-placeholder');
  const dropzone = document.querySelector('#banner-image-dropzone');
  const fileInput = document.querySelector('#banner-image-file');
  const save = document.querySelector('#banner-image-save');
  const status = document.querySelector('#banner-image-notice');
  let selectedFile = null;
  let currentImage = '';

  const bannerNotice = (message, type = '') => {
    status.textContent = message;
    status.className = 'notice ' + type;
    status.hidden = !message;
  };
  const showImage = (src) => {
    preview.src = src || '';
    preview.hidden = !src;
    placeholder.hidden = Boolean(src);
  };
  const close = () => {
    modal.hidden = true;
    selectedFile = null;
    fileInput.value = '';
    save.disabled = true;
    bannerNotice('');
    document.body.classList.remove('modal-open');
  };
  const selectFile = (file) => {
    if (!file || !file.type.startsWith('image/')) return bannerNotice('Elige una imagen JPG, PNG o WebP.', 'error');
    selectedFile = file;
    showImage(URL.createObjectURL(file));
    save.disabled = false;
    bannerNotice('Vista previa lista. Pulsa “Guardar portada” para publicarla.');
  };
  open.addEventListener('click', async () => {
    modal.hidden = false;
    document.body.classList.add('modal-open');
    bannerNotice('Cargando la portada actual…');
    try {
      const data = await request('/api/catalog?limit=1');
      currentImage = data.bannerImage || '';
      showImage(currentImage);
      bannerNotice(currentImage ? 'Portada actual cargada. Selecciona otra imagen para cambiarla.' : 'Aún se muestra la portada predeterminada. Selecciona una imagen para cambiarla.');
    } catch (error) { bannerNotice(error.message, 'error'); }
  });
  document.querySelector('#banner-image-close').addEventListener('click', close);
  document.querySelector('#banner-image-cancel').addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  fileInput.addEventListener('change', () => selectFile(fileInput.files?.[0]));
  dropzone.addEventListener('dragover', (event) => { event.preventDefault(); dropzone.classList.add('drag-active'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-active'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('drag-active');
    selectFile(event.dataTransfer.files?.[0]);
  });
  dropzone.addEventListener('paste', (event) => {
    const item = [...(event.clipboardData?.items || [])].find((entry) => entry.type.startsWith('image/'));
    if (item) { event.preventDefault(); selectFile(item.getAsFile()); }
  });
  save.addEventListener('click', async () => {
    if (!selectedFile) return bannerNotice('Primero selecciona una imagen.', 'error');
    save.disabled = true;
    save.textContent = 'Guardando…';
    try {
      const bitmap = await createImageBitmap(selectedFile);
      const maxWidth = 2200, maxHeight = 1200;
      const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#101512';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const dataUrl = canvas.toDataURL('image/webp', .84);
      if (dataUrl.length > 5_300_000) throw new Error('La imagen es muy pesada. Prueba una de menor tamaño.');
      bannerNotice('Subiendo imagen…');
      const uploaded = await request('/api/admin/upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl, csrf: state.csrf }),
      });
      bannerNotice('Publicando la nueva portada…');
      const result = await request('/api/admin/settings/banner', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: uploaded.image, csrf: state.csrf }),
      });
      currentImage = result.image;
      selectedFile = null;
      showImage(currentImage);
      bannerNotice(result.cleanup?.warning || 'Portada actualizada. La página de inicio ya usará esta imagen.', result.cleanup?.warning ? 'error' : 'success');
      save.disabled = true;
    } catch (error) {
      bannerNotice(error.message || 'No se pudo actualizar la portada.', 'error');
      save.disabled = false;
    } finally { save.textContent = 'Guardar portada'; }
  });
})();


// Reglas de descuentos por catálogo: se guardan en metadatos y se aplican en el servidor.
let discountRules = [];
let discountProductChoices = new Map();
let discountProductSearchTimer = 0;
const discountModal = $('#discount-rule-modal');
const discountForm = $('#discount-form');

function discountNotice(message, kind = '') {
  const node = $('#discount-rule-notice');
  node.textContent = message || '';
  node.className = 'notice ' + kind;
  node.hidden = !message;
}
function discountFormNotice(message, kind = '') {
  const node = $('#discount-form-notice');
  node.textContent = message || '';
  node.className = 'notice ' + kind;
  node.hidden = !message;
}
function discountKey(value) {
  return String(value || '').toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '');
}
function refreshDiscountTaxonomy() {
  const categories = state.categories || [];
  ['#discount-category', '#discount-subcategory-category'].forEach((selector) => {
    const select = $(selector);
    if (!select) return;
    const selected = select.value;
    select.innerHTML = categories.map((item) => '<option value="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</option>').join('');
    if (categories.some((item) => item.name === selected)) select.value = selected;
  });
  paintDiscountSubcategories();
}
function paintDiscountSubcategories() {
  const parent = $('#discount-subcategory-category')?.value || '';
  const key = discountKey(parent);
  const parentName = Object.keys(catalogSubcategories).find((name) => discountKey(name) === key);
  const options = parentName ? catalogSubcategories[parentName] || [] : [];
  const select = $('#discount-subcategory');
  if (!select) return;
  const selected = select.value;
  select.innerHTML = options.map((name) => '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>').join('');
  if (options.includes(selected)) select.value = selected;
}
function discountFieldsForType() {
  const type = $('#discount-type').value;
  document.querySelectorAll('[data-discount-field]').forEach((field) => {
    field.hidden = field.dataset.discountField !== type;
  });
  if (type === 'subcategory') paintDiscountSubcategories();
}
function discountRuleSummary(rule) {
  if (rule.type === 'category') return 'Categoría: ' + (rule.category || '');
  if (rule.type === 'subcategory') return 'Subcategoría: ' + (rule.subcategory || '') + (rule.category ? ' · ' + rule.category : '');
  if (rule.type === 'product') return 'Producto: ' + (rule.productLabel || rule.sku || rule.productId || 'seleccionado');
  const min = Number(rule.minPrice) || 0;
  const max = Number(rule.maxPrice) || 0;
  return 'Precio normal de contado: desde ' + formatMoney(min) + (max > 0 ? ' hasta ' + formatMoney(max) : ' en adelante');
}
function renderDiscountRules() {
  $('#discount-rules-count').textContent = discountRules.length + (discountRules.length === 1 ? ' promoción' : ' promociones');
  $('#discount-rules-empty').hidden = discountRules.length > 0;
  $('#discount-rules-list').innerHTML = discountRules.map((rule) => '<article class="discount-rule-card"><div><h3>' + escapeHtml(rule.name || 'Promoción') + '</h3><p>' + escapeHtml(discountRuleSummary(rule)) + '</p><div class="discount-rule-meta"><span class="order-payment ' + (rule.active ? 'paid' : '') + '">' + (rule.active ? 'Activa' : 'Pausada') + '</span><span class="subtle">Prioridad: ' + ({product:'Producto',subcategory:'Subcategoría',category:'Categoría',price:'Rango de precio'}[rule.type] || '—') + '</span></div></div><div class="discount-rule-actions"><strong class="discount-rule-percent">−' + Number(rule.percent || 0) + '%</strong><button class="small-button" type="button" data-discount-edit="' + escapeHtml(rule.id) + '">Editar</button><button class="small-button" type="button" data-discount-toggle="' + escapeHtml(rule.id) + '">' + (rule.active ? 'Pausar' : 'Activar') + '</button><button class="small-button danger-text" type="button" data-discount-delete="' + escapeHtml(rule.id) + '">Eliminar</button></div></article>').join('');
}
async function loadDiscountRules() {
  const data = await request('/api/admin/discounts');
  discountRules = Array.isArray(data.rules) ? data.rules : [];
  refreshDiscountTaxonomy();
  renderDiscountRules();
}
async function saveDiscountRules(nextRules, successMessage) {
  const button = $('#discount-save');
  if (button) button.disabled = true;
  try {
    const data = await request('/api/admin/discounts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrf: state.csrf, rules: nextRules }),
    });
    discountRules = Array.isArray(data.rules) ? data.rules : nextRules;
    renderDiscountRules();
    discountNotice(successMessage, 'success');
    return true;
  } catch (error) {
    discountFormNotice(error.message, 'error');
    discountNotice(error.message, 'error');
    return false;
  } finally {
    if (button) button.disabled = false;
  }
}
function openDiscountEditor(rule = null) {
  discountForm.reset();
  $('#discount-edit-id').value = rule?.id || '';
  $('#discount-rule-title').textContent = rule ? 'Editar descuento' : 'Crear descuento';
  $('#discount-name').value = rule?.name || '';
  refreshDiscountTaxonomy();
  $('#discount-type').value = rule?.type || 'category';
  if (rule?.category) {
    $('#discount-category').value = rule.category;
    $('#discount-subcategory-category').value = rule.category;
  }
  paintDiscountSubcategories();
  $('#discount-subcategory').value = rule?.subcategory || '';
  $('#discount-product-id').value = rule?.productId || '';
  $('#discount-product-sku').value = rule?.sku || '';
  $('#discount-product-search').value = rule?.productLabel || (rule?.sku ? 'SKU ' + rule.sku : '');
  $('#discount-min-price').value = rule?.minPrice ?? 0;
  $('#discount-max-price').value = rule?.maxPrice ?? '';
  $('#discount-percent').value = rule?.percent ?? '';
  $('#discount-active').checked = rule?.active !== false;
  discountFieldsForType();
  discountFormNotice('');
  discountModal.hidden = false;
  document.body.classList.add('modal-open');
  $('#discount-name').focus();
}
function closeDiscountEditor() {
  discountModal.hidden = true;
  document.body.classList.remove('modal-open');
  discountFormNotice('');
}
$('#discount-create').addEventListener('click', () => openDiscountEditor());
$('#discount-close').addEventListener('click', closeDiscountEditor);
$('#discount-cancel').addEventListener('click', closeDiscountEditor);
discountModal.addEventListener('click', (event) => { if (event.target === discountModal) closeDiscountEditor(); });
$('#discount-type').addEventListener('change', discountFieldsForType);
$('#discount-subcategory-category').addEventListener('change', paintDiscountSubcategories);
$('#discount-category').addEventListener('change', () => {});
$('#discount-product-search').addEventListener('input', () => {
  clearTimeout(discountProductSearchTimer);
  const query = $('#discount-product-search').value.trim();
  $('#discount-product-id').value = '';
  $('#discount-product-sku').value = '';
  discountProductSearchTimer = setTimeout(async () => {
    if (query.length < 2) return;
    try {
      const params = new URLSearchParams({ q: query, limit: '15', offset: '0' });
      const data = await request('/api/admin/products?' + params);
      discountProductChoices = new Map();
      $('#discount-product-options').innerHTML = (data.products || []).map((product) => {
        const value = product.name + ' — ' + (product.sku || product.id);
        discountProductChoices.set(value, product);
        return '<option value="' + escapeHtml(value) + '"></option>';
      }).join('');
    } catch (error) { discountFormNotice(error.message, 'error'); }
  }, 250);
});
$('#discount-product-search').addEventListener('change', () => {
  const product = discountProductChoices.get($('#discount-product-search').value);
  if (!product) return;
  $('#discount-product-id').value = product.id || '';
  $('#discount-product-sku').value = product.sku || '';
});
discountForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const type = $('#discount-type').value;
  const rule = {
    id: $('#discount-edit-id').value || crypto.randomUUID(),
    name: $('#discount-name').value.trim(),
    type,
    percent: Number($('#discount-percent').value),
    active: $('#discount-active').checked,
    createdAt: discountRules.find((item) => item.id === $('#discount-edit-id').value)?.createdAt || new Date().toISOString(),
  };
  if (type === 'category') rule.category = $('#discount-category').value;
  if (type === 'subcategory') { rule.category = $('#discount-subcategory-category').value; rule.subcategory = $('#discount-subcategory').value; }
  if (type === 'product') {
    rule.productId = $('#discount-product-id').value;
    rule.sku = $('#discount-product-sku').value;
    rule.productLabel = $('#discount-product-search').value.trim();
    if (!rule.productId && !rule.sku) return discountFormNotice('Busca el producto y selecciona una opción de la lista.', 'error');
  }
  if (type === 'price') {
    rule.minPrice = Number($('#discount-min-price').value) || 0;
    rule.maxPrice = Number($('#discount-max-price').value) || null;
    if (rule.maxPrice && rule.maxPrice < rule.minPrice) return discountFormNotice('El precio máximo debe ser mayor o igual al mínimo.', 'error');
  }
  const next = discountRules.filter((item) => item.id !== rule.id);
  next.push(rule);
  const saved = await saveDiscountRules(next, 'Descuento guardado.');
  if (saved) closeDiscountEditor();
});
$('#discount-rules-list').addEventListener('click', async (event) => {
  const edit = event.target.closest('[data-discount-edit]');
  const toggle = event.target.closest('[data-discount-toggle]');
  const remove = event.target.closest('[data-discount-delete]');
  if (edit) { const rule = discountRules.find((item) => item.id === edit.dataset.discountEdit); if (rule) openDiscountEditor(rule); return; }
  if (toggle) {
    const next = discountRules.map((rule) => rule.id === toggle.dataset.discountToggle ? { ...rule, active: !rule.active } : rule);
    await saveDiscountRules(next, 'Estado de la promoción actualizado.');
  }
  if (remove) {
    const rule = discountRules.find((item) => item.id === remove.dataset.discountDelete);
    if (!rule || !confirm('¿Eliminar la promoción “' + rule.name + '”?')) return;
    const saved = await saveDiscountRules(discountRules.filter((item) => item.id !== rule.id), 'Promoción eliminada.');
    if (saved) discountNotice('Promoción eliminada.', 'success');
  }
});


// Recalcula los productos guardados por lotes pequeños para no saturar D1 ni el Worker.
(() => {
  const modal = $('#pricing-recalc-modal');
  if (!modal) return;
  let preview = null;
  let running = false;
  let selectedSkus = null;
  const noticeNode = $('#pricing-recalc-notice');
  const startButton = $('#pricing-recalculate-start');
  const closeButton = $('#pricing-recalc-close');
  const cancelButton = $('#pricing-recalc-cancel');
  const fileInput = $('#pricing-recalc-file');
  const allPreviewButton = $('#pricing-preview-all');
  function pricingNotice(message, kind = '') {
    noticeNode.textContent = message || '';
    noticeNode.className = 'notice ' + kind;
    noticeNode.hidden = !message;
  }
  function closeModal() {
    if (running) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    pricingNotice('');
    $('#pricing-progress').textContent = '';
  }
  function setMoneyChange(before, after) {
    if (before === null || typeof before === 'undefined') return '—';
    return formatMoney(before) + ' → ' + formatMoney(after);
  }
  async function readSelectedSkus(file) {
    if (!file) return [];
    if (file.size > 2_000_000) throw new Error('El Excel no puede superar 2 MB.');
    if (!window.XLSX) throw new Error('No se cargó el lector de Excel. Recarga el panel e inténtalo de nuevo.');
    const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });
    const norm = (value) => String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ _-]+/g, ' ');
    const skuHeaders = ['referencia sku','referencia','sku','codigo','código'];
    const headerIndex = matrix.findIndex((row) => row.some((cell) => skuHeaders.includes(norm(cell))));
    if (headerIndex < 0) throw new Error('No encontré la columna REFERENCIA - SKU en la primera hoja.');
    const colIndex = matrix[headerIndex].findIndex((cell) => skuHeaders.includes(norm(cell)));
    const values = matrix.slice(headerIndex + 1).map((row) => String(row[colIndex] ?? '').trim()).filter(Boolean);
    const unique = [...new Set(values.map((value) => value.toUpperCase()))];
    if (!unique.length) throw new Error('El Excel no contiene SKU debajo del encabezado.');
    return unique;
  }
  function mergeSummary(target, data) {
    for (const key of ['matched','eligible','priceBase','withoutCost','changed']) target[key] = (Number(target[key]) || 0) + (Number(data[key]) || 0);
    for (const key of Object.keys(target.tiers)) target.tiers[key] += Number(data.tiers?.[key]) || 0;
    target.examples.push(...(data.examples || []).slice(0, Math.max(0, 15 - target.examples.length)));
  }
  function renderPreview(data) {
    preview = data;
    $('#pricing-preview-content').hidden = false;
    const tier = data.tiers || {};
    const cards = [
      [selectedSkus ? 'SKU en el Excel' : 'Productos considerados', selectedSkus ? selectedSkus.length : data.total],
      ['Con base válida', data.eligible],
      ['Precios por actualizar', data.changed],
      ['Sin base válida', data.withoutCost],
      ...(selectedSkus ? [['SKU no encontrados', data.missing || 0]] : []),
    ];
    $('#pricing-preview-grid').innerHTML = cards.map(([title, value]) => '<div class="pricing-preview-stat"><small>' + escapeHtml(title) + '</small><strong>' + Number(value || 0).toLocaleString('es-CO') + '</strong></div>').join('');
    const warning = $('#pricing-preview-warning');
    const warningParts = [];
    if (data.withoutCost) warningParts.push(data.withoutCost.toLocaleString('es-CO') + ' productos no tienen costo ni PRECIO válido.');
    if (selectedSkus && data.missing) warningParts.push(data.missing.toLocaleString('es-CO') + ' SKU del archivo no se encontraron.');
    warning.hidden = !warningParts.length;
    warning.textContent = warningParts.join(' ');
    $('#pricing-preview-rows').innerHTML = (data.examples || []).map((item) => '<tr><td>' + escapeHtml(item.name || item.id) + '<small>' + escapeHtml(item.sku || item.id) + '</small></td><td>' + formatMoney(item.cost) + (item.usesPriceAsBase ? ' (PRECIO)' : ' (Costo)') + '</td><td>' + setMoneyChange(item.currentCash, item.newCash) + '</td><td>' + setMoneyChange(item.currentCredit, item.newCredit) + '</td></tr>').join('');
    $('#pricing-progress').textContent = 'Tramos: < ' + formatMoney(200000) + ' (' + Number(tier.below200k || 0).toLocaleString('es-CO') + '); $200.000–$499.999 (' + Number(tier.from200kTo500k || 0).toLocaleString('es-CO') + '); $500.000–$1.499.999 (' + Number(tier.from500kTo1500k || 0).toLocaleString('es-CO') + '); desde $1.500.000 (' + Number(tier.from1500k || 0).toLocaleString('es-CO') + ').';
    startButton.textContent = data.changed ? 'Recalcular ' + data.changed.toLocaleString('es-CO') + ' precios' : 'Los precios ya están actualizados';
    startButton.disabled = !data.changed;
  }
  async function loadPreview() {
    preview = null;
    selectedSkus = null;
    $('#pricing-preview-content').hidden = true;
    startButton.disabled = true;
    startButton.textContent = 'Preparando vista previa…';
    try {
      const file = fileInput?.files?.[0];
      if (file) {
        selectedSkus = await readSelectedSkus(file);
        const aggregate = { total: selectedSkus.length, matched: 0, missing: 0, eligible: 0, priceBase: 0, withoutCost: 0, changed: 0, tiers: { below200k: 0, from200kTo500k: 0, from500kTo1500k: 0, from1500k: 0 }, examples: [] };
        const batches = Array.from({ length: Math.ceil(selectedSkus.length / 100) }, (_, index) => selectedSkus.slice(index * 100, index * 100 + 100));
        for (let index = 0; index < batches.length; index += 1) {
          pricingNotice('Revisando SKU del Excel · lote ' + (index + 1) + ' de ' + batches.length + '…');
          const data = await request('/api/admin/pricing/preview-selected', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: state.csrf, skus: batches[index] }) });
          mergeSummary(aggregate, data);
          aggregate.missing += Number(data.missing) || 0;
        }
        renderPreview(aggregate);
        pricingNotice('Vista previa lista. Solo se actualizarán los SKU del Excel.');
      } else {
        const data = await request('/api/admin/pricing/preview');
        renderPreview(data);
        pricingNotice('Vista previa lista. Se considera todo el catálogo.');
      }
    } catch (error) {
      selectedSkus = null;
      pricingNotice(error.message, 'error');
      startButton.textContent = 'Intentar de nuevo';
      startButton.disabled = false;
    }
  }
  $('#recalculate-prices-open').addEventListener('click', () => {
    modal.hidden = false;
    document.body.classList.add('modal-open');
    if (fileInput?.files?.[0]) loadPreview();
    else {
      preview = null;
      selectedSkus = null;
      $('#pricing-preview-content').hidden = true;
      startButton.disabled = true;
      startButton.textContent = 'Preparar vista previa';
      pricingNotice('Elige un Excel para limitar el recálculo a esos SKU, o prepara la vista previa de todo el catálogo.');
    }
  });
  allPreviewButton?.addEventListener('click', () => {
    if (fileInput) fileInput.value = '';
    loadPreview();
  });
  fileInput?.addEventListener('change', () => {
    if (fileInput.files?.[0]) loadPreview();
    else {
      preview = null;
      selectedSkus = null;
      $('#pricing-preview-content').hidden = true;
      startButton.disabled = true;
      startButton.textContent = 'Preparar vista previa';
      pricingNotice('Sin archivo seleccionado. Si quieres recalcular todo, pulsa “Preparar vista previa de todo el catálogo”.');
    }
  });
  closeButton.addEventListener('click', closeModal);
  cancelButton.addEventListener('click', closeModal);
  modal.addEventListener('click', (event) => { if (event.target === modal) closeModal(); });
  startButton.addEventListener('click', async () => {
    if (!preview || !preview.changed || running) return;
    const scope = selectedSkus ? 'los ' + selectedSkus.length.toLocaleString('es-CO') + ' SKU del Excel' : 'todo el catálogo';
    if (!confirm('Se recalcularán ' + preview.changed.toLocaleString('es-CO') + ' productos de ' + scope + '. ¿Continuar?')) return;
    running = true;
    startButton.disabled = true;
    cancelButton.disabled = true;
    closeButton.disabled = true;
    startButton.textContent = 'Actualizando…';
    pricingNotice('Actualizando productos en lotes de 100…');
    let offset = 0, updated = 0, unchanged = 0, withoutCost = 0, batch = 0;
    try {
      if (selectedSkus) {
        const batches = Array.from({ length: Math.ceil(selectedSkus.length / 100) }, (_, index) => selectedSkus.slice(index * 100, index * 100 + 100));
        for (const skus of batches) {
          const result = await request('/api/admin/pricing/recalculate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: state.csrf, skus }) });
          batch += 1;
          offset += skus.length;
          updated += Number(result.updated || 0);
          unchanged += Number(result.unchanged || 0);
          withoutCost += Number(result.withoutCost || 0);
          $('#pricing-progress').textContent = 'Lote ' + batch + ' · ' + offset.toLocaleString('es-CO') + ' de ' + selectedSkus.length.toLocaleString('es-CO') + ' SKU revisados.';
        }
      } else {
        while (offset < preview.total) {
          const result = await request('/api/admin/pricing/recalculate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: state.csrf, offset, limit: 100 }) });
          if (!result.processed && offset < preview.total) throw new Error('El servidor no devolvió productos para el lote ' + (batch + 1) + '.');
          batch += 1;
          offset = result.nextOffset;
          updated += Number(result.updated || 0);
          unchanged += Number(result.unchanged || 0);
          withoutCost += Number(result.withoutCost || 0);
          $('#pricing-progress').textContent = 'Lote ' + batch + ' · ' + Math.min(offset, preview.total).toLocaleString('es-CO') + ' de ' + preview.total.toLocaleString('es-CO') + ' productos revisados.';
        }
      }
      await loadProducts();
      pricingNotice('Listo: se actualizaron ' + updated.toLocaleString('es-CO') + ' productos; ' + unchanged.toLocaleString('es-CO') + ' ya estaban correctos y ' + withoutCost.toLocaleString('es-CO') + ' se omitieron por no tener una base válida.', 'success');
      $('#pricing-progress').textContent = selectedSkus ? 'Quedaron guardados solo los productos del Excel.' : 'Los productos quedaron guardados con la plantilla de precios.';
      startButton.textContent = 'Precios actualizados';
    } catch (error) {
      pricingNotice('El proceso se detuvo después de revisar ' + offset.toLocaleString('es-CO') + ' productos. ' + error.message + ' Puedes volver a ejecutar la acción; los lotes completados ya quedaron guardados.', 'error');
      startButton.textContent = 'Volver a calcular';
      startButton.disabled = false;
    } finally {
      running = false;
      cancelButton.disabled = false;
      closeButton.disabled = false;
    }
  });
})();

const commandAuditSection = $('#command-audit-section');
const commandForm = $('#admin-command-form');
const commandInput = $('#admin-command-input');
const commandOutput = $('#admin-command-output');
const commandList = $('#admin-command-list');
const auditRows = $('#admin-audit-rows');
const auditStatus = $('#admin-audit-status');
const sourceSelect = $('#admin-source-file');
const sourceEditor = $('#admin-source-content');
const sourceStatus = $('#admin-source-status');
const sourceSaveButton = $('#admin-source-save');
let importedAdminCommands = [];
let sourceFileState = { path: '', sha: '', dirty: false };
const adminBuiltinCommandLabels = [
  'ayuda', 'resumen', 'pagina banner', 'pagina categorias',
  'pagina crear categoria', 'pagina crear subcategoria', 'pagina descuentos',
  'categoria crear <nombre>', 'subcategoria crear <categoria> :: <nombre>',
  'codigo archivos', 'codigo abrir <ruta>', 'codigo guardar', 'registro',
];
function normalizeAdminCommand(value) {
  return String(value || '').trim().toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
}
function writeAdminConsole(message, kind = '') {
  if (!commandOutput) return;
  const line = document.createElement('p');
  if (kind) line.className = kind;
  line.textContent = '> ' + String(message || '');
  commandOutput.append(line);
  commandOutput.scrollTop = commandOutput.scrollHeight;
}
function showAdminAuditStatus(message, kind = '') {
  if (!auditStatus) return;
  auditStatus.textContent = message || '';
  auditStatus.className = 'notice ' + kind;
  auditStatus.hidden = !message;
}
function showAdminSourceStatus(message, kind = '') {
  if (!sourceStatus) return;
  sourceStatus.textContent = message || '';
  sourceStatus.dataset.kind = kind;
}
function renderAdminCommandList(commands = []) {
  if (!commandList) return;
  commandList.innerHTML = [...adminBuiltinCommandLabels, ...commands.map((item) => item.command)]
    .map((label) => '<li>' + escapeHtml(label) + '</li>').join('');
}
async function loadAdminCommandData() {
  if (!commandAuditSection || commandAuditSection.dataset.loaded === 'yes') return;
  showAdminAuditStatus('Cargando registro y comandos…');
  try {
    const [audit, aliases] = await Promise.all([
      request('/api/admin/audit?limit=100'),
      request('/api/admin/commands'),
    ]);
    importedAdminCommands = Array.isArray(aliases.commands) ? aliases.commands : [];
    renderAdminCommandList(importedAdminCommands);
    renderAdminAuditEntries(audit.entries || []);
    commandAuditSection.dataset.loaded = 'yes';
    showAdminAuditStatus('Registro actualizado. Se conservan hasta ' + Number(audit.retentionDays || 90) + ' días.', 'success');
  } catch (error) {
    showAdminAuditStatus(error.message || 'No se pudo cargar la actividad.', 'error');
  }
}
function renderAdminAuditEntries(entries) {
  if (!auditRows) return;
  auditRows.innerHTML = entries.length ? entries.map((entry) => {
    const date = new Date(entry.created_at);
    const dateLabel = Number.isNaN(date.getTime()) ? entry.created_at : date.toLocaleString('es-CO');
    return '<tr><td>' + escapeHtml(dateLabel) + '</td><td>' + escapeHtml(entry.actor || 'Administrador') + '</td><td title="' + escapeHtml(entry.user_agent || '') + '">' + escapeHtml(entry.ip || 'No disponible') + '</td><td><strong>' + escapeHtml(entry.event || '') + '</strong><small class="admin-audit-detail">' + escapeHtml(entry.detail || '') + '</small></td></tr>';
  }).join('') : '<tr><td colspan="4">Todavía no hay actividad registrada.</td></tr>';
}
async function refreshAdminAudit(silent = false) {
  if (!silent) showAdminAuditStatus('Actualizando actividad…');
  try {
    const data = await request('/api/admin/audit?limit=100');
    renderAdminAuditEntries(data.entries || []);
    if (!silent) showAdminAuditStatus('Registro actualizado.', 'success');
  } catch (error) { if (!silent) showAdminAuditStatus(error.message || 'No se pudo actualizar el registro.', 'error'); }
}
function formatAdminDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'medium' });
}
function renderAdminPresence(sessions = []) {
  const rows = $('#admin-presence-rows');
  const badge = $('#admin-presence-count');
  if (!rows || !badge) return;
  badge.textContent = sessions.length + (sessions.length === 1 ? ' sesión conectada' : ' sesiones conectadas');
  rows.innerHTML = sessions.length ? sessions.map((session) => {
    const ua = String(session.user_agent || '').slice(0, 160);
    return '<tr><td><strong>' + escapeHtml(session.actor || 'Administrador') + '</strong><small>' + escapeHtml(session.role === 'owner' ? 'Principal' : 'Administrador') + ' · ' + escapeHtml(ua || 'Dispositivo no identificado') + '</small></td><td>' + escapeHtml(session.ip || 'No disponible') + '</td><td>' + escapeHtml(formatAdminDate(session.last_seen)) + '</td></tr>';
  }).join('') : '<tr><td colspan="3">No hay sesiones activas en este momento.</td></tr>';
}
async function refreshAdminPresence(silent = false) {
  try {
    const data = await request('/api/admin/presence');
    renderAdminPresence(data.sessions || []);
  } catch (error) {
    if (!silent) {
      const status = $('#admin-presence-status');
      if (status) { status.textContent = error.message || 'No se pudieron cargar las sesiones.'; status.className = 'notice error'; status.hidden = false; }
    }
  }
}
function renderAdminUsers(users = []) {
  const rows = $('#admin-user-rows');
  if (!rows) return;
  rows.innerHTML = users.length ? users.map((user) => '<tr><td><strong>' + escapeHtml(user.name || user.username || 'Administrador') + '</strong><small>@' + escapeHtml(user.username || '') + '</small></td><td>' + escapeHtml(user.admin_role === 'owner' ? 'Principal' : 'Administrador') + '</td><td>' + (user.admin_role === 'owner' ? '<span class="admin-command-badge">Protegido</span>' : '<button type="button" class="small-button danger-text" data-revoke-admin="' + escapeHtml(user.id) + '" data-admin-name="' + escapeHtml(user.username || '') + '">Revocar</button>') + '</td></tr>').join('') : '<tr><td colspan="3">No hay accesos de administrador registrados.</td></tr>';
}
async function refreshAdminUsers(silent = false) {
  const manager = $('#admin-access-manager');
  if (state.adminRole !== 'owner' || !manager) return;
  manager.hidden = false;
  try {
    const data = await request('/api/admin/users');
    renderAdminUsers(data.users || []);
  } catch (error) {
    const status = $('#admin-user-create-status');
    if (!silent && status) { status.textContent = error.message || 'No se pudieron consultar los accesos.'; status.className = 'notice error'; status.hidden = false; }
  }
}
async function loadAdminSourceFiles() {
  if (!sourceSelect) return;
  showAdminSourceStatus('Consultando archivos permitidos…');
  try {
    const data = await request('/api/admin/source/files');
    const current = sourceSelect.value;
    sourceSelect.innerHTML = '<option value="">Selecciona un archivo del sitio</option>' + (data.files || [])
      .map((file) => '<option value="' + escapeHtml(file.path) + '">' + escapeHtml(file.path) + '</option>').join('');
    if (current && [...sourceSelect.options].some((item) => item.value === current)) sourceSelect.value = current;
    sourceSelect.dataset.loaded = 'yes';
    showAdminSourceStatus((data.files || []).length + ' archivos disponibles. Los archivos se guardan en GitHub y se despliegan con Cloudflare.', 'success');
  } catch (error) {
    sourceSelect.dataset.loaded = '';
    showAdminSourceStatus(error.message || 'No se pudo consultar GitHub.', 'error');
    throw error;
  }
}
async function openAdminSourceFile(path = sourceSelect?.value || '') {
  const nextPath = String(path || '').trim();
  if (!nextPath) throw new Error('Selecciona un archivo para abrir.');
  if (sourceFileState.dirty && sourceFileState.path !== nextPath && !confirm('Hay cambios sin guardar. ¿Descartarlos y abrir otro archivo?')) return;
  if (sourceSelect?.dataset.loaded !== 'yes') await loadAdminSourceFiles();
  const match = [...sourceSelect.options].find((option) => option.value === nextPath);
  if (match) sourceSelect.value = nextPath;
  showAdminSourceStatus('Leyendo ' + nextPath + ' desde GitHub…');
  const data = await request('/api/admin/source/file?path=' + encodeURIComponent(nextPath));
  sourceEditor.value = data.content || '';
  sourceFileState = { path: data.path, sha: data.sha, dirty: false };
  sourceSaveButton.disabled = true;
  showAdminSourceStatus('Archivo abierto: ' + data.path + ' · ' + Number(data.size || 0).toLocaleString('es-CO') + ' bytes.', 'success');
}
async function saveAdminSourceFile() {
  if (!sourceFileState.path || !sourceFileState.sha) throw new Error('Abre un archivo antes de publicarlo.');
  if (!sourceFileState.dirty) return writeAdminConsole('No hay cambios de código pendientes.');
  if (!confirm('Esto guardará un commit en GitHub/main y activará el despliegue de Cloudflare para ' + sourceFileState.path + '. ¿Continuar?')) return;
  sourceSaveButton.disabled = true;
  showAdminSourceStatus('Guardando commit en GitHub…');
  try {
    const result = await request('/api/admin/source/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrf: state.csrf, path: sourceFileState.path, sha: sourceFileState.sha, content: sourceEditor.value }),
    });
    sourceFileState.sha = result.sha || sourceFileState.sha;
    sourceFileState.dirty = false;
    showAdminSourceStatus('Commit creado. Cloudflare inició el despliegue para ' + sourceFileState.path + '.', 'success');
    writeAdminConsole('Código guardado en GitHub. El despliegue se está iniciando.');
    if (commandAuditSection?.dataset.loaded === 'yes') refreshAdminAudit();
  } catch (error) {
    showAdminSourceStatus(error.message || 'No se pudo publicar el archivo.', 'error');
    throw error;
  } finally { sourceSaveButton.disabled = !sourceFileState.dirty; }
}
function runAdminCommandAction(action) {
  const tabByAction = { summary: 'summary', discounts: 'discounts', audit: 'commands' };
  const targetMap = {
    banner: '#banner-image-open', category_images: '#category-images-open',
    create_category: '#create-category-open', create_subcategory: '#create-subcategory-open',
  };
  if (action === 'source_files') {
    setAdminTab('commands');
    sourceEditor?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    loadAdminSourceFiles().catch(() => {});
    return;
  }
  if (tabByAction[action]) {
    setAdminTab(tabByAction[action]);
    return;
  }
  const target = targetMap[action] ? $(targetMap[action]) : null;
  if (!target) throw new Error('La acción permitida no está disponible en esta vista.');
  setAdminTab('products');
  target.click();
}
async function logAdminCommand(command) {
  try {
    await request('/api/admin/audit/command', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrf: state.csrf, command: String(command).slice(0, 120) }),
    });
  } catch { /* no interrumpe el comando */ }
  if (commandAuditSection?.dataset.loaded === 'yes') refreshAdminAudit();
}
async function createCategoryFromCommand(name) {
  const result = await request('/api/admin/categories', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ csrf: state.csrf, name }),
  });
  writeAdminConsole('Catálogo creado o confirmado: ' + result.name);
}
async function createSubcategoryFromCommand(category, name) {
  const result = await request('/api/admin/subcategories', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ csrf: state.csrf, category, name }),
  });
  writeAdminConsole('Subcatálogo creado o confirmado: ' + result.category + ' / ' + result.name);
}
async function executeAdminCommand(rawValue) {
  const raw = String(rawValue || '').trim();
  const normalized = normalizeAdminCommand(raw);
  if (!raw) return;
  if (normalized === 'ayuda' || normalized === 'comandos') {
    writeAdminConsole('Comandos globales: ' + adminBuiltinCommandLabels.join(' · '));
    if (importedAdminCommands.length) writeAdminConsole('Alias importados: ' + importedAdminCommands.map((item) => item.command).join(' · '));
    return;
  }
  const categoryCreate = raw.match(/^categor[ií]a\s+crear\s+(.+)$/i);
  const subcategoryCreate = raw.match(/^subcategor[ií]a\s+crear\s+(.+?)\s+::\s+(.+)$/i);
  if (categoryCreate) {
    try { await createCategoryFromCommand(categoryCreate[1].trim()); await logAdminCommand(raw); }
    catch (error) { writeAdminConsole(error.message || 'No se pudo crear el catálogo.', 'error'); }
    return;
  }
  if (subcategoryCreate) {
    try { await createSubcategoryFromCommand(subcategoryCreate[1].trim(), subcategoryCreate[2].trim()); await logAdminCommand(raw); }
    catch (error) { writeAdminConsole(error.message || 'No se pudo crear el subcatálogo.', 'error'); }
    return;
  }
  let action = '';
  if (normalized.startsWith('codigo abrir ')) {
    const path = raw.slice(raw.toLocaleLowerCase('es').indexOf('abrir') + 5).trim();
    try {
      commandAuditSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      await loadAdminSourceFiles();
      await openAdminSourceFile(path);
      writeAdminConsole('Archivo abierto para edición: ' + path);
      await logAdminCommand(raw);
    } catch (error) { writeAdminConsole(error.message || 'No se pudo abrir el archivo.', 'error'); }
    return;
  }
  if (normalized === 'codigo guardar') {
    try { await saveAdminSourceFile(); await logAdminCommand(raw); }
    catch (error) { writeAdminConsole(error.message || 'No se pudo publicar el archivo.', 'error'); }
    return;
  }
  const builtins = {
    resumen: 'summary',
    'pagina banner': 'banner',
    'pagina categorias': 'category_images',
    'pagina crear categoria': 'create_category',
    'pagina crear subcategoria': 'create_subcategory',
    'pagina descuentos': 'discounts',
    'codigo archivos': 'source_files',
    registro: 'audit',
  };
  action = builtins[normalized] || importedAdminCommands.find((item) => normalizeAdminCommand(item.command) === normalized)?.action || '';
  if (!action) return writeAdminConsole('Comando no reconocido. Escribe ayuda para ver comandos globales.');
  try {
    runAdminCommandAction(action);
    writeAdminConsole('Ejecutado: ' + raw);
    await logAdminCommand(raw);
  } catch (error) { writeAdminConsole(error.message || 'No se pudo ejecutar ese comando.', 'error'); }
}
if (commandForm) commandForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = commandInput.value;
  commandInput.value = '';
  executeAdminCommand(value);
});
$('#admin-audit-refresh')?.addEventListener('click', refreshAdminAudit);
$('.admin-side-nav')?.addEventListener('click', (event) => {
  const link = event.target.closest('a[href="#command-audit-section"]');
  if (link) {
    loadAdminCommandData();
    refreshAdminPresence();
    if (state.adminRole === 'owner') refreshAdminUsers();
  }
});
$('#admin-users-refresh')?.addEventListener('click', () => refreshAdminUsers());
$('#admin-presence-refresh')?.addEventListener('click', () => refreshAdminPresence());
$('#admin-user-create-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = $('#admin-user-create-status');
  status.hidden = true;
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const data = await request('/api/admin/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        csrf: state.csrf,
        name: $('#admin-user-name').value.trim(),
        username: $('#admin-user-username').value.trim(),
        password: $('#admin-user-password').value,
      }),
    });
    event.currentTarget.reset();
    status.textContent = 'Acceso creado para ' + (data.user?.username || 'la persona') + '. La contraseña no se vuelve a mostrar.';
    status.className = 'notice';
    status.hidden = false;
    await refreshAdminUsers(true);
  } catch (error) {
    status.textContent = error.message || 'No se pudo crear el acceso.';
    status.className = 'notice error';
    status.hidden = false;
  } finally { submit.disabled = false; }
});
$('#admin-user-rows')?.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-revoke-admin]');
  if (!button) return;
  const username = button.dataset.adminName || 'esta cuenta';
  if (!confirm('¿Revocar el acceso de ' + username + '? Se cerrarán también sus sesiones activas.')) return;
  button.disabled = true;
  try {
    await request('/api/admin/users/revoke', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrf: state.csrf, userId: button.dataset.revokeAdmin }),
    });
    await refreshAdminUsers(true);
    await refreshAdminPresence(true);
  } catch (error) {
    const status = $('#admin-user-create-status');
    status.textContent = error.message || 'No se pudo revocar el acceso.';
    status.className = 'notice error';
    status.hidden = false;
  } finally { button.disabled = false; }
});
$('#admin-command-template')?.addEventListener('click', () => {
  const template = { commands: [
    { command: 'subir portada', action: 'banner' },
    { command: 'editar imagenes categoria', action: 'category_images' },
    { command: 'nuevo catalogo', action: 'create_category' },
    { command: 'abrir codigo', action: 'source_files' },
  ] };
  const file = new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'plantilla-comandos-superadmin.json';
  anchor.click();
  URL.revokeObjectURL(url);
});
$('#admin-command-file')?.addEventListener('change', async (event) => {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const commands = Array.isArray(parsed) ? parsed : parsed.commands;
    if (!Array.isArray(commands)) throw new Error('El JSON debe contener una lista “commands”.');
    const result = await request('/api/admin/commands/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrf: state.csrf, commands }),
    });
    writeAdminConsole('Se importaron ' + Number(result.imported || 0) + ' alias de comandos globales.');
    commandAuditSection.dataset.loaded = '';
    await loadAdminCommandData();
  } catch (error) { writeAdminConsole(error.message || 'No se pudo importar ese archivo JSON.', 'error'); }
});
$('#admin-source-refresh')?.addEventListener('click', () => loadAdminSourceFiles().catch((error) => showAdminSourceStatus(error.message, 'error')));
$('#admin-source-load')?.addEventListener('click', () => openAdminSourceFile().catch((error) => showAdminSourceStatus(error.message, 'error')));
sourceSelect?.addEventListener('change', () => {
  if (sourceFileState.dirty) showAdminSourceStatus('Hay cambios sin guardar. Pulsa Abrir archivo para decidir si los descartas.', 'error');
});
sourceEditor?.addEventListener('input', () => {
  sourceFileState.dirty = Boolean(sourceFileState.path);
  sourceSaveButton.disabled = !sourceFileState.dirty;
  if (sourceFileState.dirty) showAdminSourceStatus('Cambios locales sin guardar para ' + sourceFileState.path + '.', 'error');
});
sourceSaveButton?.addEventListener('click', () => saveAdminSourceFile().catch((error) => writeAdminConsole(error.message || 'No se pudo publicar el archivo.', 'error')));

