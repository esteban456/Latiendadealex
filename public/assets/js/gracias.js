import { $, escapeHtml, initChrome, money } from './core.js?v=20261102-image-background';

const STATUS_COPY = {
  pagado: {
    icon: '✅',
    title: '¡Pago confirmado!',
    lead: 'Tu pago fue aprobado. Ya estamos preparando tu pedido.',
  },
  aprobado: {
    icon: '✅',
    title: '¡Pago confirmado!',
    lead: 'Tu pago fue aprobado. Ya estamos preparando tu pedido.',
  },
  pendiente: {
    icon: '⏳',
    title: 'Tu pago esta en revision',
    lead: 'Estamos verificando tu pago con Mercado Pago. Te avisamos en cuanto se confirme.',
  },
  rechazado: {
    icon: '⚠️',
    title: 'No pudimos procesar tu pago',
    lead: 'El pago fue rechazado. Puedes intentarlo de nuevo con otro metodo de pago.',
  },
  demo: {
    icon: '🧪',
    title: 'Pedido de prueba creado',
    lead: 'Esto fue una simulacion: no se realizo ningun cobro real. Con las llaves de Mercado Pago el pago sera real.',
  },
  fallido: {
    icon: '⚠️',
    title: 'El pago no se completo',
    lead: 'Hubo un problema con el pago. Escribenos y te ayudamos a resolverlo.',
  },
  pendiente_pago: {
    icon: '⏳',
    title: 'Tu pedido esta reservado',
    lead: 'Guardamos los productos 24 horas mientras completas el pago.',
  },
  pendiente_comprobante: {
    icon: '🧾',
    title: 'Pedido creado: envía el comprobante',
    lead: 'Realiza el pago siguiendo las instrucciones y adjunta una captura. Confirmaremos el pedido después de revisar el comprobante.',
  },
  comprobante_enviado: {
    icon: '🔎',
    title: 'Comprobante recibido',
    lead: 'La tienda revisará la captura y te avisará cuando el pago quede confirmado.',
  },
  comprobante_rechazado: {
    icon: '⚠️',
    title: 'Necesitamos otra captura',
    lead: 'El comprobante no se pudo validar. Revisa el mensaje de la tienda y vuelve a enviar una captura legible.',
  },
};


async function prepareProofImage(file) {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Selecciona una captura JPG, PNG o WebP.');
  if (file.size > 15 * 1024 * 1024) throw new Error('La captura supera 15 MB. Reduce su tamaño e inténtalo de nuevo.');
  const bitmap = await createImageBitmap(file, { resizeWidth: 1800, resizeQuality: 'high' });
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1800 / bitmap.width);
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close(); throw new Error('No se pudo preparar la captura en este navegador.'); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!blob || !blob.size) throw new Error('No se pudo leer la captura.');
  if (blob.size > 8 * 1024 * 1024) throw new Error('La captura optimizada todavía pesa más de 8 MB.');
  return blob;
}

async function submitPaymentProof(event, orderId, proofToken) {
  event.preventDefault();
  const form = event.currentTarget;
  const fileInput = $('[data-proof-file]');
  const button = $('[data-proof-submit]');
  const message = $('[data-proof-message]');
  const file = fileInput.files?.[0];
  if (!file) {
    message.hidden = false;
    message.textContent = 'Elige la captura de confirmación del pago.';
    return;
  }
  button.disabled = true;
  fileInput.disabled = true;
  message.hidden = false;
  message.textContent = 'Validando y preparando la captura…';
  try {
    const image = await prepareProofImage(file);
    message.textContent = 'Solicitando autorización segura…';
    const authResponse = await fetch('/api/payment-proof/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, proofToken }),
    });
    const auth = await authResponse.json().catch(() => ({}));
    if (!authResponse.ok) throw new Error(auth.error || 'No se pudo autorizar la carga.');

    message.textContent = 'Enviando captura…';
    const fileName = 'comprobante-' + orderId.replace(/[^a-z0-9-]/gi, '') + '-' + crypto.randomUUID() + '.webp';
    const data = new FormData();
    data.set('file', image, fileName);
    data.set('fileName', fileName);
    data.set('folder', auth.folder);
    data.set('useUniqueFileName', 'true');
    data.set('publicKey', auth.publicKey);
    data.set('token', auth.token);
    data.set('expire', String(auth.expire));
    data.set('signature', auth.signature);
    const uploadResponse = await fetch('https://upload.imagekit.io/api/v1/files/upload', { method: 'POST', body: data });
    const uploaded = await uploadResponse.json().catch(() => ({}));
    if (!uploadResponse.ok || !uploaded.url || !uploaded.fileId) throw new Error(uploaded.message || 'ImageKit no pudo guardar la captura.');

    message.textContent = 'Guardando el comprobante en el pedido…';
    const attachResponse = await fetch('/api/payment-proof/attach', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, proofToken, url: uploaded.url, fileId: uploaded.fileId }),
    });
    const attached = await attachResponse.json().catch(() => ({}));
    if (!attachResponse.ok) throw new Error(attached.error || 'La captura subió, pero no se pudo vincular al pedido.');

    form.hidden = true;
    message.textContent = 'Comprobante enviado. La tienda revisará la captura antes de confirmar el pago.';
  } catch (error) {
    message.textContent = error.message || 'No se pudo enviar el comprobante.';
    button.disabled = false;
    fileInput.disabled = false;
  }
}

