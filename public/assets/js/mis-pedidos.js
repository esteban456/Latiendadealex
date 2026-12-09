import { $, escapeHtml, initMobileAppNavigation, money } from './core.js?v=20261209-order-center';

initMobileAppNavigation();
$('[data-year]').textContent = new Date().getFullYear();
const status = $('#my-orders-status');
const list = $('#my-orders-list');
const search = $('#orders-search');
const state = { orders: [], filter: 'todos', query: '', whatsapp: '573124885850' };
const payLabels = {
  pendiente: 'Pendiente de pago',
  pendiente_comprobante: 'Pendiente de comprobante',
  comprobante_enviado: 'Comprobante recibido · en revisión',
  comprobante_rechazado: 'Comprobante rechazado',
  pagado: 'Pago confirmado',
  rechazado: 'Pago rechazado',
  fallido: 'Pago fallido',
  cancelado: 'Cancelado',
  demo: 'Pedido de demostración',
};
const deliveryLabels = {
  pendiente: 'Pedido recibido',
  preparando: 'En preparación',
  enviado: 'Enviado',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

function normalizeStatus(order) {
  if (order.status === 'cancelado' || order.fulfillmentStatus === 'cancelado') return 'cancelado';
  if (order.fulfillmentStatus === 'entregado') return 'entregado';
  if (order.fulfillmentStatus === 'enviado') return 'enviado';
  if (order.fulfillmentStatus === 'preparando') return 'procesando';
  return 'pendientes';
}
function statusText(order) {
  if (order.cancellationRequest?.status === 'solicitada') return 'Cancelación solicitada';
  if (normalizeStatus(order) === 'cancelado') {
    if (order.refund?.status === 'pendiente') return 'Cancelado · Reembolso pendiente';
    if (order.refund?.status === 'completado') return 'Cancelado · Reembolso realizado';
    return 'Pedido cancelado';
  }
  if (order.status === 'pagado' && order.fulfillmentStatus === 'pendiente') return 'Pago confirmado · Pedido recibido';
  return deliveryLabels[order.fulfillmentStatus] || 'Pedido recibido';
}
function statusClass(order) { return order.cancellationRequest?.status === 'solicitada' ? 'solicitada' : normalizeStatus(order); }
function orderDate(value) {
  if (!value) return 'Fecha no disponible';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible' : new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function progress(order) {
  const current = normalizeStatus(order);
  if (current === 'cancelado') return '<div class="order-progress is-cancelled"><span>Pedido cancelado</span></div>';
  const steps = [
    ['pendientes', 'Recibido'],
    ['procesando', 'Preparando'],
    ['enviado', 'Enviado'],
    ['entregado', 'Entregado'],
  ];
  const index = current === 'pendientes' ? 0 : current === 'procesando' ? 1 : current === 'enviado' ? 2 : 3;
  return '<ol class="order-progress">' + steps.map((step, i) =>
    '<li class="' + (i <= index ? 'is-done' : '') + (i === index ? ' is-current' : '') + '"><span></span><small>' + step[1] + '</small></li>',
  ).join('') + '</ol>';
}
function waLink(order, reason = 'Necesito ayuda con mi pedido') {
  const text = encodeURIComponent(reason + ' ' + order.id);
  return 'https://wa.me/' + state.whatsapp + '?text=' + text;
}
function renderOrder(order) {
  const currentStatus = normalizeStatus(order);
  const lines = (order.lines || []);
  const products = lines.map((line) => {
    const qty = Math.max(1, Number(line.qty) || 1);
    const amount = Number(line.total) || (Number(line.unitPrice) || 0) * qty;
    const image = line.image ? '<img src="' + escapeHtml(line.image) + '" alt="" loading="lazy" />' : '<span class="order-item-placeholder" aria-hidden="true">📦</span>';
    const variant = line.variant ? '<small>' + escapeHtml(line.variant) + '</small>' : '';
    return '<li class="order-item">' + image + '<div class="order-item-copy"><strong>' + escapeHtml(line.name || 'Producto') + '</strong>' + variant + '<span>Cantidad: ' + qty + '</span></div><strong class="order-item-price">' + money(amount) + '</strong></li>';
  }).join('');
  const cancelLabel = order.cancellationMode === 'solicitud' ? 'Solicitar cancelación' : 'Cancelar pedido';
  const cancelButton = order.cancellationAllowed
    ? '<button class="order-action order-action-cancel" type="button" data-cancel-order="' + escapeHtml(order.id) + '">' + cancelLabel + '</button>'
    : '';
  const contactButton = currentStatus !== 'cancelado'
    ? '<a class="order-action" href="' + waLink(order) + '" target="_blank" rel="noopener">Ayuda con este pedido</a>'
    : '';
  const cancellationNote = order.cancellationRequest?.status === 'solicitada'
    ? '<p class="order-refund-note">La tienda está revisando tu solicitud. Te avisaremos aquí cuando se resuelva.</p>'
    : '';
  const refundNote = order.refund?.status === 'pendiente'
    ? '<p class="order-refund-note">Reembolso pendiente: ya se registraron ' + money(order.refund.refundedAmount || 0) + ' de ' + money(order.refund.amount) + '. La tienda actualizará el saldo restante cuando realice otra devolución.</p>'
    : order.refund?.status === 'completado'
      ? '<p class="order-refund-note">Reembolso completo registrado: ' + money(order.refund.refundedAmount || order.refund.amount) + (Array.isArray(order.refund.payments) ? order.refund.payments.map((item) => ' · ' + escapeHtml(item.method || '') + ' · Ref. ' + escapeHtml(item.reference || '')).join('') : '') + '.</p>'
      : '';
  const payText = payLabels[order.paymentStatus] || order.paymentStatus || 'Pendiente de pago';
  return '<article class="customer-order" data-order-card data-status="' + currentStatus + '" data-search="' + escapeHtml([order.id, order.customer?.name, order.customer?.city, ...lines.map((line) => line.name)].filter(Boolean).join(' ').toLowerCase()) + '">'
    + '<header class="customer-order-header"><div><span class="orders-eyebrow">PEDIDO</span><h2>' + escapeHtml(order.id) + '</h2><time>' + escapeHtml(orderDate(order.createdAt)) + '</time></div><span class="order-status-pill status-' + statusClass(order) + '">' + escapeHtml(statusText(order)) + '</span></header>'
    + progress(order)
    + '<div class="customer-order-summary"><div><span>Artículos</span><strong>' + lines.reduce((sum, line) => sum + Math.max(1, Number(line.qty) || 1), 0) + '</strong></div><div><span>Pago</span><strong>' + escapeHtml(payText) + '</strong></div><div><span>Total</span><strong>' + money(order.total) + '</strong></div></div>'
    + '<details class="order-details"><summary>Ver artículos y detalles</summary><ul class="order-items">' + products + '</ul><div class="order-shipping"><span>Entrega</span><strong>' + escapeHtml(order.customer?.city || 'Datos registrados al comprar') + '</strong></div></details>'
    + cancellationNote + refundNote
    + '<footer class="customer-order-actions">' + (cancelButton ? cancelButton : '') + contactButton + (currentStatus === 'cancelado' ? '<span class="order-cancel-note">Cancelado ' + escapeHtml(orderDate(order.canceledAt)) + '</span>' : '') + '</footer>'
    + '</article>';
}
function renderOrders() {
  const visible = state.orders.filter((order) => {
    const statusMatches = state.filter === 'todos' || normalizeStatus(order) === state.filter;
    const text = [order.id, order.customer?.name, order.customer?.city, ...(order.lines || []).map((line) => line.name)].filter(Boolean).join(' ').toLowerCase();
    return statusMatches && text.includes(state.query);
  });
  if (!state.orders.length) {
    status.hidden = false;
    status.className = 'orders-lookup-status orders-empty-state';
    status.innerHTML = 'Todavía no hay pedidos asociados a este navegador o cuenta.<br /><a class="orders-lookup-submit my-orders-empty-link" href="catalogo.html">Explorar el catálogo</a>';
    list.innerHTML = '';
    return;
  }
  status.hidden = visible.length > 0;
  status.className = 'orders-lookup-status';
  status.textContent = visible.length ? '' : 'No encontramos pedidos con ese filtro.';
  list.innerHTML = visible.map(renderOrder).join('');
}
async function linkOlderBrowserOrders() {
  const prefix = 'alx.orderProof.';
  let orders = [];
  try {
    orders = Object.keys(localStorage).filter((key) => key.startsWith(prefix)).slice(0, 50).map((key) => ({
      id: key.slice(prefix.length),
      proofToken: localStorage.getItem(key) || '',
    })).filter((item) => item.id && item.proofToken);
  } catch { return; }
  if (!orders.length) return;
  await fetch('/api/my-orders/claim', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orders }),
  });
}
async function loadOrders() {
  try {
    await linkOlderBrowserOrders().catch(() => {});
    const [ordersResponse, configResponse] = await Promise.all([
      fetch('/api/my-orders', { credentials: 'same-origin', cache: 'no-store' }),
      fetch('/api/config', { cache: 'no-store' }).catch(() => null),
    ]);
    const data = await ordersResponse.json().catch(() => ({}));
    if (!ordersResponse.ok) throw new Error(data.error || 'No se pudieron cargar tus pedidos.');
    state.orders = Array.isArray(data.orders) ? data.orders : [];
    if (configResponse?.ok) {
      const config = await configResponse.json().catch(() => ({}));
      const phone = String(config.store?.whatsapp || '').replace(/\D/g, '');
      if (phone) state.whatsapp = phone;
    }
    renderOrders();
  } catch (error) {
    status.hidden = false;
    status.className = 'orders-lookup-status';
    status.textContent = error.message || 'No se pudieron cargar tus pedidos.';
  }
}
search.addEventListener('input', () => {
  state.query = search.value.trim().toLowerCase();
  renderOrders();
});
document.querySelectorAll('[data-order-filter]').forEach((button) => {
  button.addEventListener('click', () => {
    state.filter = button.dataset.orderFilter || 'todos';
    document.querySelectorAll('[data-order-filter]').forEach((tab) => {
      const active = tab === button;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    renderOrders();
  });
});
list.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-cancel-order]');
  if (!button) return;
  const orderId = button.dataset.cancelOrder;
  const order = state.orders.find((item) => item.id === orderId);
  if (!order) return;
  const requestOnly = order.cancellationMode === 'solicitud';
  const confirmed = window.confirm(requestOnly
    ? '¿Enviar una solicitud para cancelar el pedido ' + orderId + '? La tienda revisará el pago y el reembolso si aplica.'
    : '¿Cancelar el pedido ' + orderId + '? Esta acción no se puede deshacer.');
  if (!confirmed) return;
  button.disabled = true;
  button.textContent = 'Cancelando…';
  try {
    const response = await fetch('/api/my-orders/cancel', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: orderId }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo cancelar el pedido.');
    state.orders = state.orders.map((item) => item.id === orderId ? data.order : item);
    renderOrders();
    status.hidden = false;
    status.className = 'orders-lookup-status orders-cancel-success';
    status.textContent = data.alreadyRequested
      ? 'La tienda ya está revisando la solicitud.'
      : data.requestOnly
        ? 'Solicitud enviada. La tienda revisará el pedido y aquí podrás ver el estado del reembolso.'
        : 'Pedido cancelado. Si alcanzaste a realizar una transferencia, comunícate con la tienda para revisar el caso.';
  } catch (error) {
    status.hidden = false;
    status.className = 'orders-lookup-status orders-cancel-error';
    status.textContent = error.message || 'No se pudo cancelar el pedido.';
    button.disabled = false;
    button.textContent = 'Cancelar pedido';
  }
});
loadOrders();
