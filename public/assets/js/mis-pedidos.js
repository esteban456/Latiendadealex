import { $, escapeHtml, initMobileAppNavigation, money } from './core.js?v=20261208-theme-orders';

initMobileAppNavigation();
$('[data-year]').textContent = new Date().getFullYear();
const status = $('#my-orders-status');
const list = $('#my-orders-list');
const payLabels = {
  pendiente: 'Pendiente de pago',
  pendiente_comprobante: 'Falta enviar el comprobante',
  comprobante_enviado: 'Comprobante recibido, en revisión',
  comprobante_rechazado: 'Comprobante rechazado',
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

function renderOrder(order) {
  const products = (order.lines || []).map((line) => {
    const qty = Math.max(1, Number(line.qty) || 1);
    const amount = Number(line.total) || (Number(line.unitPrice) || 0) * qty;
    return '<li><span>' + escapeHtml(line.name || 'Producto') + ' × ' + qty + '</span><strong>' + money(amount) + '</strong></li>';
  }).join('');
  const date = order.createdAt ? new Date(order.createdAt).toLocaleString('es-CO') : '—';
  return '<article class="orders-lookup-result">'
    + '<div class="orders-result-top"><div><span class="orders-eyebrow">PEDIDO</span><h2>' + escapeHtml(order.id) + '</h2></div><time>' + escapeHtml(date) + '</time></div>'
    + '<div class="orders-status-grid"><section><span>Pago</span><strong>' + escapeHtml(payLabels[order.paymentStatus] || order.paymentStatus || 'Pendiente') + '</strong></section>'
    + '<section><span>Entrega</span><strong>' + escapeHtml(deliveryLabels[order.fulfillmentStatus] || 'Pedido recibido') + '</strong></section></div>'
    + '<ul class="orders-result-lines">' + products + '</ul>'
    + '<div class="orders-result-total"><span>Total</span><strong>' + money(order.total) + '</strong></div>'
    + '</article>';
}

async function loadOrders() {
  try {
    const response = await fetch('/api/my-orders', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudieron cargar tus pedidos.');
    if (!data.orders?.length) {
      status.textContent = 'Aún no hay pedidos guardados para este navegador o cuenta.';
      list.innerHTML = '<a class="orders-lookup-submit my-orders-empty-link" href="catalogo.html">Explorar el catálogo</a>';
      return;
    }
    status.hidden = true;
    list.innerHTML = data.orders.map(renderOrder).join('');
  } catch (error) {
    status.textContent = error.message || 'No se pudieron cargar tus pedidos.';
  }
}
loadOrders();
