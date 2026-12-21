(function (global) {
  'use strict';

  var MAX_INPUT_BYTES = 1024 * 1024; // 1 MB
  var ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  var BUCKET = 'zsa-media';

  var PRESETS = {
    avatar: { maxWidth: 300, maxHeight: 300, quality: 0.80, preservePng: false },
    partner: { maxWidth: 400, maxHeight: 400, quality: 0.82, preservePng: true },
    banner: { maxWidth: 1200, maxHeight: 1200, quality: 0.78, preservePng: false },
  };

  function formatBytes(bytes) {
    if (!bytes) return '0 KB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Could not read the selected image file.'));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) { resolve(blob); }, mime, quality);
    });
  }

  /**
   * Compress and resize an image client-side via HTML5 Canvas.
   * Returns { blob, previewUrl, originalBytes, compressedBytes, savedPct, mime, ext, width, height, summary }.
   */
  async function compressImage(file, presetName) {
    if (!file) throw new Error('Please choose an image file.');
    if (ALLOWED_TYPES.indexOf(file.type) === -1) {
      throw new Error('Only JPEG, PNG, and WebP images are supported.');
    }
    if (file.size > MAX_INPUT_BYTES) {
      throw new Error('Please select an image under 1 MB.');
    }

    var preset = PRESETS[presetName] || PRESETS.banner;
    var img = await loadImage(file);
    var srcW = img.naturalWidth || img.width;
    var srcH = img.naturalHeight || img.height;
    var ratio = Math.min(1, preset.maxWidth / srcW, preset.maxHeight / srcH);
    var dstW = Math.max(1, Math.round(srcW * ratio));
    var dstH = Math.max(1, Math.round(srcH * ratio));

    var canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, dstW, dstH);

    // Prefer WebP (supports transparency for PNG logos too); fall back to JPEG or PNG.
    var targetMime = 'image/webp';
    var blob = await canvasToBlob(canvas, targetMime, preset.quality);
    if (!blob || blob.type !== 'image/webp') {
      targetMime = preset.preservePng && file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      blob = await canvasToBlob(canvas, targetMime, preset.quality);
    }
    if (!blob) throw new Error('Image compression failed in this browser.');

    var ext = targetMime === 'image/webp' ? 'webp' : targetMime === 'image/png' ? 'png' : 'jpg';
    var originalBytes = file.size;
    var compressedBytes = blob.size;
    var savedPct = originalBytes > 0
      ? Math.max(0, Math.round((1 - compressedBytes / originalBytes) * 100))
      : 0;

    return {
      blob: blob,
      previewUrl: URL.createObjectURL(blob),
      originalBytes: originalBytes,
      compressedBytes: compressedBytes,
      savedPct: savedPct,
      mime: targetMime,
      ext: ext,
      width: dstW,
      height: dstH,
      summary: 'Original: ' + formatBytes(originalBytes) + ' → Optimized: ' + formatBytes(compressedBytes) + ' (' + savedPct + '% smaller)',
    };
  }

  /**
   * Upload a compressed image blob to Supabase Storage bucket `zsa-media`.
   * Path examples:
   *   avatars/<user_id>/avatar.webp
   *   partners/<slug>-<ts>.webp
   *   programs/<slug>-<ts>.webp
   */
  async function uploadToStorage(supabaseClient, storagePath, result) {
    if (!supabaseClient || !supabaseClient.storage) {
      throw new Error('Supabase Storage client is unavailable.');
    }
    var res = await supabaseClient.storage.from(BUCKET).upload(storagePath, result.blob, {
      contentType: result.mime,
      cacheControl: '31536000',
      upsert: true,
    });
    if (res.error) throw res.error;
    var pub = supabaseClient.storage.from(BUCKET).getPublicUrl(storagePath);
    if (!pub || !pub.data || !pub.data.publicUrl) {
      throw new Error('Upload succeeded, but public URL could not be resolved.');
    }
    return pub.data.publicUrl;
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.imageUpload = {
    MAX_INPUT_BYTES: MAX_INPUT_BYTES,
    BUCKET: BUCKET,
    PRESETS: PRESETS,
    compressImage: compressImage,
    uploadToStorage: uploadToStorage,
    formatBytes: formatBytes,
  };
})(typeof window !== 'undefined' ? window : globalThis);
