/* Lee metadatos del ZIP sin cargar el archivo completo. Cada imagen se descomprime
   solo cuando se va a subir, una por una, para reducir el uso de memoria. */
(function () {
  'use strict';

  const IMAGE_TYPES = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg', pjpg: 'image/jpeg', pjpeg: 'image/jpeg',
    png: 'image/png', apng: 'image/apng',
    webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
    bmp: 'image/bmp', dib: 'image/bmp',
    tif: 'image/tiff', tiff: 'image/tiff',
    heic: 'image/heic', heif: 'image/heif',
    svg: 'image/svg+xml', svgz: 'image/svg+xml', jxl: 'image/jxl', ico: 'image/x-icon',
    jp2: 'image/jp2', j2k: 'image/j2k', jpf: 'image/jpx', psd: 'image/vnd.adobe.photoshop',
    tga: 'image/x-tga',
  };
  const MAX_ZIP_BYTES = 4 * 1024 * 1024 * 1024;
  const MAX_ENTRIES = 10000;
  const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024;
  const EOCD_SIGNATURE = 0x06054b50;
  const CENTRAL_SIGNATURE = 0x02014b50;
  const LOCAL_SIGNATURE = 0x04034b50;

  function isZip(file) {
    return /\.zip$/i.test(file?.name || '') || /zip/i.test(file?.type || '');
  }

  function baseName(path) {
    return String(path).split('/').pop().split('\\').pop();
  }

  function parentFolder(path) {
    const parts = String(path).replace(/\\/g, '/').split('/').filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 2] : '';
  }

  function findEndOfCentralDirectory(view) {
    const min = Math.max(0, view.byteLength - 22 - 0xffff);
    for (let offset = view.byteLength - 22; offset >= min; offset -= 1) {
      if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
    }
    throw new Error('El archivo no parece un ZIP válido.');
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('Tu navegador no puede descomprimir ZIP. Actualízalo o sube las imágenes sueltas.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function readEntry(zipFile, entry) {
    const localHeader = await zipFile.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer();
    if (localHeader.byteLength < 30) throw new Error('No se pudo leer el encabezado de ' + entry.name + '.');
    const localView = new DataView(localHeader);
    if (localView.getUint32(0, true) !== LOCAL_SIGNATURE) {
      throw new Error('El ZIP tiene un encabezado inválido en ' + entry.name + '.');
    }
    const localNameLength = localView.getUint16(26, true);
    const localExtraLength = localView.getUint16(28, true);
    const dataStart = entry.localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > zipFile.size) throw new Error('La imagen ' + entry.name + ' está incompleta dentro del ZIP.');

    const compressed = new Uint8Array(await zipFile.slice(dataStart, dataEnd).arrayBuffer());
    let data;
    if (entry.method === 0) data = compressed;
    else if (entry.method === 8) data = await inflateRaw(compressed);
    else throw new Error('El formato de compresión de ' + entry.name + ' no es compatible.');
    if (data.byteLength !== entry.uncompressedSize) {
      throw new Error('La imagen ' + entry.name + ' está dañada o incompleta.');
    }
    return new File([data], entry.name, { type: entry.type, lastModified: zipFile.lastModified || Date.now() });
  }

  async function extractImages(file) {
    if (!isZip(file)) throw new Error('Selecciona un archivo .zip.');
    if (file.size > MAX_ZIP_BYTES) {
      throw new Error('El ZIP supera 4 GiB. Divide las carpetas en varios archivos ZIP.');
    }

    const tailStart = Math.max(0, file.size - 22 - 0xffff);
    const tailBuffer = await file.slice(tailStart).arrayBuffer();
    const tailView = new DataView(tailBuffer);
    const eocd = findEndOfCentralDirectory(tailView);
    if (tailView.getUint16(eocd + 4, true) !== 0 || tailView.getUint16(eocd + 6, true) !== 0) {
      throw new Error('El ZIP está dividido en varias partes. Crea un solo archivo ZIP.');
    }

    const totalEntries = tailView.getUint16(eocd + 10, true);
    const centralSize = tailView.getUint32(eocd + 12, true);
    const centralOffset = tailView.getUint32(eocd + 16, true);
    if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw new Error('El ZIP usa ZIP64, que este importador no admite todavía.');
    }
    if (totalEntries > MAX_ENTRIES) {
      throw new Error('El ZIP contiene más de ' + MAX_ENTRIES + ' archivos. Divide el lote en varios ZIP.');
    }
    if (centralOffset + centralSize > file.size) throw new Error('La tabla de archivos del ZIP está dañada.');

    const directoryBuffer = await file.slice(centralOffset, centralOffset + centralSize).arrayBuffer();
    const directoryView = new DataView(directoryBuffer);
    const decoder = new TextDecoder('utf-8');
    const images = [];
    const stats = {
      supportedImageEntries: 0,
      skippedUnsupported: 0,
      skippedPerImageLimit: 0,
      skippedTotalLimit: 0,
      skippedCompression: 0,
      encrypted: 0,
      foldersWithImages: new Set(),
    };
    let totalBytes = 0;
    let offset = 0;

    for (let index = 0; index < totalEntries; index += 1) {
      if (offset + 46 > directoryBuffer.byteLength || directoryView.getUint32(offset, true) !== CENTRAL_SIGNATURE) {
        throw new Error('No se pudo leer completa la lista de archivos del ZIP.');
      }
      const flags = directoryView.getUint16(offset + 8, true);
      const method = directoryView.getUint16(offset + 10, true);
      const crc32 = directoryView.getUint32(offset + 16, true);
      const compressedSize = directoryView.getUint32(offset + 20, true);
      const uncompressedSize = directoryView.getUint32(offset + 24, true);
      const nameLength = directoryView.getUint16(offset + 28, true);
      const extraLength = directoryView.getUint16(offset + 30, true);
      const commentLength = directoryView.getUint16(offset + 32, true);
      const localOffset = directoryView.getUint32(offset + 42, true);
      const name = decoder.decode(new Uint8Array(directoryBuffer, offset + 46, nameLength));
      offset += 46 + nameLength + extraLength + commentLength;

      const path = name.replace(/\\/g, '/');
      if (!path || path.endsWith('/') || /(^|\/)__MACOSX\//.test(path) || /(^|\/)\./.test(path)) continue;
      if (flags & 1) { stats.encrypted += 1; continue; }

      const extension = path.includes('.') ? path.split('.').pop().toLowerCase() : '';
      const type = IMAGE_TYPES[extension];
      if (!type) { stats.skippedUnsupported += 1; continue; }
      stats.supportedImageEntries += 1;
      stats.foldersWithImages.add(path.split('/').slice(0, -1).join('/'));

      if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
        stats.skippedCompression += 1;
        continue;
      }
      if (uncompressedSize > MAX_IMAGE_BYTES) { stats.skippedPerImageLimit += 1; continue; }
      if (totalBytes + uncompressedSize > MAX_TOTAL_BYTES) { stats.skippedTotalLimit += 1; continue; }
      if (method !== 0 && method !== 8) { stats.skippedCompression += 1; continue; }
      if (compressedSize === 0 || localOffset + 30 > file.size) { stats.skippedCompression += 1; continue; }

      const entry = {
        name: baseName(path),
        type,
        size: uncompressedSize,
        crc32,
        folderCode: parentFolder(path),
        archivePath: path,
        method,
        compressedSize,
        uncompressedSize,
        localOffset,
      };
      entry.read = () => readEntry(file, entry);
      images.push(entry);
      totalBytes += uncompressedSize;
    }

    if (!images.length && stats.encrypted) {
      throw new Error('El ZIP está protegido con contraseña. Quítale la contraseña e inténtalo de nuevo.');
    }
    images.stats = {
      ...stats,
      foldersWithImages: stats.foldersWithImages.size,
      totalBytes,
      maxTotalBytes: MAX_TOTAL_BYTES,
      maxImageBytes: MAX_IMAGE_BYTES,
      maxZipBytes: MAX_ZIP_BYTES,
    };
    return images;
  }

  window.AlxZip = { extractImages, isZip };
})();
