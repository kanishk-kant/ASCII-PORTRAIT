
// Living ASCII Portrait: photo in, character portrait out.
// Everything runs locally in the browser. No server required.

(function () {
  "use strict";

  var $ = function (s) {
    return document.querySelector(s);
  };

  /* ---------- character brightness ramp ---------- */

  function makeRamp() {
    var candidates = Array.from(
      " .,:;!|/\\-_=+~^*()[]{}ilIjtrfuvxzcnXYJCLQ0OZmwqpdbkhao#MW&8%B@$"
    );

    var sample = document.createElement("canvas");
    sample.width = sample.height = 72;

    var sg = sample.getContext("2d", {
      willReadFrequently: true
    });

    sg.font = "700 56px ui-monospace, Menlo, Consolas, monospace";
    sg.textAlign = "center";
    sg.textBaseline = "middle";

    var measured = candidates.map(function (ch) {
      sg.clearRect(0, 0, 72, 72);
      sg.fillStyle = "#fff";
      sg.fillText(ch, 36, 36);

      var pixels = sg.getImageData(0, 0, 72, 72).data;
      var ink = 0;

      for (var i = 3; i < pixels.length; i += 4) {
        ink += pixels[i];
      }

      return {
        ch: ch,
        ink: ink
      };
    });

    measured.sort(function (a, b) {
      return a.ink - b.ink;
    });

    return measured.map(function (item) {
      return item.ch;
    }).join("");
  }

  var RAMP = makeRamp();
  var MAXLV = RAMP.length - 1;

  var reduce = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var img = null;
  var url = null;
  var caption = "";
  var pw = 0;

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function smoothstep(v) {
    v = clamp(v, 0, 1);
    return v * v * (3 - 2 * v);
  }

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

    return type.indexOf("image/heic") === 0 ||
      type.indexOf("image/heif") === 0 ||
      /^(heic|heif|heics|heifs)$/.test(ext);
  }

  function isTiffFile(file) {
    var type = String(file && file.type || "").toLowerCase();
    var ext = fileExtension(file);

    return type === "image/tiff" ||
      /^(tif|tiff)$/.test(ext);
  }

  function isRecognizedImageFile(file) {
    if (
      file &&
      String(file.type || "").toLowerCase().indexOf("image/") === 0
    ) {
      return true;
    }

    return /^(jpe?g|jpe|jfif|png|webp|gif|bmp|tiff?|avif|heic|heif|heics|heifs|svg)$/.test(
      fileExtension(file)
    );
  }

  function decodeImage(sourceUrl) {
    return new Promise(function (resolve, reject) {
      var element = new Image();

      element.onload = function () {
        if (element.naturalWidth && element.naturalHeight) {
          resolve(element);
        } else {
          reject(
            new Error("The selected image has no readable dimensions.")
          );
        }
      };

      element.onerror = function () {
        reject(
          new Error("The browser could not decode this image.")
        );
      };

      element.src = sourceUrl;
    });
  }

  function loadHeicConverter() {
    if (window.HeicTo) {
      return Promise.resolve(window.HeicTo);
    }

    if (heicConverterPromise) {
      return heicConverterPromise;
    }

    heicConverterPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");

      script.src =
        "https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js";

      script.async = true;

      script.onload = function () {
        if (window.HeicTo) {
          resolve(window.HeicTo);
        } else {
          reject(
            new Error(
              "The HEIC conversion library loaded but was not available."
            )
          );
        }
      };

      script.onerror = function () {
        heicConverterPromise = null;

        reject(
          new Error(
            "The HEIC converter could not be downloaded. Check your internet connection and try again."
          )
        );
      };

      document.head.appendChild(script);
    });

    return heicConverterPromise;
  }

  async function convertHeicToJpeg(file) {
    var converter = await loadHeicConverter();

    return await converter({
      blob: file,
      type: "image/jpeg",
      quality: 0.94
    });
  }

  /* ---------- TIFF conversion ---------- */

  var tiffConverterPromise = null;

  function loadTiffConverter() {
    if (window.UTIF) {
      return Promise.resolve(window.UTIF);
    }

    if (tiffConverterPromise) {
      return tiffConverterPromise;
    }

    tiffConverterPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");

      script.src =
        "https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.min.js";

      script.async = true;

      script.onload = function () {
        if (window.UTIF) {
          resolve(window.UTIF);
        } else {
          reject(
            new Error(
              "The TIFF conversion library loaded but was not available."
            )
          );
        }
      };

      script.onerror = function () {
        tiffConverterPromise = null;

        reject(
          new Error(
            "The TIFF converter could not be downloaded. Check your internet connection."
          )
        );
      };

      document.head.appendChild(script);
    });

    return tiffConverterPromise;
  }

  async function convertTiffToPng(blob) {
    var UTIF = await loadTiffConverter();
    var buffer = await blob.arrayBuffer();
    var pages = UTIF.decode(buffer);

    if (!pages || !pages.length) {
      throw new Error("No image page was found in this TIFF file.");
    }

    UTIF.decodeImage(buffer, pages[0]);

    var page = pages[0];
    var rgba = UTIF.toRGBA8(page);

    var canvas = document.createElement("canvas");
    canvas.width = page.width;
    canvas.height = page.height;

    var context = canvas.getContext("2d");
    var imageData = context.createImageData(page.width, page.height);

    imageData.data.set(rgba);
    context.putImageData(imageData, 0, 0);

    return await new Promise(function (resolve, reject) {
      canvas.toBlob(function (png) {
        if (png) {
          resolve(png);
        } else {
          reject(
            new Error("The TIFF image could not be converted to PNG.")
          );
        }
      }, "image/png");
    });
  }

  /* ---------- file selection ---------- */

  $("#file").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    var selection = ++fileSelectionId;

    img = null;

    $("#go").disabled = true;
    $("#go").textContent = "Make portrait";
    $("#thumb").hidden = true;

    setStatus("", "");

    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }

    if (!f) return;

    if (!isRecognizedImageFile(f)) {
      setStatus(
        "Please choose a supported image file (JPEG, PNG, WebP, AVIF, GIF, BMP, TIFF, HEIC/HEIF or SVG).",
        "error"
      );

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
        loadedImage = await decodeImage(originalUrl);
      } catch (nativeError) {
        if (!isHeicFile(f) && !isTiffFile(f)) {
          throw nativeError;
        }

        if (selection !== fileSelectionId) return;

        var convertedBlob;

        if (isHeicFile(f)) {
          $("#go").textContent = "Converting HEIC…";

          setStatus(
            "HEIC/HEIF detected. Converting it to JPEG in your browser…",
            "loading"
          );

          convertedBlob = await convertHeicToJpeg(f);

        } else {
          $("#go").textContent = "Converting TIFF…";

          setStatus(
            "TIFF detected. Converting its first page to PNG in your browser…",
            "loading"
          );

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

        if (url === originalUrl) {
          URL.revokeObjectURL(originalUrl);
        }

        url = convertedUrl;
      }

      if (selection !== fileSelectionId) return;

      img = loadedImage;

      $("#thumb").src = url;
      $("#thumb").hidden = false;

      $("#go").disabled = false;
      $("#go").textContent = "Make portrait";

      setStatus(
        isHeicFile(f)
          ? "Photo ready. HEIC/HEIF is ready to use."
          : isTiffFile(f)
            ? "Photo ready. TIFF is ready to use."
            : "Photo ready. Select Make portrait to generate it.",
        "success"
      );

    } catch (error) {
      if (selection !== fileSelectionId) return;

      img = null;

      $("#thumb").hidden = true;
      $("#go").disabled = true;
      $("#go").textContent = "Make portrait";

      if (isHeicFile(f)) {
        setStatus(
          "Could not open this HEIC/HEIF photo. " +
          (error && error.message
            ? error.message
            : "Try exporting it as JPEG or PNG."),
          "error"
        );

      } else if (isTiffFile(f)) {
        setStatus(
          "Could not open this TIFF photo. " +
          (error && error.message
            ? error.message
            : "Check your internet connection for the TIFF converter."),
          "error"
        );

      } else {
        setStatus(
          "This image could not be opened by your browser. Try a JPEG or PNG copy. " +
          (error && error.message ? error.message : ""),
          "error"
        );
      }
    }
  });

  /* ---------- make portrait button ---------- */

  $("#go").addEventListener("click", function () {
    if (generating) return;

    if (!img) {
      setStatus(
        "Choose a photo and wait until it says Photo ready.",
        "error"
      );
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

      setStatus(
        "The portrait could not be generated. Try a JPG or PNG image, or use a smaller photo. " +
        (error && error.message ? error.message : ""),
        "error"
      );
    }
  });

  /* ---------- make another portrait ---------- */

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

    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }

    img = null;
    $("#caption").value = "";

    resetMakeButton();
    setStatus("", "");
  });

  /* ---------- replay animation on double click ---------- */

  cvDbl();

  function cvDbl() {
    $("#wallpaper").addEventListener("dblclick", function () {
      if (P) {
        scatter();
        t0 = performance.now();
        last = t0;
        kick();
      }
    });
  }

  /* ---------- image to tone grid ---------- */

  function boxBlur(src, w, h, r) {
    var tmp = new Float32Array(w * h);
    var out = new Float32Array(w * h);

    var x, y, acc, n;

    // Horizontal blur.
    for (y = 0; y < h; y++) {
      acc = 0;
      n = 0;

      for (x = 0; x < Math.min(r, w); x++) {
        acc += src[y * w + x];
        n++;
      }

      for (x = 0; x < w; x++) {
        if (x + r < w) {
          acc += src[y * w + x + r];
          n++;
        }

        if (x - r - 1 >= 0) {
          acc -= src[y * w + x - r - 1];
          n--;
        }

        tmp[y * w + x] = acc / n;
      }
    }

    // Vertical blur.
    for (x = 0; x < w; x++) {
      acc = 0;
      n = 0;

      for (y = 0; y < Math.min(r, h); y++) {
        acc += tmp[y * w + x];
        n++;
      }

      for (y = 0; y < h; y++) {
        if (y + r < h) {
          acc += tmp[(y + r) * w + x];
          n++;
        }

        if (y - r - 1 >= 0) {
          acc -= tmp[(y - r - 1) * w + x];
          n--;
        }

        out[y * w + x] = acc / n;
      }
    }

    return out;
  }

  function makeLevels(o) {
    var iw = img.naturalWidth;
    var ih = img.naturalHeight;

    // Preserve the complete source frame.
    var cropW = iw;
    var cropH = ih;
    var sx = 0;
    var sy = 0;

    var cols = o.cols;
    var rows = Math.max(1, Math.round(cols * cropH / cropW));

    var SS = 6;

    var W = cols * SS;
    var H = rows * SS;
    var N = W * H;

    var i, x, y;

    var c = document.createElement("canvas");
    c.width = W;
    c.height = H;

    var g = c.getContext("2d", {
      willReadFrequently: true
    });

    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";

    g.drawImage(
      img,
      sx, sy, cropW, cropH,
      0, 0, W, H
    );

    var px = g.getImageData(0, 0, W, H).data;
    var gray = new Float32Array(N);

    for (i = 0; i < N; i++) {
      gray[i] = (
        0.2126 * px[i * 4] +
        0.7152 * px[i * 4 + 1] +
        0.0722 * px[i * 4 + 2]
      ) / 255;
    }

    // Local contrast and edge recovery.
    var big = boxBlur(
      gray,
      W,
      H,
      Math.max(SS * 5, Math.round(W / 12))
    );

    var fine = boxBlur(
      gray,
      W,
      H,
      Math.max(2, Math.round(SS * 0.75))
    );

    var t = new Float32Array(N);

    for (i = 0; i < N; i++) {
      t[i] = clamp(
        gray[i] +
        (gray[i] - big[i]) * o.loc +
        (gray[i] - fine[i]) * o.shp,
        0,
        1
      );
    }

    var vals = [];

    for (i = 0; i < N; i += 7) {
      vals.push(t[i]);
    }

    vals.sort(function (a, b) {
      return a - b;
    });

    var lo = vals[Math.floor(vals.length * 0.008)];
    var hi = vals[Math.floor(vals.length * 0.992)];

    if (hi - lo < 0.05) {
      hi = lo + 0.05;
    }

    var data = [];

    for (y = 0; y < rows; y++) {
      var row = "";

      for (x = 0; x < cols; x++) {
        var sum = 0;

        for (var yy = 0; yy < SS; yy++) {
          for (var xx = 0; xx < SS; xx++) {
            sum += t[
              (y * SS + yy) * W + x * SS + xx
            ];
          }
        }

        var v = Math.pow(
          clamp(
            (sum / (SS * SS) - lo) / (hi - lo),
            0,
            1
          ),
          o.gam
        );

        row += String.fromCharCode(
          48 + Math.round(v * MAXLV)
        );
      }

      data.push(row);
    }

    return {
      cols: cols,
      rows: rows,
      data: data
    };
  }

  /* ---------- animation setup ---------- */

  var cv = $("#wallpaper");
  var ctx = cv.getContext("2d");

  var P, atlas, gw, dpr, cell;
  var offX, offY, W, H, vw, vh;
  var t0, last, raf = 0, D;

  var ptr = {
    x: -999,
    y: -999,
    tx: -999,
    ty: -999,
    on: false,
    ready: false
  };

  var lensStrength = 0.56;

  /* ---------- continuous afterglow fireworks ---------- */

  var afterglowBursts = [
    {
      x: 0.10,
      y: 0.26,
      start: 0.15,
      tone: "#d9c3a5",
      seed: 1.17
    },
    {
      x: 0.90,
      y: 0.25,
      start: 0.95,
      tone: "#c5cddd",
      seed: 2.31
    },
    {
      x: 0.12,
      y: 0.72,
      start: 1.75,
      tone: "#d8c8dc",
      seed: 3.73
    },
    {
      x: 0.88,
      y: 0.70,
      start: 2.55,
      tone: "#e5d2b6",
      seed: 4.91
    }
  ];

  // Each firework repeats after this many seconds.
  var AFTERGLOW_CYCLE = 3.2;

  // How long each firework remains visible.
  var AFTERGLOW_LIFE = 1.75;

  /* ---------- canvas layout ---------- */

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    vw = window.innerWidth;
    vh = window.innerHeight;

    cv.width = Math.round(vw * dpr);
    cv.height = Math.round(vh * dpr);

    var capH = caption ? 64 : 0;

    cell = Math.min(
      (vw * 0.98) / D.cols,
      ((vh - capH) * 0.96) / D.rows
    );

    W = D.cols * cell;
    H = D.rows * cell;

    offX = (vw - W) / 2;
    offY = Math.max(0, (vh - capH - H) / 2);
  }

  /* ---------- character atlas ---------- */

  function buildAtlas() {
    gw = Math.max(2, Math.ceil(cell * dpr));

    atlas = document.createElement("canvas");

    atlas.width = gw * (MAXLV + 1);
    atlas.height = gw;

    var g = atlas.getContext("2d");

    g.font =
      "700 " + Math.max(2, Math.round(gw * 1.05)) +
      "px ui-monospace, Menlo, Consolas, monospace";

    g.textAlign = "center";
    g.textBaseline = "middle";

    for (var l = 1; l <= MAXLV; l++) {
      g.fillStyle =
        "rgba(255,255,255," +
        (0.60 + 0.40 * Math.pow(l / MAXLV, 0.72)).toFixed(3) +
        ")";

      g.fillText(
        RAMP.charAt(l),
        l * gw + gw / 2,
        gw / 2 + gw * 0.04
      );
    }
  }

  /* ---------- build particles ---------- */

  function build() {
    var hx = [];
    var hy = [];
    var lv = [];

    var sx = [];
    var sy = [];
    var sz = [];

    var goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (var r = 0; r < D.rows; r++) {
      for (var c = 0; c < D.cols; c++) {
        var v = D.data[r].charCodeAt(c) - 48;

        if (v > 0) {
          hx.push(offX + c * cell);
          hy.push(offY + r * cell);
          lv.push(v);
        }
      }
    }

    var m = hx.length;

    // Fibonacci-sphere coordinates.
    for (var index = 0; index < m; index++) {
      var unitY =
        1 - 2 * (index + 0.5) / Math.max(1, m);

      var ring = Math.sqrt(
        Math.max(0, 1 - unitY * unitY)
      );

      sx.push(
        Math.cos(goldenAngle * index) * ring
      );

      sy.push(unitY);

      sz.push(
        Math.sin(goldenAngle * index) * ring
      );
    }

    P = {
      m: m,

      hx: Float32Array.from(hx),
      hy: Float32Array.from(hy),
      lv: Uint8Array.from(lv),

      sx: Float32Array.from(sx),
      sy: Float32Array.from(sy),
      sz: Float32Array.from(sz),

      x: new Float32Array(m),
      y: new Float32Array(m),

      vx: new Float32Array(m),
      vy: new Float32Array(m),

      dl: new Float32Array(m)
    };

    for (var i = 0; i < m; i++) {
      P.dl[i] = Math.random() * 0.24;
    }

    scatter();
  }

  function scatter() {
    for (var i = 0; i < P.m; i++) {
      if (reduce) {
        P.x[i] = P.hx[i];
        P.y[i] = P.hy[i];
      } else {
        P.x[i] = Math.random() * vw;
        P.y[i] = Math.random() * vh;
      }

      P.vx[i] = 0;
      P.vy[i] = 0;
    }
  }

  /* ---------- repeating fireworks animation ---------- */

  function drawAfterglowBursts(t) {
    if (reduce) return;

    ctx.save();

    ctx.globalCompositeOperation = "lighter";

    afterglowBursts.forEach(function (burst, burstIndex) {

      // Repeat every firework continuously.
      var age =
        ((t - burst.start) % AFTERGLOW_CYCLE +
          AFTERGLOW_CYCLE) % AFTERGLOW_CYCLE;

      if (age > AFTERGLOW_LIFE) return;

      var progress = age / AFTERGLOW_LIFE;

      // Fade in and fade out smoothly.
      var fadeIn = smoothstep(age / 0.16);

      var fadeOut = Math.pow(
        1 - progress,
        1.45
      );

      var fade = fadeIn * fadeOut;

      if (fade <= 0) return;

      var ox = burst.x * vw * dpr;
      var oy = burst.y * vh * dpr;

      // Fireworks remain toward the screen edges.
      var reach = Math.min(vw, vh) * dpr *
        (0.045 + progress * 0.10);

      var count = 30;

      ctx.lineWidth = Math.max(0.65, dpr * 0.8);

      ctx.strokeStyle = burst.tone;
      ctx.fillStyle = burst.tone;
      ctx.shadowColor = burst.tone;

      ctx.shadowBlur = 8 * dpr * fade;

      for (var k = 0; k < count; k++) {

        var seed =
          burst.seed +
          k * 12.9898 +
          burstIndex * 7.13;

        var jitter =
          (Math.sin(seed * 78.233) * 43758.5453) % 1;

        var speed = 0.56 + Math.abs(jitter) * 0.55;

        var angle =
          (k / count) * Math.PI * 2 +
          Math.sin(seed) * 0.055;

        var distance = reach * speed;

        var driftX = Math.cos(angle) * distance;

        var driftY =
          Math.sin(angle) * distance +
          progress * progress * 12 * dpr;

        var tail =
          (5 + Math.abs(Math.cos(seed * 2.1)) * 10) * dpr;

        var px = ox + driftX;
        var py = oy + driftY;

        var tx =
          ox +
          Math.cos(angle) * Math.max(0, distance - tail) -
          Math.sin(angle) * progress * 2 * dpr;

        var ty =
          oy +
          Math.sin(angle) * Math.max(0, distance - tail) +
          progress * progress * 8 * dpr;

        ctx.globalAlpha =
          fade * (
            0.34 +
            Math.abs(Math.sin(seed * 1.7)) * 0.48
          );

        // Particle trail.
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(px, py);
        ctx.stroke();

        // Glowing particle.
        ctx.beginPath();

        ctx.arc(
          px,
          py,
          (0.65 + Math.abs(Math.sin(seed * 3.4)) * 0.8) * dpr,
          0,
          Math.PI * 2
        );

        ctx.fill();
      }

      // Luminous centre of the explosion.
      ctx.globalAlpha = fade * 0.22;

      ctx.beginPath();

      ctx.arc(
        ox,
        oy,
        (2 + progress * 5) * dpr,
        0,
        Math.PI * 2
      );

      ctx.fill();
    });

    ctx.restore();

    ctx.globalAlpha = 1;
  }

  /* ---------- orbital sphere effect ---------- */

  function drawOrbitalSphere(t, morph) {
    if (reduce) return;

    var alpha =
      (1 - morph) *
      smoothstep(t / 0.28);

    if (alpha < 0.002) return;

    var cx = vw * 0.5 * dpr;
    var cy = vh * 0.47 * dpr;

    var radius = Math.min(vw, vh) * 0.17 * dpr;

    ctx.save();

    ctx.globalCompositeOperation = "lighter";

    ctx.translate(cx, cy);
    ctx.globalAlpha = alpha;

    // Atmospheric glow.
    var halo = ctx.createRadialGradient(
      0, 0,
      radius * 0.12,
      0, 0,
      radius * 1.25
    );

    halo.addColorStop(
      0,
      "rgba(226,205,174,0.12)"
    );

    halo.addColorStop(
      0.52,
      "rgba(190,190,202,0.045)"
    );

    halo.addColorStop(
      1,
      "rgba(0,0,0,0)"
    );

    ctx.fillStyle = halo;

    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.25, 0, Math.PI * 2);
    ctx.fill();

    var turn = t * 0.56;

    ctx.lineWidth = Math.max(0.7, dpr * 0.8);

    // First orbital ring.
    ctx.strokeStyle = "rgba(219,205,184,0.48)";
    ctx.shadowColor = "rgba(221,202,174,0.48)";
    ctx.shadowBlur = 7 * dpr;

    ctx.save();
    ctx.rotate(turn * 0.72);
    ctx.scale(1, 0.31);

    ctx.beginPath();
    ctx.ellipse(
      0, 0,
      radius * 1.34,
      radius * 1.34,
      0, 0, Math.PI * 2
    );

    ctx.stroke();
    ctx.restore();

    // Second orbital ring.
    ctx.strokeStyle = "rgba(198,205,220,0.28)";
    ctx.shadowBlur = 4 * dpr;

    ctx.save();
    ctx.rotate(-turn * 0.48 + 0.55);
    ctx.scale(0.38, 1);

    ctx.beginPath();
    ctx.ellipse(
      0, 0,
      radius * 1.12,
      radius * 1.12,
      0, 0, Math.PI * 2
    );

    ctx.stroke();
    ctx.restore();

    // Third orbital ring.
    ctx.strokeStyle = "rgba(235,224,205,0.23)";

    ctx.save();
    ctx.rotate(turn * 0.33 - 0.42);
    ctx.scale(1, 0.58);

    ctx.beginPath();
    ctx.ellipse(
      0, 0,
      radius * 1.55,
      radius * 1.55,
      0, 0, Math.PI * 2
    );

    ctx.stroke();
    ctx.restore();

    // Orbiting particles.
    for (var n = 0; n < 4; n++) {

      var a =
        turn * (n % 2 ? -0.8 : 0.62) +
        n * Math.PI * 0.5;

      var rx = radius * (1.25 + (n % 2) * 0.24);
      var ry = radius * (0.3 + (n % 2) * 0.28);

      var px = Math.cos(a) * rx;
      var py = Math.sin(a) * ry;

      ctx.globalAlpha =
        alpha * (0.46 + 0.26 * Math.sin(t * 2 + n));

      ctx.fillStyle = n % 2 ? "#c9d1dc" : "#e3c9a8";

      ctx.shadowBlur = 8 * dpr;

      ctx.beginPath();

      ctx.arc(
        px,
        py,
        (1.05 + (n % 2) * 0.45) * dpr,
        0,
        Math.PI * 2
      );

      ctx.fill();
    }

    ctx.restore();

    ctx.globalAlpha = 1;
  }

  /* ---------- main animation frame ---------- */

  function frame(now) {
    raf = 0;

    var dt = Math.min(
      (now - last) / 1000,
      0.05
    );

    last = now;

    var f = dt * 60;
    var damp = Math.pow(0.86, f);

    pw += (
      (ptr.on ? 1 : 0) - pw
    ) * Math.min(1, 0.16 * f);

    // Smooth cursor movement.
    if (ptr.on) {
      if (!ptr.ready) {
        ptr.x = ptr.tx;
        ptr.y = ptr.ty;
        ptr.ready = true;

      } else {
        var follow = 1 - Math.pow(0.70, f);

        ptr.x += (ptr.tx - ptr.x) * follow;
        ptr.y += (ptr.ty - ptr.y) * follow;
      }
    }

    var t = (now - t0) / 1000;

    /*
      ANIMATION TIMELINE

      0.0 - 2.0 seconds:
      Sphere forms and rotates.

      2.0 - 4.4 seconds:
      Sphere slowly expands and transforms into the portrait.

      4.4 seconds onward:
      Completed portrait stays visible.
      Fireworks keep repeating in the background.
    */

    var morph = smoothstep(
      (t - 2.0) / 2.4
    );

    var sphereRotation = t * 0.72;

    var sphereRadius =
      Math.min(vw, vh) * (0.158 + 0.035 * morph);

    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Clear screen.
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cv.width, cv.height);

    // Background effects are always drawn before the portrait.
    drawAfterglowBursts(t);

    drawOrbitalSphere(t, morph);

    /* ---------- portrait particles ---------- */

    for (var i = 0; i < P.m; i++) {

      var age = t - P.dl[i];

      if (age < 0) continue;

      var x = P.x[i];
      var y = P.y[i];

      var vx = P.vx[i];
      var vy = P.vy[i];

      var targetX = P.hx[i];
      var targetY = P.hy[i];

      var depth = 0;

      if (!reduce && morph < 1) {

        var sx = P.sx[i];
        var sy = P.sy[i];
        var sz = P.sz[i];

        var rotX =
          sx * Math.cos(sphereRotation) +
          sz * Math.sin(sphereRotation);

        var rotZ =
          -sx * Math.sin(sphereRotation) +
          sz * Math.cos(sphereRotation);

        var tilt = -0.22;

        var rotY =
          sy * Math.cos(tilt) -
          rotZ * Math.sin(tilt);

        depth =
          sy * Math.sin(tilt) +
          rotZ * Math.cos(tilt);

        var perspective =
          1 / (1.08 - depth * 0.17);

        var sphereX =
          vw * 0.5 +
          rotX * sphereRadius * perspective;

        var sphereY =
          vh * 0.47 +
          rotY * sphereRadius * perspective;

        // Gradual expansion before transformation.
        var swell =
          1 +
          0.16 * Math.sin(Math.PI * morph) *
          (1 - morph);

        sphereX =
          vw * 0.5 +
          (sphereX - vw * 0.5) * swell;

        sphereY =
          vh * 0.47 +
          (sphereY - vh * 0.47) *
          (1 + 0.13 * morph);

        targetX =
          sphereX +
          (P.hx[i] - sphereX) * morph;

        targetY =
          sphereY +
          (P.hy[i] - sphereY) * morph;
      }

      // Particle movement.
      if (!reduce) {
        vx += (targetX - x) * 0.05 * f;
        vy += (targetY - y) * 0.05 * f;

        vx *= damp;
        vy *= damp;

        x += vx * f;
        y += vy * f;

        P.x[i] = x;
        P.y[i] = y;

        P.vx[i] = vx;
        P.vy[i] = vy;
      }

      var drawX = x;
      var drawY = y;
      var drawSize = gw;

      /* ---------- cursor magnification ---------- */

      if (pw > 0.001) {

        var cx = x + cell * 0.5;
        var cy = y + cell * 0.5;

        var dx = cx - ptr.x;
        var dy = cy - ptr.y;

        var dist = Math.sqrt(dx * dx + dy * dy);

        var radius = Math.max(
          112,
          Math.min(vw, vh) * 0.19
        );

        var u = clamp(
          1 - dist / radius,
          0,
          1
        );

        var ease = u * u * (3 - 2 * u);

        var local = ease * pw;

        var expansion =
          1 + lensStrength * local;

        var ncx =
          ptr.x + dx * expansion;

        var ncy =
          ptr.y + dy * expansion;

        drawSize =
          gw * (1 + 0.30 * local);

        drawX = ncx - cell * 0.5;
        drawY = ncy - cell * 0.5;
      }

      /* ---------- particle brightness ---------- */

      var lv = P.lv[i];

      var particleFade =
        age < 0.4 ? age / 0.4 : 1;

      if (!reduce && morph < 1) {

        var depthLight =
          0.42 + 0.58 * ((depth + 1) * 0.5);

        particleFade *=
          0.48 +
          0.52 * depthLight * (1 - morph);

        drawSize *=
          0.91 +
          0.12 * ((depth + 1) * 0.5) *
          (1 - morph);
      }

      ctx.globalAlpha = particleFade;

      var extra = (drawSize - gw) * 0.5;

      ctx.drawImage(
        atlas,
        lv * gw, 0, gw, gw,
        (drawX * dpr) - extra,
        (drawY * dpr) - extra,
        drawSize,
        drawSize
      );
    }

    ctx.globalAlpha = 1;

    /* ---------- caption ---------- */

    if (caption) {

      // Caption appears around the final portrait reveal.
      var ca = Math.min(
        1,
        Math.max(0, (t - 4.0) / 0.8)
      );

      ctx.fillStyle =
        "rgba(255,255,255," +
        (0.85 * ca).toFixed(3) +
        ")";

      ctx.font =
        "500 " +
        Math.round(Math.min(22, vw * 0.05) * dpr) +
        "px ui-monospace, Menlo, Consolas, monospace";

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      ctx.fillText(
        caption,
        (vw / 2) * dpr,
        (vh - 30) * dpr
      );
    }

    /*
      Keep the animation running continuously.

      This is important because it allows the fireworks
      to continue even after the final portrait is formed.
    */

    if (!reduce || pw > 0.001) {
      raf = requestAnimationFrame(frame);
    }
  }

  function kick() {
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }

  /* ---------- image processing options ---------- */

  function opts() {
    return {
      gam: 1.0,
      loc: 0.62,
      shp: 0.72,
      cols: window.innerWidth < 600 ? 72 : 120
    };
  }

  /* ---------- generate animation ---------- */

  function run(replay) {
    cancelAnimationFrame(raf);
    raf = 0;

    try {
      D = makeLevels(opts());

      if (!D || !D.data || !D.data.length) {
        throw new Error(
          "The image produced an empty character grid."
        );
      }

      layout();
      buildAtlas();
      build();

      /*
        Normal mode:
        Start animation from 0 seconds.

        Reduced-motion mode:
        Show the completed portrait immediately.
        4.4 seconds is required for the new animation timing.
      */

      t0 = performance.now() -
        ((replay && !reduce) ? 0 : 4400);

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

  /* ---------- resize handling ---------- */

  var timer = 0;

  window.addEventListener("resize", function () {
    if (!D || cv.hidden) return;

    clearTimeout(timer);

    timer = setTimeout(function () {
      var next = opts();

      if (D.cols !== next.cols) {
        D = makeLevels(next);
      }

      layout();
      buildAtlas();
      build();

      // Keep the completed portrait visible after resizing.
      t0 = performance.now() - 4400;

      kick();

    }, 200);
  });

  /* ---------- pointer interaction ---------- */

  function setPtr(e) {
    ptr.tx = e.clientX;
    ptr.ty = e.clientY;
    ptr.on = true;

    if (!ptr.ready) {
      ptr.x = ptr.tx;
      ptr.y = ptr.ty;
      ptr.ready = true;
    }

    if (reduce) kick();
  }

  function leavePtr() {
    ptr.on = false;

    if (reduce) kick();
  }

  cv.addEventListener("pointermove", setPtr);
  cv.addEventListener("pointerdown", setPtr);
  cv.addEventListener("pointerleave", leavePtr);

  cv.addEventListener("pointerup", function (e) {
    if (e.pointerType !== "mouse") {
      leavePtr();
    }
  });

  cv.addEventListener("pointercancel", leavePtr);

  /* ---------- automatic photo detection ---------- */

  // Supported photo formats beside index.html.
  var staticPhotoExtensions = [
    "jpg",
    "jpeg",
    "jpe",
    "jfif",
    "png",
    "webp",
    "avif",
    "heic",
    "heif",
    "heics",
    "heifs",
    "gif",
    "bmp",
    "tif",
    "tiff",
    "svg"
  ];

  async function findStaticPhoto() {

    // GitHub Pages does not expose directory listings.
    // Probe known extensions instead.

    var variants = [
      staticPhotoExtensions.map(function (ext) {
        return "photo." + ext;
      }),

      staticPhotoExtensions.map(function (ext) {
        return "photo." + ext.toUpperCase();
      })
    ];

    for (var group = 0; group < variants.length; group++) {

      var names = variants[group];

      var checks = await Promise.all(
        names.map(async function (name) {
          try {
            var response = await fetch(
              new URL(name, document.baseURI).toString(),
              {
                method: "HEAD",
                cache: "no-store"
              }
            );

            return response.ok ? name : null;

          } catch (error) {
            return null;
          }
        })
      );

      var found = checks.find(function (name) {
        return !!name;
      });

      if (found) return found;
    }

    return null;
  }

  /* ---------- load automatic photo ---------- */

  async function loadStaticPhoto() {
    var activeUrl = null;
    var photoName = null;

    try {
      photoName = await findStaticPhoto();

      if (!photoName) {
        $("#start").hidden = false;
        return;
      }

      var response = await fetch(
        new URL(photoName, document.baseURI).toString(),
        {
          cache: "no-store"
        }
      );

      if (!response.ok) {
        throw new Error(
          "Found " + photoName +
          " but could not download it (HTTP " +
          response.status + ")."
        );
      }

      var sourceBlob = await response.blob();

      if (!sourceBlob.size) {
        throw new Error(photoName + " is empty.");
      }

      var source = {
        name: photoName,
        type: sourceBlob.type || ""
      };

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

      caption = (
        document.body.getAttribute("data-caption") || ""
      ).trim();

      $("#start").hidden = true;
      $("#wallpaper").hidden = false;
      $("#new").hidden = true;

      run(true);

    } catch (error) {

      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }

      url = null;
      img = null;

      $("#wallpaper").hidden = true;
      $("#start").hidden = false;

      var message =
        error && error.message
          ? error.message
          : "Unknown image-loading error.";

      if (/heic|heif/i.test(photoName || "")) {

        setStatus(
          "A HEIC/HEIF photo was found, but it could not be converted. Check your internet connection. " +
          message,
          "error"
        );

      } else if (/\.tiff?$/i.test(photoName || "")) {

        setStatus(
          "A TIFF photo was found, but it could not be converted. Check your internet connection. " +
          message,
          "error"
        );

      } else {

        setStatus(
          "A photo file was found, but this browser could not read it. Try JPG, PNG, WebP, or a supported HEIC/HEIF/TIFF file. " +
          message,
          "error"
        );
      }
    }
  }

  // Start automatic photo detection.
  loadStaticPhoto();

})();
