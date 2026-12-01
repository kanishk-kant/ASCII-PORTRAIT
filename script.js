// Living ASCII Portrait: photo in, character portrait out. All in the browser, no server.
(function () {
  var $ = function (s) { return document.querySelector(s); };
  // Build a tonal ramp from the actual font installed in the browser. Sorting
  // characters by measured ink coverage makes light-to-dark mapping consistent
  // instead of relying on a hand-ordered set of glyphs.
  function makeRamp() {
    var candidates = Array.from(" .,:;!|/\\-_=+~^*()[]{}ilIjtrfuvxzcnXYJCLQ0OZmwqpdbkhao#MW&8%B@$");
    var sample = document.createElement("canvas");
    sample.width = sample.height = 72;
    var sg = sample.getContext("2d", { willReadFrequently: true });
    sg.font = "700 56px ui-monospace, Menlo, Consolas, monospace";
    sg.textAlign = "center";
    sg.textBaseline = "middle";
    var measured = candidates.map(function (ch) {
      sg.clearRect(0, 0, 72, 72);
      sg.fillStyle = "#fff";
      sg.fillText(ch, 36, 36);
      var pixels = sg.getImageData(0, 0, 72, 72).data;
      var ink = 0;
      for (var i = 3; i < pixels.length; i += 4) ink += pixels[i];
      return { ch: ch, ink: ink };
    });
    measured.sort(function (a, b) { return a.ink - b.ink; });
    return measured.map(function (item) { return item.ch; }).join("");
  }
  var RAMP = makeRamp(); // light ink to heavy ink, calibrated for this browser's font
  var MAXLV = RAMP.length - 1;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var img = null, url = null, caption = "", pw = 0;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- choosing a photo ---------- */
  var generating = false;
  var fileSelectionId = 0;
  var heicConverterPromise = null;

  function setStatus(message, state) {
    var status = $("#err");
    status.textContent = message || "";
    status.setAttribute("data-state", state || "");
  }
  function resetMakeButton() {
    generating = false;
    $("#go").disabled = !img;
    $("#go").textContent = "Make portrait";
  }
  function fileExtension(file) {
    var name = String(file && file.name || "").toLowerCase();
    var match = name.match(/\.([a-z0-9]+)$/);
    return match ? match[1] : "";
  }
  function isHeicFile(file) {
    var type = String(file && file.type || "").toLowerCase();
    var ext = fileExtension(file);
    return type.indexOf("image/heic") === 0 || type.indexOf("image/heif") === 0 ||
      /^(heic|heif|heics|heifs)$/.test(ext);
  }
  function isTiffFile(file) {
    var type = String(file && file.type || "").toLowerCase();
    var ext = fileExtension(file);
    return type === "image/tiff" || /^(tif|tiff)$/.test(ext);
  }
  function isRecognizedImageFile(file) {
    if (file && String(file.type || "").toLowerCase().indexOf("image/") === 0) return true;
    return /^(jpe?g|jpe|jfif|png|webp|gif|bmp|tiff?|avif|heic|heif|heics|heifs|svg)$/.test(fileExtension(file));
  }
  function decodeImage(sourceUrl) {
    return new Promise(function (resolve, reject) {
      var element = new Image();
      element.onload = function () {
        if (element.naturalWidth && element.naturalHeight) resolve(element);
        else reject(new Error("The selected image has no readable dimensions."));
      };
      element.onerror = function () { reject(new Error("The browser could not decode this image.")); };
      element.src = sourceUrl;
    });
  }
  function loadHeicConverter() {
    if (window.HeicTo) return Promise.resolve(window.HeicTo);
    if (heicConverterPromise) return heicConverterPromise;
    heicConverterPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js";
      script.async = true;
      script.onload = function () {
        if (window.HeicTo) resolve(window.HeicTo);
        else reject(new Error("The HEIC conversion library loaded but was not available."));
      };
      script.onerror = function () {
        heicConverterPromise = null;
        reject(new Error("The HEIC converter could not be downloaded. Check your internet connection and try again."));
      };
      document.head.appendChild(script);
    });
    return heicConverterPromise;
  }
  async function convertHeicToJpeg(file) {
    var converter = await loadHeicConverter();
    // Convert locally in the browser. The original photo is not uploaded.
    return await converter({ blob: file, type: "image/jpeg", quality: 0.94 });
  }

  var tiffConverterPromise = null;
  function loadTiffConverter() {
    if (window.UTIF) return Promise.resolve(window.UTIF);
    if (tiffConverterPromise) return tiffConverterPromise;
    tiffConverterPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.min.js";
      script.async = true;
      script.onload = function () {
        if (window.UTIF) resolve(window.UTIF);
        else reject(new Error("The TIFF conversion library loaded but was not available."));
      };
      script.onerror = function () {
        tiffConverterPromise = null;
        reject(new Error("The TIFF converter could not be downloaded. Check your internet connection."));
      };
      document.head.appendChild(script);
    });
    return tiffConverterPromise;
  }
  async function convertTiffToPng(blob) {
    var UTIF = await loadTiffConverter();
    var buffer = await blob.arrayBuffer();
    var pages = UTIF.decode(buffer);
    if (!pages || !pages.length) throw new Error("No image page was found in this TIFF file.");
    UTIF.decodeImage(buffer, pages[0]);
    var page = pages[0], rgba = UTIF.toRGBA8(page);
    var canvas = document.createElement("canvas");
    canvas.width = page.width; canvas.height = page.height;
    var context = canvas.getContext("2d");
    var imageData = context.createImageData(page.width, page.height);
    imageData.data.set(rgba);
    context.putImageData(imageData, 0, 0);
    return await new Promise(function (resolve, reject) {
      canvas.toBlob(function (png) {
        if (png) resolve(png);
        else reject(new Error("The TIFF image could not be converted to PNG."));
      }, "image/png");
    });
  }

  $("#file").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    var selection = ++fileSelectionId;
    img = null;
    $("#go").disabled = true;
    $("#go").textContent = "Make portrait";
    $("#thumb").hidden = true;
    setStatus("", "");
    if (url) { URL.revokeObjectURL(url); url = null; }
    if (!f) return;

    if (!isRecognizedImageFile(f)) {
      setStatus("Please choose a supported image file (JPEG, PNG, WebP, AVIF, GIF, BMP, TIFF, HEIC/HEIF or SVG).", "error");
      this.value = "";
      return;
    }

    var originalUrl = URL.createObjectURL(f);
    url = originalUrl;
    $("#go").textContent = "Loading photo…";
    setStatus("Reading your photo…", "loading");

    try {
      var loadedImage;
      try {
        // Use native decoding first. JPG/JPEG, PNG, WebP and supported formats
        // go straight through without loading the HEIC conversion library.
        loadedImage = await decodeImage(originalUrl);
      } catch (nativeError) {
        if (!isHeicFile(f) && !isTiffFile(f)) throw nativeError;
        if (selection !== fileSelectionId) return;

        var convertedBlob;
        if (isHeicFile(f)) {
          $("#go").textContent = "Converting HEIC…";
          setStatus("HEIC/HEIF detected. Converting it to JPEG in your browser…", "loading");
          convertedBlob = await convertHeicToJpeg(f);
        } else {
          $("#go").textContent = "Converting TIFF…";
          setStatus("TIFF detected. Converting its first page to PNG in your browser…", "loading");
          convertedBlob = await convertTiffToPng(f);
        }
        var convertedUrl = URL.createObjectURL(convertedBlob);
        try {
          loadedImage = await decodeImage(convertedUrl);
        } catch (conversionError) {
          URL.revokeObjectURL(convertedUrl);
          throw conversionError;
        }
        if (selection !== fileSelectionId) {
          URL.revokeObjectURL(convertedUrl);
          return;
        }
        if (url === originalUrl) URL.revokeObjectURL(originalUrl);
        url = convertedUrl;
      }

      if (selection !== fileSelectionId) return;
      img = loadedImage;
      $("#thumb").src = url;
      $("#thumb").hidden = false;
      $("#go").disabled = false;
      $("#go").textContent = "Make portrait";
      setStatus(isHeicFile(f) ? "Photo ready. HEIC/HEIF is ready to use." : isTiffFile(f) ? "Photo ready. TIFF is ready to use." : "Photo ready. Select Make portrait to generate it.", "success");
    } catch (error) {
      if (selection !== fileSelectionId) return;
      img = null;
      $("#thumb").hidden = true;
      $("#go").disabled = true;
      $("#go").textContent = "Make portrait";
      if (isHeicFile(f)) {
        setStatus("Could not open this HEIC/HEIF photo. " + (error && error.message ? error.message : "Try exporting it as JPEG or PNG."), "error");
      } else if (isTiffFile(f)) {
        setStatus("Could not open this TIFF photo. " + (error && error.message ? error.message : "Check your internet connection for the TIFF converter."), "error");
      } else {
        setStatus("This image could not be opened by your browser. Try a JPEG or PNG copy. " + (error && error.message ? error.message : ""), "error");
      }
    }
  });

  // Use a direct button click rather than a form submit. This also works in
  // embedded HTML previews that suppress native form submission events.
  $("#go").addEventListener("click", function () {
    if (generating) return;
    if (!img) {
      setStatus("Choose a photo and wait until it says Photo ready.", "error");
      return;
    }

    generating = true;
    $("#go").disabled = true;
    $("#go").textContent = "Creating portrait…";
    setStatus("Building your ASCII portrait…", "loading");
    caption = $("#caption").value.trim();

    try {
      run(true);
      $("#start").hidden = true;
      $("#wallpaper").hidden = false;
      $("#new").hidden = false;
      generating = false;
    } catch (error) {
      console.error("ASCII portrait generation failed:", error);
      resetMakeButton();
      setStatus("The portrait could not be generated. Try a JPG or PNG image, or use a smaller photo. " + (error && error.message ? error.message : ""), "error");
    }
  });

  $("#new").addEventListener("click", function () {
    cancelAnimationFrame(raf);
    raf = 0;
    ptr.on = false;
    ptr.ready = false;
    P = null;
    D = null;
    $("#wallpaper").hidden = true;
    $("#new").hidden = true;
    $("#start").hidden = false;
    $("#file").value = "";
    $("#thumb").hidden = true;
    if (url) { URL.revokeObjectURL(url); url = null; }
    img = null;
    $("#caption").value = "";
    resetMakeButton();
    setStatus("", "");
  });

  cvDbl();
  function cvDbl() {
    $("#wallpaper").addEventListener("dblclick", function () {
      if (P) { scatter(); t0 = performance.now(); last = t0; kick(); }
    });
  }

  /* ---------- image to tone grid ---------- */
  function boxBlur(src, w, h, r) {            // separable running-sum blur
    var tmp = new Float32Array(w * h), out = new Float32Array(w * h), x, y, acc, n;
    for (y = 0; y < h; y++) {
      acc = 0; n = 0;
      for (x = 0; x < Math.min(r, w); x++) { acc += src[y * w + x]; n++; }
      for (x = 0; x < w; x++) {
        if (x + r < w) { acc += src[y * w + x + r]; n++; }
        if (x - r - 1 >= 0) { acc -= src[y * w + x - r - 1]; n--; }
        tmp[y * w + x] = acc / n;
      }
    }
    for (x = 0; x < w; x++) {
      acc = 0; n = 0;
      for (y = 0; y < Math.min(r, h); y++) { acc += tmp[y * w + x]; n++; }
      for (y = 0; y < h; y++) {
        if (y + r < h) { acc += tmp[(y + r) * w + x]; n++; }
        if (y - r - 1 >= 0) { acc -= tmp[(y - r - 1) * w + x]; n--; }
        out[y * w + x] = acc / n;
      }
    }
    return out;
  }

  function makeLevels(o) {
    var iw = img.naturalWidth, ih = img.naturalHeight;
    // Preserve the complete source frame. A fixed 4:5 crop can cut off hair,
    // shoulders or objects near the edges and make the subject hard to identify.
    var cropW = iw, cropH = ih, sx = 0, sy = 0;
    var cols = o.cols, rows = Math.max(1, Math.round(cols * cropH / cropW)), SS = 6;
    var W = cols * SS, H = rows * SS, N = W * H, i, x, y;

    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, sx, sy, cropW, cropH, 0, 0, W, H);
    var px = g.getImageData(0, 0, W, H).data, gray = new Float32Array(N);
    for (i = 0; i < N; i++) gray[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;

    // Moderate local contrast and edge recovery retain facial/object contours
    // without amplifying skin texture and image noise into distracting speckles.
    var big = boxBlur(gray, W, H, Math.max(SS * 5, Math.round(W / 12)));
    var fine = boxBlur(gray, W, H, Math.max(2, Math.round(SS * 0.75)));
    var t = new Float32Array(N);
    for (i = 0; i < N; i++) {
      t[i] = clamp(gray[i] + (gray[i] - big[i]) * o.loc + (gray[i] - fine[i]) * o.shp, 0, 1);
    }

    var vals = []; for (i = 0; i < N; i += 7) vals.push(t[i]);
    vals.sort(function (a, b) { return a - b; });
    var lo = vals[Math.floor(vals.length * 0.008)], hi = vals[Math.floor(vals.length * 0.992)];
    if (hi - lo < 0.05) hi = lo + 0.05;

    var data = [];
    for (y = 0; y < rows; y++) {
      var row = "";
      for (x = 0; x < cols; x++) {
        var sum = 0;
        for (var yy = 0; yy < SS; yy++) for (var xx = 0; xx < SS; xx++) sum += t[(y * SS + yy) * W + x * SS + xx];
        var v = Math.pow(clamp((sum / (SS * SS) - lo) / (hi - lo), 0, 1), o.gam);
        row += String.fromCharCode(48 + Math.round(v * MAXLV));
      }
      data.push(row);
    }
    return { cols: cols, rows: rows, data: data };
  }

  /* ---------- animation ---------- */
  var cv = $("#wallpaper"), ctx = cv.getContext("2d");
  var P, atlas, gw, dpr, cell, offX, offY, W, H, vw, vh, t0, last, raf = 0, D;
  var ptr = { x: -999, y: -999, tx: -999, ty: -999, on: false, ready: false };
  var lensStrength = 0.56; // organic in-place magnification; no overlay or spotlight

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2); vw = window.innerWidth; vh = window.innerHeight;
    cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr);
    var capH = caption ? 64 : 0;
    cell = Math.min((vw * 0.98) / D.cols, ((vh - capH) * 0.96) / D.rows);
    W = D.cols * cell; H = D.rows * cell; offX = (vw - W) / 2; offY = Math.max(0, (vh - capH - H) / 2);
  }
  function buildAtlas() {
    gw = Math.max(2, Math.ceil(cell * dpr)); atlas = document.createElement("canvas");
    atlas.width = gw * (MAXLV + 1); atlas.height = gw;
    var g = atlas.getContext("2d");
    // Slightly smaller glyphs leave more negative space between characters,
    // while the denser grid restores facial contours and photographic detail.
    g.font = "700 " + Math.max(2, Math.round(gw * 1.05)) + "px ui-monospace, Menlo, Consolas, monospace";
    g.textAlign = "center"; g.textBaseline = "middle";
    for (var l = 1; l <= MAXLV; l++) {
      g.fillStyle = "rgba(255,255,255," + (0.60 + 0.40 * Math.pow(l / MAXLV, 0.72)).toFixed(3) + ")";
      g.fillText(RAMP.charAt(l), l * gw + gw / 2, gw / 2 + gw * 0.04);
    }
  }
  function build() {
    var hx = [], hy = [], lv = [];
    for (var r = 0; r < D.rows; r++) for (var c = 0; c < D.cols; c++) {
      var v = D.data[r].charCodeAt(c) - 48;
      if (v > 0) { hx.push(offX + c * cell); hy.push(offY + r * cell); lv.push(v); }
    }
    var m = hx.length;
    P = { m: m, hx: Float32Array.from(hx), hy: Float32Array.from(hy), lv: Uint8Array.from(lv),
          x: new Float32Array(m), y: new Float32Array(m), vx: new Float32Array(m), vy: new Float32Array(m),
          dl: new Float32Array(m) };
    for (var i = 0; i < m; i++) { P.dl[i] = ((P.hy[i] - offY) / H) * 1.8 + Math.random() * 0.5; }
    scatter();
  }
  function scatter() {
    for (var i = 0; i < P.m; i++) {
      if (reduce) { P.x[i] = P.hx[i]; P.y[i] = P.hy[i]; } else { P.x[i] = Math.random() * vw; P.y[i] = Math.random() * vh; }
      P.vx[i] = 0; P.vy[i] = 0;
    }
  }
  function frame(now) {
    raf = 0;
    var dt = Math.min((now - last) / 1000, 0.05); last = now;
    var f = dt * 60;
    pw += ((ptr.on ? 1 : 0) - pw) * Math.min(1, 0.16 * f);

    // Smoothly ease the interaction point so the magnification never snaps to the cursor.
    if (ptr.on) {
      if (!ptr.ready) { ptr.x = ptr.tx; ptr.y = ptr.ty; ptr.ready = true; }
      else {
        var follow = 1 - Math.pow(0.70, f);
        ptr.x += (ptr.tx - ptr.x) * follow;
        ptr.y += (ptr.ty - ptr.y) * follow;
      }
    }

    var t = (now - t0) / 1000, damp = Math.pow(0.86, f);
    var radius = Math.max(112, Math.min(vw, vh) * 0.19);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);

    for (var i = 0; i < P.m; i++) {
      var age = t - P.dl[i]; if (age < 0) continue;
      var x = P.x[i], y = P.y[i], vx = P.vx[i], vy = P.vy[i];
      if (!reduce) {
        vx += (P.hx[i] - x) * 0.05 * f;
        vy += (P.hy[i] - y) * 0.05 * f;
        vx *= damp; vy *= damp; x += vx * f; y += vy * f;
        P.x[i] = x; P.y[i] = y; P.vx[i] = vx; P.vy[i] = vy;
      }

      var drawX = x, drawY = y, drawSize = gw;
      if (pw > 0.001) {
        // A soft radial warp: the character grid itself opens up around the pointer.
        // There is no border, glass, darkened surround or separate zoom window.
        var cx = x + cell * 0.5, cy = y + cell * 0.5;
        var dx = cx - ptr.x, dy = cy - ptr.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var u = clamp(1 - dist / radius, 0, 1);
        var ease = u * u * (3 - 2 * u);
        var local = ease * pw;
        var expansion = 1 + lensStrength * local;
        var ncx = ptr.x + dx * expansion;
        var ncy = ptr.y + dy * expansion;
        drawSize = gw * (1 + 0.30 * local);
        drawX = ncx - cell * 0.5;
        drawY = ncy - cell * 0.5;
      }

      var lv = P.lv[i];
      ctx.globalAlpha = age < 0.4 ? age / 0.4 : 1;
      var extra = (drawSize - gw) * 0.5;
      ctx.drawImage(atlas, lv * gw, 0, gw, gw,
        (drawX * dpr) - extra, (drawY * dpr) - extra, drawSize, drawSize);
    }
    ctx.globalAlpha = 1;

    if (caption) {
      var ca = Math.min(1, Math.max(0, (t - 3.2) / 1.2));
      ctx.fillStyle = "rgba(255,255,255," + (0.85 * ca).toFixed(3) + ")";
      ctx.font = "500 " + Math.round(Math.min(22, vw * 0.05) * dpr) + "px ui-monospace, Menlo, Consolas, monospace";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(caption, (vw / 2) * dpr, (vh - 30) * dpr);
    }
    // Reduced-motion users still get a responsive, non-animated pointer interaction.
    if (!reduce || pw > 0.001) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  function opts() {
    // Slightly smaller glyphs with a denser grid add facial/object detail.
    // Mobile uses a gentler increase to keep the normal view readable.
    return { gam: 1.0, loc: 0.62, shp: 0.72, cols: (window.innerWidth < 600 ? 72 : 120) };
  }
  function run(replay) {
    cancelAnimationFrame(raf);
    raf = 0;
    try {
      D = makeLevels(opts());
      if (!D || !D.data || !D.data.length) throw new Error("The image produced an empty character grid.");
      layout();
      buildAtlas();
      build();
      // Reduced-motion mode renders the finished portrait immediately. It must not
      // wait on the staggered particle delays because its canvas loop is intentionally static.
      t0 = performance.now() - ((replay && !reduce) ? 0 : 3500);
      last = t0;
      kick();
    } catch (e) {
      cancelAnimationFrame(raf);
      raf = 0;
      P = null;
      D = null;
      throw e;
    }
  }
  var timer = 0;
  window.addEventListener("resize", function () {
    if (!D || cv.hidden) return;
    clearTimeout(timer); timer = setTimeout(function () {
      var next = opts();
      if (D.cols !== next.cols) D = makeLevels(next);
      layout(); buildAtlas(); build(); t0 = performance.now() - 3500; kick();
    }, 200);
  });
  function setPtr(e) {
    ptr.tx = e.clientX; ptr.ty = e.clientY; ptr.on = true;
    if (!ptr.ready) { ptr.x = ptr.tx; ptr.y = ptr.ty; ptr.ready = true; }
    if (reduce) kick();
  }
  function leavePtr() { ptr.on = false; if (reduce) kick(); }
  cv.addEventListener("pointermove", setPtr);
  cv.addEventListener("pointerdown", setPtr);
  cv.addEventListener("pointerleave", leavePtr);
  cv.addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") leavePtr(); });
  cv.addEventListener("pointercancel", leavePtr);

  /* ---------- auto-play mode: find photo.<supported-extension> beside index.html ---------- */
  var staticPhotoExtensions = [
    "jpg", "jpeg", "jpe", "jfif", "png", "webp", "avif", "heic", "heif", "heics", "heifs",
    "gif", "bmp", "tif", "tiff", "svg"
  ];

  async function findStaticPhoto() {
    // GitHub Pages is a static host and does not expose a directory listing.
    // Probe known extensions instead, preferring lowercase names.
    var variants = [
      staticPhotoExtensions.map(function (ext) { return "photo." + ext; }),
      staticPhotoExtensions.map(function (ext) { return "photo." + ext.toUpperCase(); })
    ];
    for (var group = 0; group < variants.length; group++) {
      var names = variants[group];
      var checks = await Promise.all(names.map(async function (name) {
        try {
          var response = await fetch(new URL(name, document.baseURI).toString(), {
            method: "HEAD", cache: "no-store"
          });
          return response.ok ? name : null;
        } catch (error) { return null; }
      }));
      var found = checks.find(function (name) { return !!name; });
      if (found) return found;
    }
    return null;
  }

  async function loadStaticPhoto() {
    var activeUrl = null;
    try {
      var photoName = await findStaticPhoto();
      if (!photoName) {
        $("#start").hidden = false;
        return;
      }

      var response = await fetch(new URL(photoName, document.baseURI).toString(), { cache: "no-store" });
      if (!response.ok) throw new Error("Found " + photoName + " but could not download it (HTTP " + response.status + ").");
      var sourceBlob = await response.blob();
      if (!sourceBlob.size) throw new Error(photoName + " is empty.");

      var source = { name: photoName, type: sourceBlob.type || "" };
      activeUrl = URL.createObjectURL(sourceBlob);
      var loadedImage;
      try {
        loadedImage = await decodeImage(activeUrl);
      } catch (nativeError) {
        var convertedBlob;
        if (isHeicFile(source)) {
          convertedBlob = await convertHeicToJpeg(sourceBlob);
        } else if (isTiffFile(source)) {
          convertedBlob = await convertTiffToPng(sourceBlob);
        } else {
          throw nativeError;
        }
        URL.revokeObjectURL(activeUrl);
        activeUrl = URL.createObjectURL(convertedBlob);
        loadedImage = await decodeImage(activeUrl);
      }

      img = loadedImage;
      url = activeUrl;
      caption = (document.body.getAttribute("data-caption") || "").trim();
      $("#start").hidden = true;
      $("#wallpaper").hidden = false;
      $("#new").hidden = true;
      run(true);
    } catch (error) {
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      url = null; img = null;
      $("#wallpaper").hidden = true;
      $("#start").hidden = false;
      var message = error && error.message ? error.message : "Unknown image-loading error.";
      if (/heic|heif/i.test(photoName || "")) {
        setStatus("A HEIC/HEIF photo was found, but it could not be converted. Check your internet connection. " + message, "error");
      } else if (/\.tiff?$/i.test(photoName || "")) {
        setStatus("A TIFF photo was found, but it could not be converted. Check your internet connection. " + message, "error");
      } else {
        setStatus("A photo file was found, but this browser could not read it. Try JPG, PNG, WebP, or a supported HEIC/HEIF/TIFF file. " + message, "error");
      }
    }
  }

  loadStaticPhoto();
})();
