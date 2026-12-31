(() => {
  const $ = (selector) => document.querySelector(selector);
  const modal = $('#bulk-products-modal');
  if (!modal) return;
  let rows = [];
  let mode = 'add';
  let previewPage = 0;
  const previewPageSize = 100;

  const aliases = {
    name: ['nombre', 'nombre producto', 'name', 'producto', 'product'],
    sku: ['referencia sku', 'referencia', 'sku', 'codigo', 'código'],
    brand: ['marca', 'brand'],
    cost: ['costo', 'cost', 'precio costo', 'precio_costo', 'precio entrada', 'precio de entrada'],
    price: ['precio contado', 'precio de contado', 'precio', 'price'],
    creditPrice: ['precio a credito', 'precio credito', 'precio de credito', 'precio crédito'],
    subcategory: ['subcategoria', 'subcategoría', 'subcatalogo', 'subcatálogo', 'subcategorias', 'subcategorías'],
    discountPrice: ['precio con descuento', 'precio descuento', 'precio con descuento opcional', 'discount price'],
    category: ['categoria', 'categoría', 'categorias', 'categorías', 'category'],
    description: ['descripcion', 'descripción', 'descripcion max 500 characters', 'description', 'detalle'],
    variationName1: ['nombre variacion 1', 'nombre variación 1', 'nombre variacion 1 opcional'],
    variationOption1: ['opcion variacion 1', 'opción variación 1', 'opcion variacion 1 opcional'],
    variationName2: ['nombre variacion 2', 'nombre variación 2', 'nombre variacion 2 opcional'],
    variationOption2: ['opcion variacion 2', 'opción variación 2', 'opcion variacion 2 opcional'],
    variationPrice: ['opcion precio variacion', 'opción precio variación', 'precio variacion', 'precio variación'],
    active: ['activo', 'active', 'estado'],
    image: ['imagen', 'image', 'foto', 'url imagen', 'url_imagen'],
    images: ['imagenes', 'imágenes', 'images', 'fotos', 'urls'],
    credit: ['credito', 'crédito', 'ofrecer credito', 'offer credit'],
  };

  function normalize(value) {
    return String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ _-]+/g, ' ');
  }

  const canonicalCatalogs = [
    'Celulares','IPhone','Celulares Exhibición','Crédito Android','Tecnología para tu negocio','Ejercicio y salud','Almacenamiento','Accesorios Computador','Bebés','Mascotas','Gafas','Iluminación y decoración','Energía solar','Juguetes','Accesorios Motos/Carros','Proyectores','Portátiles y Monitores','Patinetas Eléctricas','Maquinaria','Juegos y Pasatiempos','Impresoras','Consolas y Videojuegos','Accesorios Celular','Audio y Micrófonos','Belleza y Cuidado Personal','Cámara de Seguridad','Cámara y Trípodes','Cargadores y Power Bank','Cocina','Tablets','Hogar','Smartwatch','Drones','Tu TV','Motos Eléctricas','Audífonos','Sonido','Navidad',
  ];
  const catalogAliases = new Map([['iphone a credito', 'IPhone']]);
  const catalogKey = (value) => normalize(value).replace(/[^a-z0-9]/g, '');
  function canonicalCatalogName(value) {
    const key = catalogKey(value);
    const alias = [...catalogAliases].find(([name]) => catalogKey(name) === key)?.[1];
    return alias || canonicalCatalogs.find((name) => catalogKey(name) === key) || String(value || '').trim();
  }

  function pick(record, names) {
    const keys = Object.keys(record);
    const normalizedNames = [...names].map(normalize).sort((a, b) => b.length - a.length);
    const exact = keys.find((candidate) => normalizedNames.includes(normalize(candidate)));
    if (exact) return record[exact];
    const partial = keys.find((candidate) => {
      const header = normalize(candidate);
      return normalizedNames.some((name) => header.startsWith(`${name} `) || header.startsWith(`${name}(`));
    });
    return partial ? record[partial] : '';
  }

  function number(value, fallback = 0) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
    let text = String(value ?? '').trim().replace(/[^0-9,.-]/g, '');
    if (!text) return fallback;
    const comma = text.lastIndexOf(',');
    const dot = text.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) {
      const decimal = comma > dot ? ',' : '.';
      text = text.replace(decimal === ',' ? /\./g : /,/g, '').replace(decimal, '.');
    } else if (comma >= 0) {
      const decimals = text.length - comma - 1;
      text = decimals === 3 ? text.replace(/,/g, '') : text.replace(',', '.');
    } else if (dot >= 0) {
      const parts = text.split('.');
      text = parts.length > 2 || parts[parts.length - 1].length === 3 ? parts.join('') : text;
    }
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function toProduct(record) {
    const name = String(pick(record, aliases.name) || '').trim();
    const sku = String(pick(record, aliases.sku) || '').trim();
    const rawCategory = String(pick(record, aliases.category) || '').trim();
    const categoryPaths = rawCategory.split(/,\s*(?=[^,]*>)/).map((path) => {
      const [parent, subcategory = ''] = path.split(/\s*>\s*/, 2);
      return { parent: parent.trim(), subcategory: subcategory.trim() };
    });
    const category = canonicalCatalogName(categoryPaths.find((path) => path.parent)?.parent || rawCategory);
    const categoryBrands = [...new Set(categoryPaths.map((path) => path.subcategory).filter(Boolean))];
    const explicitBrand = String(pick(record, aliases.brand) || '').trim();
    const explicitSubcategory = String(pick(record, aliases.subcategory) || '').trim();
    const subcategory = explicitSubcategory || categoryBrands[0] || explicitBrand;
    const matchedBrands = categoryBrands.filter((brand) => normalize(name).includes(normalize(brand)));
    const inferredBrand = categoryBrands.length === 1 ? categoryBrands[0] : matchedBrands.length === 1 ? matchedBrands[0] : '';
    const brand = explicitBrand || inferredBrand;
    const image = String(pick(record, aliases.image) || '').trim();
    const imageList = String(pick(record, aliases.images) || '').split(/[|;\n]/).map((item) => item.trim()).filter(Boolean);
    const images = [...new Set([image, ...imageList])].slice(0, 8);
    const costValue = number(pick(record, aliases.cost));
    const price = number(pick(record, aliases.price));
    const creditPrice = number(pick(record, aliases.creditPrice));
    const creditInstallments = Object.entries(record).flatMap(([header, value]) => {
      const match = normalize(header).match(/^(\\d+)\\s*cuotas?$/);
      const amount = number(value);
      return match && amount > 0 ? [{ count: Number(match[1]), amount }] : [];
    }).filter((item) => item.count >= 1 && item.count <= 60).slice(0, 24);
    const discountPrice = number(pick(record, aliases.discountPrice));
    const cost = costValue > 0 ? costValue : (price > 0 ? price : null);
    const costSource = costValue > 0 ? 'Costo' : (price > 0 ? 'Precio' : '—');
    const activeValue = String(pick(record, aliases.active) ?? '').trim().toLowerCase();
    const active = activeValue === '' || !['no', 'false', '0', 'inactivo', 'inactive'].includes(activeValue);
    const variations = [
      { name: String(pick(record, aliases.variationName1) || '').trim(), option: String(pick(record, aliases.variationOption1) || '').trim() },
      { name: String(pick(record, aliases.variationName2) || '').trim(), option: String(pick(record, aliases.variationOption2) || '').trim() },
    ].filter((item) => item.name || item.option);
    const variationPrice = number(pick(record, aliases.variationPrice));
    const credit = String(pick(record, aliases.credit)).toLowerCase();
    const description = String(pick(record, aliases.description) || '').trim().slice(0, 500);
    return {
      sourceRow: Number(record.__sourceRow) || 0,
      name, sku, brand,
      cost, costSource, price, creditPrice, creditInstallments, subcategory, discountPrice, active, category, description,
      hasCost: costValue > 0,
      hasPrice: price > 0,
      hasCreditPrice: creditPrice > 0,
      hasCreditInstallments: creditInstallments.length > 0,
      hasSubcategory: Boolean(subcategory),
      hasDiscountPrice: discountPrice > 0,
      hasName: Boolean(name), hasCategory: Boolean(rawCategory), hasDescription: Boolean(description), hasBrand: Boolean(explicitBrand), hasActive: activeValue !== '',
      variations, variationPrice, image: images[0] || '', images,
      offerCredit: !['no', 'no ofrecer', 'false', '0'].includes(credit),
    };
  }

  function csvRows(text) {
    const lines = [];
    let row = [], value = '', quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i], next = text[i + 1];
      if (char === '"' && quoted && next === '"') { value += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { row.push(value); value = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && next === '\n') i += 1;
        row.push(value); if (row.some((item) => item.trim())) lines.push(row);
        row = []; value = '';
      } else value += char;
    }
    row.push(value); if (row.some((item) => item.trim())) lines.push(row);
    const headers = lines.shift() || [];
    return lines.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ''])));
  }

  async function readFile(file) {
    if (window.XLSX) {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const first = workbook.Sheets[workbook.SheetNames[0]];
      const matrix = XLSX.utils.sheet_to_json(first, { header: 1, defval: '', raw: true, blankrows: true });
      const knownNames = aliases.name.map(normalize);
      const headerIndex = matrix.findIndex((line) => line.some((cell) => knownNames.includes(normalize(cell))));
      if (headerIndex < 0) throw new Error('No encontré la columna NOMBRE PRODUCTO en la primera hoja. Revisa los encabezados del Excel.');
      const headers = matrix[headerIndex].map((header) => String(header ?? '').trim());
      return matrix.slice(headerIndex + 1).map((values, offset) => {
        const record = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
        record.__sourceRow = headerIndex + offset + 2;
        return record;
      });
    }
    return csvRows(await file.text());
  }

  function message(text, kind = '') {
    const node = $('#bulk-products-notice');
    node.textContent = text; node.className = `notice ${kind}`; node.hidden = !text;
  }

  function validRow(item) {
    if (mode === 'update') return Boolean(item.sku) && (item.hasName || item.hasCategory || item.hasDescription || item.hasBrand || item.hasSubcategory || item.hasCost || item.hasPrice || item.hasCreditPrice || item.hasCreditInstallments || item.hasActive);
    return Boolean(item.name && item.category && (item.cost > 0 || item.price > 0 || item.discountPrice > 0));
  }

  function render() {
    const preview = $('#bulk-products-preview');
    const valid = rows.filter(validRow);
    const invalid = rows.length - valid.length;
    const pageCount = Math.max(1, Math.ceil(rows.length / previewPageSize));
    previewPage = Math.min(previewPage, pageCount - 1);
    const start = previewPage * previewPageSize;
    const visibleRows = rows.slice(start, start + previewPageSize);
    $('#bulk-products-summary').textContent = rows.length
      ? `${rows.length} filas con datos: ${valid.length} listas para ${mode === 'update' ? 'actualizar' : 'importar'} y ${invalid} para revisar. Mostrando ${start + 1}–${Math.min(start + previewPageSize, rows.length)}.`
      : 'Aún no has seleccionado un archivo.';
    preview.innerHTML = visibleRows.map((item, index) => {
      const ok = validRow(item);
      const reason = ok ? (mode === 'update' ? 'Se buscará por SKU; las imágenes se conservan' : 'Lista para agregar')
        : (mode === 'update' ? (!item.sku ? 'Falta SKU' : 'No hay datos para actualizar') : (!item.name ? 'Falta nombre' : !item.category ? 'Falta categoría' : 'Precio inválido'));
      const rowNumber = item.sourceRow || start + index + 2;
      return `<tr><td>${rowNumber}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.category)}</td><td>${item.cost ? item.cost.toLocaleString('es-CO') + ' (' + item.costSource + ')' : '—'}</td><td class="${ok ? '' : 'danger-text'}">${reason}</td></tr>`;
    }).join('');
    $('#bulk-products-preview-wrap').hidden = !rows.length;
    let pager = $('#bulk-products-pager');
    if (!pager) {
      pager = document.createElement('div');
      pager.id = 'bulk-products-pager';
      pager.className = 'form-actions';
      $('#bulk-products-preview-wrap').append(pager);
    }
    pager.innerHTML = `<span class="subtle">Página ${previewPage + 1} de ${pageCount}</span><button type="button" class="button secondary" data-page="prev" ${previewPage === 0 ? 'disabled' : ''}>Anterior</button><button type="button" class="button secondary" data-page="next" ${previewPage >= pageCount - 1 ? 'disabled' : ''}>Siguiente</button>`;
    pager.querySelector('[data-page="prev"]').onclick = () => { previewPage -= 1; render(); };
    pager.querySelector('[data-page="next"]').onclick = () => { previewPage += 1; render(); };
    const submit = $('#bulk-products-submit');
    submit.disabled = valid.length === 0;
    submit.textContent = mode === 'update' ? 'Actualizar por SKU' : 'Importar productos';
  }
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  function close() {
    modal.hidden = true; document.body.classList.remove('modal-open');
    rows = []; previewPage = 0; $('#bulk-products-file').value = ''; message(''); render();
  }

  function setMode(next) {
    mode = next;
    const updating = mode === 'update';
    $('#bulk-mode-add').setAttribute('aria-pressed', String(!updating));
    $('#bulk-mode-update').setAttribute('aria-pressed', String(updating));
    $('#bulk-products-title').textContent = updating ? 'Actualizar productos existentes' : 'Importar productos nuevos';
    $('#bulk-products-help').innerHTML = updating
      ? 'Sube Excel o CSV con <code>REFERENCIA - SKU</code>. Puedes actualizar los precios del archivo tal cual o aplicar la plantilla automáticamente. También admite <code>SUBCATEGORIA/MARCA</code>, <code>ACTIVO</code> y columnas como <code>8 CUOTAS</code> o <code>12 CUOTAS</code> para celulares. Las imágenes y sus vínculos se conservan; los SKU que no existan se omiten.'
      : 'Sube un Excel (.xlsx) o CSV. Columnas admitidas: <code>NOMBRE PRODUCTO, REFERENCIA - SKU, DESCRIPCION, PRECIO CONTADO, PRECIO A CREDITO, PRECIO CON DESCUENTO, CATEGORIAS, SUBCATEGORIA, MARCA, COSTO, ACTIVO</code> y cuotas. Los SKU existentes se omiten y los productos nuevos se agregan.';
    const options = $('#bulk-update-options');
    if (options) options.hidden = !updating;
    render();
  }

  $('#bulk-mode-add').addEventListener('click', () => setMode('add'));
  $('#bulk-mode-update').addEventListener('click', () => setMode('update'));
  $('#bulk-products-open').addEventListener('click', () => { setMode('add'); modal.hidden = false; document.body.classList.add('modal-open'); });
  $('#bulk-products-update-open').addEventListener('click', () => { setMode('update'); modal.hidden = false; document.body.classList.add('modal-open'); });
  $('#bulk-products-close').addEventListener('click', close);
  $('#bulk-products-cancel').addEventListener('click', close);
  $('#bulk-products-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('El archivo no puede superar 2 MB.');
      const records = await readFile(file);
      const nonEmptyRecords = records.filter((record) => Object.values(record || {}).some((value) => String(value ?? '').trim() !== ''));
      previewPage = 0;
      rows = nonEmptyRecords.map(toProduct);
      const skipped = records.length - nonEmptyRecords.length;
      if (skipped) message(`Se omitieron ${skipped} filas vacías.`);
      render();
    } catch (error) {
      rows = []; render(); message(error.message || 'No se pudo leer el archivo.', 'error');
    }
  });

  $('#bulk-products-download-template')?.addEventListener('click', () => {
    if (!window.XLSX) { message('No se cargó el generador de Excel. Recarga el panel e inténtalo otra vez.', 'error'); return; }
    const headers = ['NOMBRE PRODUCTO','REFERENCIA - SKU','DESCRIPCION','PRECIO CONTADO','PRECIO A CREDITO','PRECIO CON DESCUENTO','CATEGORIAS','SUBCATEGORIA','MARCA','COSTO','ACTIVO','6 CUOTAS','8 CUOTAS','12 CUOTAS','16 CUOTAS','24 CUOTAS','32 CUOTAS','36 CUOTAS','48 CUOTAS'];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([headers]);
    sheet['!cols'] = headers.map((header) => ({ wch: Math.max(15, header.length + 2) }));
    XLSX.utils.book_append_sheet(workbook, sheet, 'Productos');
    XLSX.writeFile(workbook, 'plantilla-integracion-productos.xlsx');
  });

  $('#bulk-products-submit').addEventListener('click', async () => {
    const products = rows.filter(validRow);
    const button = $('#bulk-products-submit');
    const updating = mode === 'update';
    button.disabled = true; button.textContent = updating ? 'Actualizando…' : 'Importando…';
    message(updating ? 'Buscando los SKU y actualizando los datos. Las imágenes se conservarán…' : 'Guardando productos, espera un momento…');
    try {
      const sessionResponse = await fetch('/api/admin/session', { credentials: 'same-origin' });
      const session = await sessionResponse.json();
      if (!session.authenticated || !session.csrf) throw new Error('La sesión expiró. Vuelve a entrar al panel.');
      let processed = 0, failed = 0, skipped = 0, skippedBySku = 0, skippedByNameCategory = 0, unmatched = 0, unchanged = 0;
      const failureDetails = [];
      const maxBytes = 700_000;
      const maxProductsPerBatch = 100;
      const batches = [];
      let batch = [];
      const byteLength = (items) => new TextEncoder().encode(JSON.stringify({ csrf: session.csrf, products: items })).length;
      for (const product of products) {
        const candidate = [...batch, product];
        if (batch.length && (candidate.length > maxProductsPerBatch || byteLength(candidate) > maxBytes)) {
          batches.push(batch); batch = [product];
        } else batch = candidate;
        if (byteLength(batch) > maxBytes) throw new Error(`El producto "${product.name || product.sku}" es demasiado grande para una solicitud.`);
      }
      if (batch.length) batches.push(batch);
      for (let index = 0; index < batches.length; index += 1) {
        const currentBatch = batches[index], currentNumber = index + 1;
        button.textContent = `${updating ? 'Actualizando' : 'Importando'} ${currentNumber}/${batches.length}…`;
        message(`${updating ? 'Actualizando' : 'Guardando'} lote ${currentNumber} de ${batches.length}…`);
        const response = await fetch(updating ? '/api/admin/products/update-bulk' : '/api/admin/products/bulk', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ csrf: session.csrf, products: currentBatch, finalBatch: index === batches.length - 1, applyPricingTemplate: !updating || Boolean($('#bulk-update-auto-pricing')?.checked), applySubcategories: Boolean($('#bulk-update-subcategories')?.checked) }),
        });
        const rawResponse = await response.text();
        let data = {};
        try { data = rawResponse ? JSON.parse(rawResponse) : {}; } catch { data = {}; }
        if (!response.ok) {
          const detail = data.error || data.detail || rawResponse.slice(0, 500) || response.statusText || 'sin detalle del servidor';
          throw new Error(`Lote ${currentNumber}/${batches.length}: HTTP ${response.status} — ${detail}`);
        }
        processed += Number(updating ? data.updated : data.processed) || 0;
        failed += Number(data.failed) || 0;
        if (updating) { unmatched += Number(data.unmatched) || 0; unchanged += Number(data.unchanged) || 0; }
        else { skipped += Number(data.skipped) || 0; skippedBySku += Number(data.skippedBySku) || 0; skippedByNameCategory += Number(data.skippedByNameCategory) || 0; }
        for (const result of (data.results || []).filter((item) => !item.ok).slice(0, 6 - failureDetails.length)) {
          const product = currentBatch.find((entry) => entry.sourceRow === Number(result.row));
          failureDetails.push(`Lote ${currentNumber}, fila ${result.row}${product?.name ? ` (${product.name})` : ''}: ${result.error || 'Error desconocido'}`);
        }
      }
      const resultText = updating
        ? `Actualizados: ${processed}. SKU no encontrados: ${unmatched}. Sin cambios: ${unchanged}. Errores: ${failed}.${failureDetails.length ? ` Detalles: ${failureDetails.join(' | ')}` : ''} Las imágenes se conservaron.`
        : (failed
          ? `Nuevos: ${processed}. Omitidos por duplicados: ${skipped} (${skippedBySku} por SKU, ${skippedByNameCategory} por nombre y categoría). Filas con error: ${failed}.${failureDetails.length ? ` Detalles: ${failureDetails.join(' | ')}` : ''}`
          : `Se agregaron ${processed} productos nuevos. Se omitieron ${skipped} duplicados (${skippedBySku} por SKU y ${skippedByNameCategory} por nombre y categoría).`);
      message(resultText, failed ? 'error' : 'success');
      button.textContent = updating ? 'Actualizar por SKU' : 'Importar productos';
      // Keep the administrator in the current panel and refresh only the product table.
      if (typeof window.loadProducts === 'function') {
        try { await window.loadProducts(); } catch (refreshError) { console.warn('Could not refresh admin product list:', refreshError); }
      }
      button.disabled = true;
      button.textContent = updating ? 'Actualización terminada' : 'Importación terminada';
    } catch (error) {
      message(error.message || 'No se pudo completar el proceso.', 'error');
      button.disabled = false; button.textContent = updating ? 'Actualizar por SKU' : 'Importar productos';
    }
  });
})();
