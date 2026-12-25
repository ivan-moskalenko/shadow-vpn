/**
 * Reusable 3D Volumetric Golden Ring (Sonic-style Torus)
 * Renders a smooth, real-thickness 3D metallic gold torus on a transparent WebGL canvas
 * rotating infinitely 360° around the vertical Y-axis with supersampled anti-aliasing.
 */
class SonicRing3D {
  constructor(container, options = {}) {
    this.container = typeof container === 'string'
      ? document.querySelector(container)
      : container;
    if (!this.container) return;

    this.periodMs = options.periodMs || 1750; // ~1.75s per full 360° rotation
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sonic-ring-canvas';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.background = 'transparent';
    this.container.appendChild(this.canvas);

    this.rafId = null;
    this.startTime = performance.now();
    this.isRunning = false;
    this._lastAngle = 0;

    this._initGL();
    this.resize();
    this._bindResize();
    this._render(0);
  }

  _initGL() {
    const gl = this.canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance'
    });

    if (!gl) {
      this._initFallback2D();
      return;
    }
    this.gl = gl;

    const vsSource = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = aPos;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;

    const fsSource = `
      precision highp float;
      varying vec2 vUv;
      uniform float uAngle;
      uniform float uPixelSize;

      mat3 rotateY(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat3(
          c, 0.0, s,
          0.0, 1.0, 0.0,
          -s, 0.0, c
        );
      }

      mat3 rotateX(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat3(
          1.0, 0.0, 0.0,
          0.0, c, -s,
          0.0, s, c
        );
      }

      // Smooth torus SDF in XY plane (hole faces Z)
      float sdTorus(vec3 p, vec2 t) {
        vec2 q = vec2(length(p.xy) - t.x, p.z);
        return length(q) - t.y;
      }

      float map(vec3 p, mat3 rot) {
        vec3 rp = rot * p;
        // Major radius 0.62, tube radius 0.175 -> zero edge clipping & real volumetric thickness
        return sdTorus(rp, vec2(0.62, 0.175));
      }

      vec3 calcNormal(vec3 p, mat3 rot) {
        const float h = 0.0012;
        const vec2 k = vec2(1.0, -1.0);
        return normalize(
          k.xyy * map(p + k.xyy * h, rot) +
          k.yyx * map(p + k.yyx * h, rot) +
          k.yxy * map(p + k.yxy * h, rot) +
          k.xxx * map(p + k.xxx * h, rot)
        );
      }

      // Studio metallic gold environment reflection
      vec3 envMap(vec3 r) {
        float y = r.y * 0.5 + 0.5;
        vec3 base = mix(vec3(0.28, 0.14, 0.02), vec3(1.0, 0.84, 0.32), smoothstep(0.08, 0.92, y));

        float band1 = smoothstep(0.35, 0.85, dot(r, normalize(vec3(0.6, 0.8, 0.5))));
        float band2 = smoothstep(0.55, 0.95, dot(r, normalize(vec3(-0.7, 0.4, 0.6))));
        float rimBand = smoothstep(0.2, 0.85, dot(r, normalize(vec3(0.0, -0.85, 0.45))));

        vec3 col = base;
        col += vec3(1.0, 0.96, 0.78) * band1 * 0.75;
        col += vec3(1.0, 0.88, 0.45) * band2 * 0.45;
        col += vec3(0.95, 0.58, 0.10) * rimBand * 0.38;
        return col;
      }

      vec4 sampleTorus(vec2 uv, mat3 rot) {
        vec3 ro = vec3(0.0, 0.0, 2.45);
        vec3 rd = normalize(vec3(uv * 1.05, -2.25));

        float t = 0.0;
        float d = 0.0;
        float minDist = 1e5;
        float minT = 0.0;
        bool hit = false;

        for (int i = 0; i < 64; i++) {
          vec3 p = ro + rd * t;
          d = map(p, rot);
          if (d < minDist) {
            minDist = d;
            minT = t;
          }
          if (d < 0.0008) {
            hit = true;
            break;
          }
          if (t > 4.2) break;
          t += d;
        }

        // Screen-space anti-aliased coverage from closest SDF approach
        float aaWidth = max(uPixelSize * 1.35, 0.003);
        float coverage = hit ? 1.0 : 1.0 - smoothstep(0.0, aaWidth, minDist);
        if (coverage <= 0.001) {
          return vec4(0.0);
        }

        vec3 pos = ro + rd * (hit ? t : minT);
        vec3 nor = calcNormal(pos, rot);
        vec3 viewDir = -rd;
        vec3 refl = reflect(-viewDir, nor);

        vec3 goldAlbedo = vec3(1.0, 0.76, 0.18);
        vec3 env = envMap(refl);

        vec3 l1 = normalize(vec3(0.65, 0.85, 0.75));
        vec3 l2 = normalize(vec3(-0.75, -0.35, 0.65));

        float diff1 = max(dot(nor, l1), 0.0);
        float diff2 = max(dot(nor, l2), 0.0);

        vec3 h1 = normalize(l1 + viewDir);
        vec3 h2 = normalize(l2 + viewDir);
        float spec1 = pow(max(dot(nor, h1), 0.0), 42.0);
        float spec2 = pow(max(dot(nor, h2), 0.0), 22.0);

        float fresnel = pow(1.0 - max(dot(nor, viewDir), 0.0), 3.0);

        vec3 col = goldAlbedo * (0.28 + 0.55 * diff1 + 0.25 * diff2);
        col = mix(col, env * goldAlbedo * 1.25, 0.62);
        col += vec3(1.0, 0.97, 0.86) * spec1 * 1.05;
        col += vec3(1.0, 0.82, 0.35) * spec2 * 0.45;
        col += vec3(1.0, 0.86, 0.38) * fresnel * 0.42;

        col = clamp(col, 0.0, 1.0);
        return vec4(col * coverage, coverage);
      }

      void main() {
        mat3 rot = rotateX(0.14) * rotateY(uAngle);

        // 4x Rotated Grid Supersampling (RGSS) for razor-smooth edges
        vec2 e = vec2(0.25, 0.75) * uPixelSize;
        vec4 c1 = sampleTorus(vUv + vec2( e.x,  e.y), rot);
        vec4 c2 = sampleTorus(vUv + vec2(-e.x, -e.y), rot);
        vec4 c3 = sampleTorus(vUv + vec2(-e.y,  e.x), rot);
        vec4 c4 = sampleTorus(vUv + vec2( e.y, -e.x), rot);

        gl_FragColor = (c1 + c2 + c3 + c4) * 0.25;
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, vsSource);
    const fs = compile(gl.FRAGMENT_SHADER, fsSource);

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1,
      -1, 1, 1, -1, 1, 1
    ]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    this.uAngle = gl.getUniformLocation(prog, 'uAngle');
    this.uPixelSize = gl.getUniformLocation(prog, 'uPixelSize');
    gl.clearColor(0, 0, 0, 0);
  }

  _initFallback2D() {
    this.ctx2d = this.canvas.getContext('2d');
    if (this.ctx2d) {
      this.ctx2d.imageSmoothingEnabled = true;
      this.ctx2d.imageSmoothingQuality = 'high';
    }
  }

  _bindResize() {
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.container);
    }
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Supersample x2 internal resolution on top of DPR for ultra-clean curves
    const supersample = 2;
    const size = Math.max(rect.width, rect.height, 38);
    const px = Math.round(size * dpr * supersample);
    if (this.canvas.width !== px || this.canvas.height !== px) {
      this.canvas.width = px;
      this.canvas.height = px;
      if (this.gl) {
        this.gl.viewport(0, 0, px, px);
      } else if (this.ctx2d) {
        this.ctx2d.imageSmoothingEnabled = true;
        this.ctx2d.imageSmoothingQuality = 'high';
      }
      this._render(this._lastAngle || 0);
    }
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    const tick = (now) => {
      if (!this.isRunning) return;
      const elapsed = (now - this.startTime) % this.periodMs;
      const angle = (elapsed / this.periodMs) * Math.PI * 2;
      this._render(angle);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.isRunning = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _render(angle) {
    this._lastAngle = angle;
    if (this.gl) {
      const gl = this.gl;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(this.uAngle, angle);
      gl.uniform1f(this.uPixelSize, 2.0 / Math.max(this.canvas.width, 1));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    } else if (this.ctx2d) {
      const ctx = this.ctx2d;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const rx = Math.max(Math.abs(Math.cos(angle)) * (w * 0.34), w * 0.08);
      const ry = w * 0.34;
      const grad = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
      grad.addColorStop(0, '#fff3b0');
      grad.addColorStop(0.45, '#f59e0b');
      grad.addColorStop(1, '#b45309');
      ctx.strokeStyle = grad;
      ctx.lineWidth = w * 0.14;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

window.SonicRing3D = SonicRing3D;
