/* Importa un ZIP de imágenes y asigna cada foto al producto cuyo código/SKU
   coincide con el nombre de la carpeta que contiene la imagen. */
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const modal = $('#bulk-zip-modal');
  if (!modal) return;

  const MAX_IMAGES = 4;
  const MAX_PART_BYTES = 256 * 1024 * 1024;
  const MAX_PART_IMAGES = 200;
  const PREVIEW_PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect width="48" height="48" rx="8" fill="#f1f3f5"/><path d="M12 15h24v18H12z" fill="none" stroke="#89939d" stroke-width="2"/><circle cx="19" cy="21" r="2" fill="#89939d"/><path d="m13 30 8-7 5 4 4-3 5 6" fill="none" stroke="#89939d" stroke-width="2"/></svg>');
  const state = {
    rows: [],
    allRows: [],
    partStats: [],
    selectedPart: 1,
    busy: false,
    zipName: '',
  };

  function setNotice(message = '', type = 'success') {
    const box = $('#bulk-zip-notice');
    if (!box) return;
    box.hidden = !message;
    box.textContent = message;
    box.className = `notice${type === 'error' ? ' error' : ''}`;
  }

  function escapeHtml(value = '') {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function normalizeCode(value) {
    return String(value || '')
      .replace(/\.(png|apng|jpe?g|jpe|jfif|pjpeg|pjpg|webp|gif|avif|bmp|dib|tif|tiff|heic|heif|svg|svgz|jxl|ico|jp2|j2k|jpf|psd|tga)$/i, '')
      .toLowerCase()
      .replace(/[_\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function statusLabel(row) {
    if (row.status === 'matched') return 'Lista para subir';
    if (row.status === 'validating') return 'Validando…';
    if (row.status === 'skipped') {
      if (/dentro del ZIP/i.test(String(row.message || ''))) return 'Duplicada en ZIP';
      if (/ya estaba cargada/i.test(String(row.message || ''))) return 'Ya cargada';
      return 'Omitida';
    }
    if (row.status === 'uploading') return 'Subiendo…';
    if (row.status === 'uploaded') return 'Subida';
    if (row.status === 'ready') return 'Falta asignar';
    if (row.status === 'saved') return 'Asignada';
    if (row.status === 'unmatched') return 'Sin coincidencia';
    if (row.status === 'ambiguous') return 'Código repetido';
    if (row.status === 'full') return 'Galería llena';
    if (row.status === 'error') return 'Error';
    return row.status;
  }

  function statusClass(status) {
    if (['saved', 'skipped'].includes(status)) return 'success-text';
    if (['unmatched', 'ambiguous', 'full', 'error'].includes(status)) return 'danger-text';
    return '';
  }

  function updateButtons() {
    const hasWork = state.rows.some((row) => ['matched', 'ready', 'uploaded', 'error', 'unmatched', 'ambiguous', 'full'].includes(row.status));
    const submit = $('#bulk-zip-submit');
    if (submit) {
      submit.disabled = state.busy || !hasWork;
      const hasAssignable = state.rows.some((row) => ['matched', 'ready', 'uploaded', 'error'].includes(row.status));
      submit.textContent = hasAssignable
        ? (state.rows.some((row) => row.status === 'ready' || row.status === 'uploaded') ? 'Asignar imágenes pendientes' : 'Asignar imágenes')
        : 'Registrar archivos pendientes';
    }
    $('#bulk-zip-file').disabled = state.busy;
    $('#bulk-zip-cancel').disabled = state.busy;
    $('#bulk-zip-close').disabled = state.busy;
    const partSelect = $('#bulk-zip-part');
    if (partSelect) partSelect.disabled = state.busy || !state.allRows.length;
    const applyTemplate = $('#bulk-zip-apply-template');
    if (applyTemplate) applyTemplate.disabled = state.busy;
  }

  function formatPartSize(bytes) {
    const value = Number(bytes) || 0;
    return value >= 1024 * 1024 ? `${(value / (1024 * 1024)).toFixed(0)} MB` : `${(value / 1024).toFixed(0)} KB`;
  }

  function updatePartSelector() {
    const wrap = $('#bulk-zip-part-wrap');
    const select = $('#bulk-zip-part');
    const help = $('#bulk-zip-part-help');
    if (!wrap || !select) return;
    const partCount = state.partStats.length;
    wrap.hidden = !state.allRows.length;
    if (state.allRows.length) {
      select.innerHTML = state.partStats.map((summary, index) =>
        `<option value="${index + 1}">Parte ${index + 1} de ${partCount} · ${summary.rows} fotos · ${formatPartSize(summary.bytes)}</option>`,
      ).join('');
      select.value = String(state.selectedPart);
      if (help) help.textContent = `El ZIP se divide automáticamente en partes de hasta 256 MB o 200 fotos. Importa cada parte por separado; las fotos de cada producto permanecen juntas.`;
    }
  }

  function splitRowsIntoParts(rows) {
    const groups = new Map();
    for (const row of rows) {
      const key = row.product?.id ? `product:${row.product.id}` : `path:${row.archivePath}`;
      const group = groups.get(key) || [];
      group.push(row);
      groups.set(key, group);
    }
    const stats = [{ rows: 0, bytes: 0 }];
    for (const group of groups.values()) {
      const groupBytes = group.reduce((sum, row) => sum + (Number(row.file.size) || 0), 0);
      let current = stats[stats.length - 1];
      if (current.rows && (current.bytes + groupBytes > MAX_PART_BYTES || current.rows + group.length > MAX_PART_IMAGES)) {
        stats.push({ rows: 0, bytes: 0 });
        current = stats[stats.length - 1];
      }
      const partNumber = stats.length;
      for (const row of group) row.part = partNumber;
      current.rows += group.length;
      current.bytes += groupBytes;
    }
    return stats;
  }

  function render() {
    const rows = state.rows;
    const matched = rows.filter((row) => ['matched', 'uploading', 'uploaded', 'ready', 'saved'].includes(row.status)).length;
    const saved = rows.filter((row) => row.status === 'saved').length;
    const skipped = rows.filter((row) => row.status === 'skipped').length;
    const problems = rows.filter((row) => ['unmatched', 'ambiguous', 'full', 'error'].includes(row.status)).length;
    const summary = $('#bulk-zip-summary');
    if (!state.allRows.length) {
      summary.textContent = 'Aún no has seleccionado un ZIP.';
    } else if (!rows.length) {
      summary.textContent = `La parte ${state.selectedPart} no tiene fotos. Elige la otra parte.`;
    } else {
      summary.textContent = `Parte ${state.selectedPart} de ${state.partStats.length} · ${rows.length} imágenes · ${matched} con producto · ${problems} con problema${saved ? ` · ${saved} asignadas` : ''}${skipped ? ` · ${skipped} omitidas` : ''}.`;
    }
    $('#bulk-zip-preview-wrap').hidden = rows.length === 0;
    $('#bulk-zip-preview').innerHTML = rows.map((row, index) => {
      const product = row.product
        ? `<strong>${escapeHtml(row.product.name || row.product.id)}</strong><small>${escapeHtml(row.product.id || '')}</small>`
        : '—';
      return `<tr data-row-index="${index}">
        <td><div style="display:flex;align-items:center;gap:8px"><img loading="lazy" decoding="async" src="${escapeHtml(row.url)}" alt="" style="width:38px;height:38px;object-fit:contain;border:1px solid #e5e9ed;border-radius:6px;background:#fff" /><span>${escapeHtml(row.file.name)}</span></div></td>
        <td><code>${escapeHtml(row.code || '—')}</code></td>
        <td>${product}</td>
        <td class="${statusClass(row.status)}">${escapeHtml(statusLabel(row))}${row.message ? `<small>${escapeHtml(row.message)}</small>` : ''}</td>
      </tr>`;
    }).join('');
    updatePartSelector();
    updateButtons();
  }

  function renderRow(row) {
    const index = state.rows.indexOf(row);
    const element = $('#bulk-zip-preview')?.querySelector(`tr[data-row-index="${index}"]`);
    const statusCell = element?.querySelector('td:last-child');
    const previewImage = element?.querySelector('td:first-child img');
    if (previewImage && previewImage.src !== row.url) previewImage.src = row.url;
    if (statusCell) {
      statusCell.className = statusClass(row.status);
      statusCell.innerHTML = `${escapeHtml(statusLabel(row))}${row.message ? `<small>${escapeHtml(row.message)}</small>` : ''}`;
    }
    const rows = state.rows;
    const matched = rows.filter((item) => ['matched', 'uploading', 'uploaded', 'ready', 'saved'].includes(item.status)).length;
    const saved = rows.filter((item) => item.status === 'saved').length;
    const skipped = rows.filter((item) => item.status === 'skipped').length;
    const problems = rows.filter((item) => ['unmatched', 'ambiguous', 'full', 'error'].includes(item.status)).length;
    const summary = $('#bulk-zip-summary');
    if (summary && rows.length) {
      summary.textContent = `${rows.length} imágenes · ${matched} con producto · ${problems} con problema${saved ? ` · ${saved} asignadas` : ''}${skipped ? ` · ${skipped} omitidas` : ''}.`;
    }
    updateButtons();
  }

  function reset() {
    for (const row of state.allRows) {
      if (row.url?.startsWith('blob:')) URL.revokeObjectURL(row.url);
    }
    state.rows = [];
    state.allRows = [];
    state.partStats = [];
    state.selectedPart = 1;
    state.zipName = '';
    state.busy = false;
    setNotice('');
    const fileInput = $('#bulk-zip-file');
    if (fileInput) fileInput.value = '';
    render();
  }

  async function request(path, options = {}) {
    const response = await fetch(path, { credentials: 'same-origin', ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Ocurrió un error. Intenta de nuevo.');
    return data;
  }

  function buildIndex(products) {
    const index = new Map();
    for (const product of products) {
      for (const code of product.codes || []) {
        const list = index.get(code) || [];
        if (!list.some((item) => item.id === product.id)) list.push(product);
        index.set(code, list);
      }
    }
    return index;
  }

  async function handleFile(file) {
    if (!file) return;
    reset();
    if (!window.AlxZip) {
      setNotice('No se cargó el lector de ZIP. Recarga la página e inténtalo de nuevo.', 'error');
      return;
    }
    state.busy = true;
    updateButtons();
    setNotice('Leyendo el ZIP…');
    try {
      state.zipName = file.name || 'ZIP sin nombre';
      let images = await window.AlxZip.extractImages(file);
      const extractionStats = images.stats || {};
      if (!images.length) {
        if (extractionStats.skippedTotalLimit) throw new Error('El ZIP supera los 4 GiB descomprimidos y no quedó ninguna imagen dentro del límite. Divídelo en varios ZIP más pequeños.');
        if (extractionStats.skippedPerImageLimit) throw new Error('Las imágenes del ZIP superan el máximo de 15 MB por foto. Redúcelas o conviértelas a WebP e inténtalo de nuevo.');
        throw new Error('El ZIP no contiene formatos de imagen reconocidos. Se aceptan JPG/JPEG, PNG, WebP, GIF, AVIF, BMP, TIFF, HEIC/HEIF, SVG, JXL, ICO y TGA.');
      }
      setNotice('Buscando coincidencias con los códigos de los productos…');
      const data = await request('/api/admin/products/codes');
      const index = buildIndex(data.products || []);
      const rows = images.map((image) => {
        const pathParts = String(image.archivePath || image.name).replace(/\\/g, '/').split('/').filter(Boolean);
        const folderCodes = pathParts.slice(0, -1).reverse().map(normalizeCode);
        const code = folderCodes.find((candidate) => index.has(candidate)) || normalizeCode(image.folderCode);
        const matches = [...new Map((index.get(code) || []).map((product) => [product.id, product])).values()];
        const row = {
          file: image,
          archivePath: image.archivePath || image.name,
          url: PREVIEW_PLACEHOLDER,
          code,
          product: null,
          status: 'unmatched',
          message: '',
          uploadedUrl: '',
          importKey: image.crc32 != null ? Number(image.crc32).toString(16).padStart(8, '0') + '-' + image.size : '',
          existingUrl: '',
          originalUpload: false,
        };
        if (!matches.length) {
          row.status = 'unmatched';
        } else if (matches.length > 1) {
          row.status = 'ambiguous';
          row.message = `${matches.length} productos usan este código`;
        } else {
          row.product = matches[0];
          row.status = 'matched';
          const existingIndex = row.importKey ? (row.product.importKeys || []).indexOf(row.importKey) : -1;
          if (existingIndex >= 0) {
            row.status = 'skipped';
            row.existingUrl = row.product.images?.[existingIndex] || (existingIndex === 0 ? row.product.image : '') || '';
            row.message = 'Esta imagen ya estaba cargada; se omitirá.';
          } else if (Number(row.product.imageCount || 0) > 0) {
            row.message = 'Se omitirán las fotos repetidas y las nuevas reemplazarán las anteriores.';
          }
        }
        return row;
      });

      const usados = new Map();
      const clavesPorProducto = new Map();
      for (const row of rows) {
        if (row.status !== 'matched') continue;
        const seenKeys = clavesPorProducto.get(row.product.id) || new Set();
        if (row.importKey && seenKeys.has(row.importKey)) {
          row.status = 'skipped';
          row.message = 'Imagen repetida dentro del ZIP; se omitirá.';
          continue;
        }
        if (row.importKey) seenKeys.add(row.importKey);
        clavesPorProducto.set(row.product.id, seenKeys);
        const usadosProducto = usados.get(row.product.id) || 0;
        if (usadosProducto >= MAX_IMAGES) {
          row.status = 'full';
          row.message = `El ZIP incluye más de ${MAX_IMAGES} fotos para este producto`;
        } else {
          usados.set(row.product.id, usadosProducto + 1);
        }
      }

      state.allRows = rows;
      state.partStats = splitRowsIntoParts(rows);
      state.selectedPart = 1;
      state.rows = state.allRows.filter((row) => row.part === state.selectedPart);
      render();
      const listas = rows.filter((row) => row.status === 'matched').length;
      const omitidas = rows.filter((row) => row.status === 'skipped').length;
      const partesResumen = state.partStats.map((part, index) => `Parte ${index + 1}: ${part.rows} fotos (${formatPartSize(part.bytes)})`).join(' · ');
      if (extractionStats.skippedTotalLimit) {
        setNotice(`El ZIP llegó al límite de 4 GiB descomprimidos: se detectaron ${extractionStats.supportedImageEntries} fotos en ${extractionStats.foldersWithImages} carpetas, pero solo ${images.length} quedaron listas. ${partesResumen}.`, 'error');
      } else if (extractionStats.skippedPerImageLimit || extractionStats.skippedUnsupported) {
        const details = [
          extractionStats.skippedPerImageLimit ? `${extractionStats.skippedPerImageLimit} fotos superan 15 MB` : '',
          extractionStats.skippedUnsupported ? `${extractionStats.skippedUnsupported} archivos no usan un formato de imagen compatible` : '',
        ].filter(Boolean).join('; ');
        setNotice(`Se detectaron ${images.length} imágenes utilizables. Se omitieron archivos: ${details}. ${partesResumen}.`, 'error');
      } else if (!listas && omitidas === rows.length) {
        setNotice('No hay imágenes nuevas que subir: ' + omitidas + ' ya estaban cargadas y se omitieron.', 'success');
      } else if (!listas) {
        setNotice('No hay imágenes nuevas listas. ' + omitidas + ' ya estaban cargadas; revisa las coincidencias y errores de la tabla.', 'error');
      } else {
        setNotice(`ZIP listo. ${partesResumen}. Elige una parte e impórtalas en orden.`, 'success');
      }
    } catch (error) {
      setNotice(error.message || 'No se pudo leer el ZIP.', 'error');
      state.rows = [];
      state.allRows = [];
      state.partStats = [];
      render();
    } finally {
      state.busy = false;
      updateButtons();
    }
  }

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

  async function composeImage(file) {
    if (file.size > 15 * 1024 * 1024) throw new Error('La imagen supera 15 MB.');
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { resizeWidth: 1400, resizeQuality: 'high' });
    } catch (error) {
      const extension = String(file.name || '').split('.').pop().toLowerCase();
      const passThrough = new Set(['bmp', 'dib', 'tif', 'tiff', 'heic', 'svg', 'heif', 'svgz', 'jxl', 'ico', 'jp2', 'j2k', 'jpf', 'psd', 'tga']);
      if (!passThrough.has(extension)) throw new Error('No se pudo abrir esta imagen. El archivo puede estar dañado o usar un formato no compatible.');
      const decodeError = new Error('El navegador no puede convertir este formato. Se subirá el archivo original sin plantilla.');
      decodeError.uploadOriginal = true;
      throw decodeError;
    }
    const overlay = await loadProductOverlay();
    const canvas = document.createElement('canvas');
    canvas.width = overlay.width;
    canvas.height = overlay.height;
    const context = canvas.getContext('2d');
    if (!context) { bitmap.close(); throw new Error('No se pudo preparar la imagen en este navegador.'); }
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const maxWidth = canvas.width * 0.94;
    const maxHeight = canvas.height * 0.94;
    const scale = Math.min(maxWidth / bitmap.width, maxHeight / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    context.drawImage(overlay, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const dataUrl = canvas.toDataURL('image/webp', 0.82);
    if (dataUrl.length > 5_300_000) throw new Error('La imagen sigue siendo muy pesada.');
    return dataUrl;
  }

  function safeSkuFileName(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\\u0300-\\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 80) || 'producto';
  }

  async function uploadDirectToImageKit(imageSource, auth, originalName = '', sku = '', imageIndex = 1) {
    const isPrepared = typeof imageSource === 'string';
    const image = isPrepared
      ? await fetch(imageSource).then((response) => response.blob())
      : imageSource;
    if (!image?.size) throw new Error('La imagen preparada quedó vacía.');
    const extension = isPrepared
      ? 'webp'
      : (String(originalName || image.name || '').match(/\\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() || 'img');
    const safeExtension = /^[a-z0-9]{1,8}$/.test(extension) ? extension : 'img';
    const safeSku = safeSkuFileName(sku);
    const suffix = Math.max(1, Number(imageIndex) || 1);
    const fileName = safeSku + (suffix > 1 ? '-' + suffix : '') + '.' + safeExtension;
    const form = new FormData();
    form.set('file', image, fileName);
    form.set('fileName', fileName);
    form.set('folder', auth.folder);
    form.set('useUniqueFileName', 'true');
    form.set('publicKey', auth.publicKey);
    form.set('token', auth.token);
    form.set('expire', String(auth.expire));
    form.set('signature', auth.signature);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const response = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'ImageKit no aceptó la imagen.');
      const originalUrl = data.url || '';
      const imageUrl = originalUrl && !isPrepared
        ? originalUrl + (originalUrl.includes('?') ? '&' : '?') + 'tr=f-webp'
        : originalUrl;
      return { image: imageUrl, fileId: data.fileId || '', fileName: data.name || fileName };
    } finally {
      clearTimeout(timer);
    }
  }

  async function submit() {
    if (state.busy) return;
    const rows = state.rows.filter((row) => ['matched', 'ready', 'uploaded', 'error'].includes(row.status));
    if (!rows.length && !state.rows.some((row) => ['unmatched', 'ambiguous', 'full', 'error'].includes(row.status))) {
      const skipped = state.rows.filter((row) => row.status === 'skipped').length;
      setNotice(skipped ? 'Estas ' + skipped + ' imágenes ya estaban cargadas; no se volvieron a procesar.' : 'No hay imágenes coincidentes ni archivos pendientes para registrar.', skipped ? 'success' : 'error');
      return;
    }
    const applyTemplate = Boolean($('#bulk-zip-apply-template')?.checked);
    state.busy = true;
    updateButtons();
    setNotice('Preparando las imágenes…');
    try {
      const session = await request('/api/admin/session');
      if (!session.authenticated || !session.csrf) {
        throw new Error('La sesión expiró. Recarga el panel e inicia sesión de nuevo.');
      }
      const csrf = session.csrf;
      const pendingRows = rows.filter((row) => !row.uploadedUrl);
      let uploadAuth = [];
      if (pendingRows.length) {
        setNotice('Solicitando autorización segura para subir directamente a ImageKit…');
        const authData = await request('/api/admin/upload-auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ csrf, count: pendingRows.length }),
        });
        uploadAuth = authData.uploads || [];
        if (uploadAuth.length !== pendingRows.length || !authData.publicKey) {
          throw new Error('No se recibió autorización completa de ImageKit. Revisa las variables IMAGEKIT_PUBLIC_KEY y IMAGEKIT_PRIVATE_KEY en Cloudflare.');
        }
        uploadAuth = uploadAuth.map((item) => ({ ...item, publicKey: authData.publicKey, folder: authData.folder }));
      }
      let authIndex = 0;
      let failed = 0;
      const failedProductIds = new Set();

      for (const row of rows) {
        if (row.uploadedUrl) continue;
        row.status = 'validating';
        row.message = 'Comprobando que se pueda leer y preparar…';
        renderRow(row);
        try {
          const sourceFile = typeof row.file.read === 'function' ? await row.file.read() : row.file;
          let uploadSource;
          if (applyTemplate) {
            try {
              uploadSource = await composeImage(sourceFile);
            } catch (error) {
              throw new Error('No se pudo aplicar la plantilla a ' + sourceFile.name + '. Desmarca la casilla para subirla sin plantilla, o convierte esa imagen a JPG/PNG/WebP.');
            }
            if (row.url.startsWith('blob:')) URL.revokeObjectURL(row.url);
            row.url = uploadSource;
            row.message = 'Imagen preparada con la plantilla; enviando a ImageKit…';
          } else {
            uploadSource = sourceFile;
            row.originalUpload = true;
            row.url = PREVIEW_PLACEHOLDER;
            row.message = 'Se subirá el original sin plantilla; ImageKit lo mostrará en WebP.';
          }
          row.status = 'uploading';
          renderRow(row);
          const imageIndex = state.allRows.filter((candidate) => candidate.product?.id === row.product?.id).indexOf(row) + 1;
          const uploadSku = row.product?.sku || row.code || row.product?.id || '';
          const uploaded = await uploadDirectToImageKit(uploadSource, uploadAuth[authIndex++], sourceFile.name, uploadSku, imageIndex);
          row.uploadedUrl = uploaded.image;
          row.uploadedFileName = uploaded.fileName || '';
          row.fileId = uploaded.fileId || '';
          row.url = uploaded.image;
          row.status = 'uploaded';
          row.message = 'Guardada en ImageKit como ' + (uploaded.fileName || 'archivo con SKU') + '.';
          // La lista se reconstruye en el orden del ZIP al terminar las subidas.
        } catch (error) {
          row.url = PREVIEW_PLACEHOLDER;
          row.status = 'error';
          row.message = error.message || 'No se pudo subir.';
          failedProductIds.add(row.product.id);
          failed += 1;
        }
        renderRow(row);
      }

      for (const row of rows) {
        if (row.uploadedUrl && failedProductIds.has(row.product.id)) {
          row.status = 'ready';
          row.message = 'Se subió a ImageKit, pero no se asignó porque otra foto del producto falló. Reintenta para completarlo.';
        }
      }
      const uploadedProductIds = new Set(rows.filter((row) => row.uploadedUrl && !failedProductIds.has(row.product.id)).map((row) => row.product.id));
      const grouped = new Map();
      for (const row of state.rows) {
        if (!uploadedProductIds.has(row.product?.id)) continue;
        const imageUrl = row.uploadedUrl || (row.status === 'skipped' ? row.existingUrl : '');
        if (!imageUrl) continue;
        const entry = grouped.get(row.product.id) || { id: row.product.id, images: [], importKeys: [], fileIds: [] };
        if (!entry.images.includes(imageUrl)) {
          entry.images.push(imageUrl);
          entry.importKeys.push(row.importKey || '');
          entry.fileIds.push(row.fileId || '');
        }
        grouped.set(row.product.id, entry);
      }
      const unassigned = state.rows.filter((row) => ['unmatched', 'ambiguous', 'full', 'error', 'ready'].includes(row.status)).map((row) => ({
        code: row.code || row.product?.sku || '',
        fileName: row.file?.name || '',
        archivePath: row.archivePath || row.file?.name || '',
        status: row.status,
        message: row.message || statusLabel(row),
        productName: row.product?.name || '',
        productSku: row.product?.sku || '',
      }));
      if (!grouped.size && !unassigned.length) throw new Error(failed ? 'No se pudo subir ninguna imagen.' : 'No hay imágenes para asignar.');
      setNotice(grouped.size ? 'Asignando las imágenes a cada producto y registrando los pendientes…' : 'Registrando los archivos que quedaron sin asignar…');
      const saved = await request('/api/admin/products/images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csrf, items: [...grouped.values()], unassigned, zipName: state.zipName, part: state.selectedPart, parts: state.partStats.length, applyTemplate }),
      });
      const savedIds = new Set((saved.results || []).map((item) => item.id));
      let assigned = 0;
      for (const row of rows) {
        if (row.uploadedUrl && failedProductIds.has(row.product.id)) continue;
        if (row.uploadedUrl && savedIds.has(row.product.id)) {
          row.status = 'saved';
          row.message = row.originalUpload ? 'Subida en formato original. Este formato no se pudo convertir con la plantilla.' : '';
          assigned += 1;
        } else if (row.uploadedUrl) {
          row.status = 'ready';
          row.message = 'Subida a ImageKit, pero todavía no asignada al producto. Reintenta para guardarla.';
        }
      }
      const originalUploads = rows.filter((row) => row.uploadedUrl && row.originalUpload && savedIds.has(row.product?.id)).length;
      const originalSummary = originalUploads ? ` ${originalUploads} archivos se conservaron en su formato original y no llevan plantilla.` : '';
      const unassignedSummary = unassigned.length ? ` ${unassigned.length} archivos quedaron pendientes, con SKU sin coincidencia, repetido, error o más de 4 fotos. Consulta el Historial de imágenes por ZIP para ver sus nombres.` : '';
      const cleanup = saved.cleanup || {};
      const cleanupSummary = cleanup.deleted
        ? ` Se borraron ${cleanup.deleted} fotos anteriores de ImageKit.`
        : '';
      const nextStep = state.selectedPart < state.partStats.length ? ' Ahora selecciona la Parte ' + (state.selectedPart + 1) + ' del mismo ZIP.' : ' Ya terminaste todas las partes.';
      if (failed) {
        setNotice(`Parte ${state.selectedPart}: ${assigned} imágenes asignadas. ${failed} no se pudieron subir; revisa la tabla.${cleanupSummary}${originalSummary}${unassignedSummary}${nextStep}`, 'error');
      } else if (cleanup.failed) {
        setNotice(`Parte ${state.selectedPart}: ${assigned} imágenes asignadas.${cleanupSummary}${originalSummary}${unassignedSummary} Algunas fotos antiguas no se pudieron borrar de ImageKit: ${cleanup.warning || 'inténtalo de nuevo más tarde.'}${nextStep}`, 'error');
      } else {
        setNotice(`Parte ${state.selectedPart}: ${assigned} imágenes asignadas.${cleanupSummary}${originalSummary}${unassignedSummary}${nextStep}`, 'success');
      }
    } catch (error) {
      for (const row of rows) {
        if (row.uploadedUrl && row.status !== 'saved') {
          row.status = 'ready';
          row.message = 'Subida; falta asignar';
        }
      }
      setNotice(error.message || 'No se pudieron asignar las imágenes.', 'error');
    } finally {
      state.busy = false;
      updateButtons();
      render();
    }
  }

  const missingReport = { all: [], filtered: [], page: 0, pageSize: 100 };

  function renderMissingImages() {
    const body = $('#missing-images-rows');
    const count = $('#missing-images-count');
    const pageLabel = $('#missing-images-page-label');
    const prev = $('#missing-images-prev');
    const next = $('#missing-images-next');
    if (!body) return;
    const total = missingReport.filtered.length;
    const pageCount = Math.max(1, Math.ceil(total / missingReport.pageSize));
    missingReport.page = Math.max(0, Math.min(missingReport.page, pageCount - 1));
    const begin = missingReport.page * missingReport.pageSize;
    const rows = missingReport.filtered.slice(begin, begin + missingReport.pageSize);
    body.innerHTML = rows.length ? rows.map((product) => `<tr>
      <td><code>${escapeHtml(product.sku || product.id || '—')}</code></td>
      <td>${escapeHtml(product.name || 'Producto sin nombre')}</td>
      <td>${escapeHtml(product.category || '—')}</td>
      <td>${escapeHtml(product.subcategory || '—')}</td>
    </tr>`).join('') : '<tr><td colspan="4">No hay productos pendientes con esa búsqueda.</td></tr>';
    if (count) count.textContent = `${missingReport.all.length.toLocaleString('es-CO')} sin imagen · ${total.toLocaleString('es-CO')} en esta búsqueda`;
    if (pageLabel) pageLabel.textContent = total ? `Mostrando ${begin + 1}–${Math.min(begin + rows.length, total)} de ${total.toLocaleString('es-CO')} pendientes` : '0 pendientes';
    if (prev) prev.disabled = missingReport.page <= 0;
    if (next) next.disabled = missingReport.page >= pageCount - 1;
  }

  async function openMissingImagesReport() {
    const modal = $('#missing-images-modal');
    const notice = $('#missing-images-notice');
    const body = $('#missing-images-rows');
    if (!modal || !body) return;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    notice.hidden = true;
    body.innerHTML = '<tr><td colspan="4">Cargando productos pendientes…</td></tr>';
    $('#missing-images-count').textContent = 'Cargando…';
    try {
      const data = await request('/api/admin/products/missing-images');
      missingReport.all = Array.isArray(data.products) ? data.products : [];
      missingReport.filtered = [...missingReport.all];
      missingReport.page = 0;
      $('#missing-images-search').value = '';
      $('#missing-images-export').disabled = false;
      renderMissingImages();
    } catch (error) {
      body.innerHTML = '<tr><td colspan="4">No se pudo cargar el registro.</td></tr>';
      notice.hidden = false;
      notice.className = 'notice error';
      notice.textContent = error.message || 'No se pudieron consultar los productos sin imagen.';
    }
  }

  $('#missing-images-open')?.addEventListener('click', openMissingImagesReport);
  const closeMissingImages = () => {
    const modal = $('#missing-images-modal');
    if (modal) modal.hidden = true;
    document.body.classList.remove('modal-open');
  };
  $('#missing-images-close')?.addEventListener('click', closeMissingImages);
  $('#missing-images-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'missing-images-modal') closeMissingImages();
  });
  $('#missing-images-search')?.addEventListener('input', (event) => {
    const query = String(event.target.value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    missingReport.filtered = query
      ? missingReport.all.filter((product) => [product.sku, product.id, product.name, product.category, product.subcategory]
        .some((value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query)))
      : [...missingReport.all];
    missingReport.page = 0;
    renderMissingImages();
  });
  $('#missing-images-prev')?.addEventListener('click', () => {
    missingReport.page -= 1;
    renderMissingImages();
  });
  $('#missing-images-next')?.addEventListener('click', () => {
    missingReport.page += 1;
    renderMissingImages();
  });
  $('#missing-images-export')?.addEventListener('click', () => {
    const cell = (value) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
    const lines = [
      ['SKU / código', 'Producto', 'Catálogo', 'Subcatálogo'].map(cell).join(','),
      ...missingReport.all.map((product) => [product.sku || product.id || '', product.name || '', product.category || '', product.subcategory || ''].map(cell).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'productos-sin-imagen-' + new Date().toISOString().slice(0, 10) + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  async function loadImageImportHistory() {
    const modal = $('#image-import-history-modal');
    const list = $('#image-import-history-list');
    const notice = $('#image-import-history-notice');
    if (!modal || !list) return;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    list.innerHTML = '<p class="subtle">Cargando historial…</p>';
    notice.hidden = true;
    try {
      const data = await request('/api/admin/images/import-history');
      const batches = (data.imports || []).map((item) => ({ ...item, legacy: false }));
      const legacy = (data.legacy || []).map((item) => ({ ...item, id: '', legacyDate: item.key, part: 1, parts: 1, applyTemplate: null, legacy: true }));
      const records = [...batches, ...legacy].sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')));
      if (!records.length) {
        list.innerHTML = '<p class="subtle">Todavía no hay importaciones registradas.</p>';
        return;
      }
      list.innerHTML = records.map((record) => {
        const label = record.legacy ? 'ZIP anterior sin nombre' : (record.zipName || 'ZIP sin nombre');
        const part = record.legacy ? '' : ` · Parte ${Number(record.part) || 1} de ${Number(record.parts) || 1}`;
        const template = record.legacy ? 'Plantilla sin registro' : (record.applyTemplate ? 'Con plantilla' : 'Sin plantilla');
        const recordedDate = record.importedAt && Number.isFinite(new Date(record.importedAt).getTime())
          ? new Date(record.importedAt).toLocaleString('es-CO')
          : 'Fecha no disponible';
        const items = Array.isArray(record.items) ? record.items : [];
        const unassigned = items.filter((item) => item?.unassigned);
        const products = items.filter((item) => !item?.unassigned);
        const details = products.map((product) => {
          const images = Array.isArray(product.images) ? product.images : [];
          const imageCount = images.length;
          return `<li><strong>${escapeHtml(product.name || product.id || 'Producto')}</strong><small>SKU: ${escapeHtml(product.sku || '—')} · ${imageCount} foto${imageCount === 1 ? '' : 's'}</small></li>`;
        }).join('');
        const pendingDetails = unassigned.map((item) =>
          `<li class="image-import-pending"><strong>${escapeHtml(item.fileName || item.archivePath || 'Archivo sin nombre')}</strong><small>Carpeta/SKU: ${escapeHtml(item.code || '—')} · Estado: ${escapeHtml(item.status || 'pendiente')}${item.productName ? ` · Producto: ${escapeHtml(item.productName)}` : ''}${item.message ? ` · ${escapeHtml(item.message)}` : ''}</small></li>`
        ).join('');
        const key = record.legacy ? `data-legacy-date="${escapeHtml(record.legacyDate)}"` : `data-batch-id="${escapeHtml(record.id)}"`;
        return `<article class="image-import-record">
          <div class="image-import-record-head"><div><strong>${escapeHtml(label)}</strong><small>${escapeHtml(recordedDate)}${part} · ${Number(record.productCount) || 0} productos · ${Number(record.imageCount) || 0} fotos · ${unassigned.length} pendientes · ${template}</small></div>
          <button class="button danger image-import-delete" type="button" ${key}>Quitar fotos de esta tanda</button></div>
          <details><summary>Ver productos de esta tanda</summary><ul class="image-import-products">${details || ''}${pendingDetails}${!details && !pendingDetails ? '<li class="subtle">Sin detalles disponibles</li>' : ''}</ul></details>
        </article>`;
      }).join('');
    } catch (error) {
      list.innerHTML = '';
      notice.hidden = false;
      notice.className = 'notice error';
      notice.textContent = error.message || 'No se pudo cargar el historial.';
    }
  }

  $('#image-import-history-open')?.addEventListener('click', loadImageImportHistory);
  const historyClose = () => {
    const modal = $('#image-import-history-modal');
    if (modal) modal.hidden = true;
    document.body.classList.remove('modal-open');
  };
  $('#image-import-history-close')?.addEventListener('click', historyClose);
  $('#image-import-history-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'image-import-history-modal') historyClose();
  });
  $('#image-import-history-list')?.addEventListener('click', async (event) => {
    const button = event.target.closest('.image-import-delete');
    if (!button || button.disabled) return;
    const label = button.closest('.image-import-record')?.querySelector('.image-import-record-head strong')?.textContent || 'esta tanda';
    if (!window.confirm(`¿Quitar de los productos las fotos que todavía pertenecen a ${label} y borrarlas de ImageKit?`)) return;
    const legacyDate = button.dataset.legacyDate || '';
    const batchId = button.dataset.batchId || '';
    button.disabled = true;
    try {
      const session = await request('/api/admin/session');
      if (!session.authenticated || !session.csrf) throw new Error('La sesión expiró. Inicia sesión de nuevo.');
      const result = await request('/api/admin/images/import-history', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csrf: session.csrf, legacyDate, batchId }),
      });
      const box = $('#image-import-history-notice');
      box.hidden = false;
      box.className = 'notice';
      box.textContent = `Se quitaron ${result.deletedImages || 0} fotos actuales. Las fotos que ya fueron reemplazadas por una tanda posterior se conservaron. ${result.cleanup?.failed ? 'Algunas fotos no se pudieron borrar de ImageKit.' : 'Se borraron de ImageKit cuando pertenecían a la carpeta de la tienda.'}`;
      await loadImageImportHistory();
      const refreshed = $('#image-import-history-notice');
      refreshed.hidden = false;
      refreshed.className = 'notice';
      refreshed.textContent = box.textContent;
    } catch (error) {
      button.disabled = false;
      const box = $('#image-import-history-notice');
      box.hidden = false;
      box.className = 'notice error';
      box.textContent = error.message || 'No se pudo eliminar esta tanda.';
    }
  });

  $('#bulk-zip-open')?.addEventListener('click', () => {
    reset();
    const applyTemplate = $('#bulk-zip-apply-template');
    if (applyTemplate) applyTemplate.checked = false;
    modal.hidden = false;
    document.body.classList.add('modal-open');
  });
  const close = () => {
    if (state.busy) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    reset();
  };
  $('#bulk-zip-close')?.addEventListener('click', close);
  $('#bulk-zip-cancel')?.addEventListener('click', close);
  $('#bulk-zip-file')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (file) handleFile(file).catch((error) => setNotice(error.message, 'error'));
  });
  $('#bulk-zip-part')?.addEventListener('change', (event) => {
    if (state.busy) return;
    state.selectedPart = Math.max(1, Math.min(Number(event.target.value) || 1, state.partStats.length));
    state.rows = state.allRows.filter((row) => row.part === state.selectedPart);
    render();
    setNotice(`Elegiste la Parte ${state.selectedPart} de ${state.partStats.length}. ${state.rows.length} fotos están en esta parte.`, 'success');
  });
  $('#bulk-zip-submit')?.addEventListener('click', () => submit().catch((error) => setNotice(error.message, 'error')));
})();