async function main() {
  $('[data-year]').textContent = new Date().getFullYear();
  await initChrome();

  const params = new URLSearchParams(location.search);
  const isDemo = params.get('demo') === '1';
  const paymentId = params.get('payment_id') || params.get('collection_id');
  let orderId = params.get('order') || sessionStorage.getItem('alx.lastOrder') || '';
  let proofToken = '';
  try { proofToken = orderId ? localStorage.getItem('alx.orderProof.' + orderId) || '' : ''; } catch { /* almacenamiento desactivado */ }
  if (!proofToken && location.hash.startsWith('#proof=')) {
    proofToken = decodeURIComponent(location.hash.slice(7));
    try { localStorage.setItem('alx.orderProof.' + orderId, proofToken); } catch { /* almacenamiento desactivado */ }
    history.replaceState(null, '', location.pathname + location.search);
  }
  try {
    const config = await fetch('/api/config').then((response) => response.json());
    document.querySelectorAll('[data-payment-instructions]').forEach((node) => {
      node.textContent = config.store?.paymentInstructions || 'Solicita a la tienda los datos de pago por WhatsApp.';
    });
  } catch { /* se conserva el texto de ayuda */ }

  if (isDemo) {
    const note = $('[data-demo-note]');
    note.hidden = false;
    note.textContent = 'Modo demostracion: no se realizo ningun cobro real.';
    const copy = STATUS_COPY.demo;
    $('[data-title]').textContent = copy.title;
    $('[data-lead]').textContent = copy.lead;
  }

  if (!orderId) {
    $('[data-order]').hidden = true;
    return;
  }

  try {
    const response = await fetch(`/api/order?id=${encodeURIComponent(orderId)}`, { headers: proofToken ? { 'X-Order-Proof': proofToken } : {} });
    if (!response.ok) return;
    const order = await response.json();
    sessionStorage.removeItem('alx.lastOrder');

    if (!isDemo) {
      const copyKey = order.paymentStatus === 'pendiente_comprobante' || order.paymentStatus === 'comprobante_enviado' || order.paymentStatus === 'comprobante_rechazado'
        ? order.paymentStatus
        : order.status;
      const copy = STATUS_COPY[copyKey] || STATUS_COPY.pendiente;
      $('[data-title]').textContent = copy.title;
      $('[data-lead]').textContent = copy.lead;
    }

    $('[data-order]').hidden = false;
    $('[data-order]').innerHTML = `
      <div class="summary-row"><span>Numero de pedido</span><b>${escapeHtml(order.id)}</b></div>
      <div class="summary-row"><span>Estado</span><b>${escapeHtml(order.status)}</b></div>
      <div class="summary-row"><span>Fecha</span><b>${new Date(order.createdAt).toLocaleString('es-CO')}</b></div>
      ${order.customer?.email ? `<div class="summary-row"><span>Correo</span><b>${escapeHtml(order.customer.email)}</b></div>` : ''}
      <div class="summary-row"><span>Envio</span><b>${order.shipping === 0 ? 'Gratis' : money(order.shipping)}</b></div>
      <div class="summary-total"><span>Total</span><b>${money(order.total)}</b></div>
      <h4 style="margin:1rem 0 .4rem">Productos</h4>
      ${(order.lines || [])
        .map(
          (line) => `
          <div class="summary-row" style="font-size:.9rem">
            <span>${escapeHtml(line.name)}${line.variant ? ` <span class="muted">(${escapeHtml(line.variant)})</span>` : ''} x${line.qty}</span>
            <b>${money(line.total)}</b>
          </div>`,
        )
        .join('')}`;

    if (paymentId) $('[data-lead]').textContent += ` Referencia de pago: ${paymentId}.`;
    const proofSection = $('[data-proof-section]');
    const proofForm = $('[data-proof-form]');
    const proofMessage = $('[data-proof-message]');
    if (order.status === 'pagado') {
      try { localStorage.removeItem('alx.orderProof.' + orderId); } catch { /* almacenamiento bloqueado */ }
    }
    if (order.status !== 'pagado' && !order.paymentProofSubmitted) {
      proofSection.hidden = false;
      if (proofToken) {
        proofForm.addEventListener('submit', (event) => submitPaymentProof(event, orderId, proofToken));
      } else {
        proofMessage.hidden = false;
        proofMessage.textContent = 'No encontramos el código de seguridad de este pedido en esta sesión. Escríbenos por WhatsApp con el número del pedido para recibir ayuda.';
      }
    } else if (order.paymentProofSubmitted && order.status !== 'pagado') {
      proofSection.hidden = false;
      proofForm.hidden = true;
      proofMessage.hidden = false;
      proofMessage.textContent = 'Ya recibimos una captura. El pago sigue pendiente hasta que la tienda lo verifique.';
    }
  } catch (err) {
    console.error(err);
  }
}

main();
