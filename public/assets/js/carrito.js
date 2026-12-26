import { $, PLACEHOLDER, cart, escapeHtml, getThumbSrc, initChrome, loadConfig, money, toast } from './core.js?v=20261208-theme-orders';

let PAYMENT_INSTRUCTIONS = 'Solicita a la tienda los datos de pago por WhatsApp antes de realizar la transferencia.';

async function main() {
  $('[data-year]').textContent = new Date().getFullYear();
  let config = { store: {}, paymentReady: false };

  // Paint persisted items immediately; catalog/config requests must not hold the cart hostage.
  render();
  const configPromise = loadConfig();
  const chromeReady = initChrome({ catalog: { categories: [], products: [] }, config: configPromise });
  window.addEventListener('cart:change', render);
  window.addEventListener('storage', (event) => {
    if (!event.key || event.key === 'alx.cart.v1') render();
  });

  const form = $('[data-checkout]');
  form.addEventListener('submit', (event) => submit(event, form, config));

  config = await configPromise;
  PAYMENT_INSTRUCTIONS = config.store?.paymentInstructions || PAYMENT_INSTRUCTIONS;
  render();
  await chromeReady;
}

function render() {
  const items = cart.all();
  const lines = $('[data-lines]');
  const summary = $('[data-summary]');
  const formPanel = $('[data-form-panel]');
  const paymentInstructions = $('[data-payment-instructions]');
  if (paymentInstructions) paymentInstructions.textContent = PAYMENT_INSTRUCTIONS;

  if (!items.length) {
    lines.innerHTML = `
      <div class="empty">
        <div class="ico">🛒</div>
        <b>Tu carrito esta vacio</b>
        <p>Explora el catalogo y agrega los productos que necesites para tu negocio.</p>
        <a class="btn" href="catalogo.html">Ir al catalogo</a>
      </div>`;
    summary.innerHTML = '';
    formPanel.hidden = true;
    return;
  }

  lines.innerHTML = items
    .map(
      (item) => `
      <div class="cart-line">
        <a href="producto.html?slug=${encodeURIComponent(item.slug)}" class="cart-line-img">
          <img src="${escapeHtml(getThumbSrc(item.image) || PLACEHOLDER)}" alt="${escapeHtml(item.name)}" data-fallback />
        </a>
        <div class="cart-line-info">
          <a class="cart-line-name" href="producto.html?slug=${encodeURIComponent(item.slug)}">${escapeHtml(item.name)}</a>
          ${item.variant ? `<span class="muted" style="font-size:.85rem">${escapeHtml(item.variant)}</span>` : ''}
          <div class="qty" style="margin-top:.5rem">
            <button data-line="${escapeHtml(item.sku)}" data-step="-1" aria-label="Quitar uno">−</button>
            <span>${item.qty}</span>
            <button data-line="${escapeHtml(item.sku)}" data-step="1" aria-label="Agregar uno">+</button>
          </div>
        </div>
        <div style="text-align:right">
          <div class="price">${money(item.price * item.qty)}</div>
          ${item.qty > 1 ? `<div class="price-old">${money(item.price)} c/u</div>` : ''}
          <button class="link" data-line="${escapeHtml(item.sku)}" data-remove>Quitar</button>
        </div>
      </div>`,
    )
    .join('');

  const subtotal = cart.subtotal();
  summary.innerHTML = `
    <h3 style="margin-top:0">Resumen</h3>
    <div class="summary-row"><span>Productos (${cart.count()})</span><b>${money(subtotal)}</b></div>
    <div class="summary-row"><span>Envío</span><b>Se acuerda por WhatsApp</b></div>
    <div class="summary-total"><span>Subtotal de productos</span><b>${money(subtotal)}</b></div>
    <p class="muted" style="font-size:.8rem">El costo de envío depende del destino. La tienda lo confirmará por WhatsApp antes de finalizar la compra.</p>`;

  formPanel.hidden = false;
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-line]');
  if (!button) return;
  const { line, step, remove } = button.dataset;

  if (remove) {
    cart.remove(line);
    toast('Producto eliminado del carrito');
    return;
  }
  const item = cart.all().find((i) => i.sku === line);
  if (item) cart.setQty(line, item.qty + Number(step));
});

async function submit(event, form, config) {
  event.preventDefault();
  const errorNode = $('[data-checkout-error]');
  const payButton = $('[data-pay]');
  errorNode.hidden = true;
  const readField = (name) => String(form.elements.namedItem(name)?.value || '').trim();
  const customer = {
    name: readField('name'), phone: readField('phone'), email: readField('email'),
    city: readField('city'), address: readField('address'), notes: readField('notes'),
  };
  if (!customer.name || !customer.phone || !customer.email || !customer.city || !customer.address) {
    errorNode.textContent = 'Completa los campos obligatorios.';
    errorNode.hidden = false;
    return;
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer.email)) {
    errorNode.textContent = 'El correo electronico no es valido.';
    errorNode.hidden = false;
    return;
  }
  const items = cart.all();
  if (!items.length) {
    errorNode.textContent = 'Tu carrito está vacío.';
    errorNode.hidden = false;
    return;
  }
  const whatsappNumber = String(config.store?.whatsapp || '').replace(/\D/g, '');
  if (!whatsappNumber) {
    errorNode.textContent = 'El número de WhatsApp de la tienda no está configurado.';
    errorNode.hidden = false;
    return;
  }
  const subtotal = cart.subtotal();
  const productLines = items.map((item, index) => {
    const quantity = Math.max(1, Number(item.qty) || 1);
    const variant = item.variant || item.variantName || item.option || '';
    return [
      (index + 1) + '. ' + (item.name || 'Producto'),
      item.sku ? 'SKU: ' + item.sku : '',
      variant ? 'Variante: ' + variant : '',
      'Cantidad: ' + quantity,
      'Precio unitario: ' + money(item.price),
      'Subtotal: ' + money((Number(item.price) || 0) * quantity),
    ].filter(Boolean).join('\n');
  }).join('\n\n');
  const message = [
    'Hola, quiero confirmar esta compra de La Tienda de Alex.',
    '',
    'DATOS DEL CLIENTE',
    'Nombre: ' + customer.name,
    'WhatsApp / teléfono: ' + customer.phone,
    'Correo: ' + customer.email,
    'Ciudad / municipio: ' + customer.city,
    'Dirección de entrega: ' + customer.address,
    customer.notes ? 'Notas: ' + customer.notes : '',
    '',
    'PRODUCTOS',
    productLines,
    '',
    'Subtotal: ' + money(subtotal),
    'Envío: por confirmar según el destino',
    'Subtotal de productos: ' + money(subtotal),
    'El total final se confirma cuando acordemos el costo de envío por WhatsApp.',
    '',
    'PAGO',
    PAYMENT_INSTRUCTIONS,
    'Después de pagar adjuntaré aquí la captura de confirmación.',
  ].filter((line) => line !== '').join('\n');
  const whatsappUrl = 'https://wa.me/' + whatsappNumber + '?text=' + encodeURIComponent(message);
  payButton.disabled = true;
  payButton.textContent = 'Abriendo WhatsApp...';
  const whatsappWindow = window.open(whatsappUrl, '_blank');
  if (!whatsappWindow) {
    window.location.assign(whatsappUrl);
    return;
  }
  whatsappWindow.opener = null;
  payButton.disabled = false;
  payButton.textContent = 'Abrir WhatsApp para enviar';
}
main().catch((err) => {
  console.error(err);
  toast('No se pudo inicializar el carrito', 'err');
});
