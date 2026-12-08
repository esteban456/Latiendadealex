import { $, escapeHtml, initMobileAppNavigation, money } from './core.js?v=20261208-theme-orders';

initMobileAppNavigation();
$('[data-year]').textContent = new Date().getFullYear();
const form = $('#order-lookup-form');
const status = $('#order-lookup-status');
const result = $('#order-lookup-result');
const payLabels = {
  pendiente: 'Pendiente de pago',
  pendiente_comprobante: 'Falta enviar el comprobante',
  comprobante_enviado: 'Comprobante recibido, en revisión',
  comprobante_rechazado: 'Comprobante rechazado; contacta la tienda para reenviarlo',
  pagado: 'Pago confirmado',
  rechazado: 'Pago rechazado',
  fallido: 'Pago fallido',
  demo: 'Pedido de demostración',
};
const deliveryLabels = {
  pendiente: 'Pedido recibido',
  preparando: 'En preparación',
  enviado: 'Enviado',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Buscando…';
  status.hidden = true;
  result.hidden = true;
  try {
    const response = await fetch('/api/order/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: form.elements.id.value.trim(),
        email: form.elements.email.value.trim(),
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo consultar el pedido.');
    const products = (data.lines || []).map((line) => {
      const qty = Math.max(1, Number(line.qty) || 1);
      const amount = Number(line.total) || (Number(line.unitPrice) || 0) * qty;
      return '<li><span>' + escapeHtml(line.name || 'Producto') + ' × ' + qty + '</span><strong>' + money(amount) + '</strong></li>';
    }).join('');
    const date = data.createdAt ? new Date(data.createdAt).toLocaleString('es-CO') : '—';
    result.innerHTML = '<div class="orders-result-top"><div><span class="orders-eyebrow">PEDIDO</span><h2>' + escapeHtml(data.id) + '</h2></div><time>' + escapeHtml(date) + '</time></div>'
      + '<div class="orders-status-grid"><article><span>Pago</span><strong>' + escapeHtml(payLabels[data.paymentStatus] || data.paymentStatus || 'Pendiente') + '</strong></article>'
      + '<article><span>Entrega</span><strong>' + escapeHtml(deliveryLabels[data.fulfillmentStatus] || 'Pedido recibido') + '</strong></article></div>'
      + '<ul class="orders-result-lines">' + products + '</ul>'
      + '<div class="orders-result-total"><span>Total</span><strong>' + money(data.total) + '</strong></div>'
      + '<p class="orders-result-contact">Si necesitas ayuda, <a data-whatsapp href="https://wa.me/" target="_blank" rel="noopener">escríbenos por WhatsApp</a>.</p>';
    result.hidden = false;
    const config = await fetch('/api/config').then((response) => response.json()).catch(() => ({}));
    const phone = String(config.store?.whatsapp || '').replace(/\D/g, '');
    const contact = result.querySelector('[data-whatsapp]');
    if (phone) contact.href = 'https://wa.me/' + phone;
  } catch (error) {
    status.textContent = error.message || 'No se encontró un pedido con esos datos.';
    status.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Consultar pedido';
  }
});
