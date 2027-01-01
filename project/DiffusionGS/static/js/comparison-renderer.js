// One WebGL context draws the whole comparison using the paper's parallel projection.
// Matrices are row-major until passed to WebGL.
const rad = angle => angle * Math.PI / 180;
function turn(yaw, pitch, roll = 0) {
  const c = Math.cos(rad(yaw)), s = Math.sin(rad(yaw));
  const r = Math.cos(rad(pitch)), q = Math.sin(rad(pitch));
  const a = Math.cos(rad(roll)), b = Math.sin(rad(roll));
  return [
    a*c + b*q*s, -b*r, -a*s + b*q*c,
    b*c - a*q*s,  a*r, -b*s - a*q*c,
    r*s, q, r*c
  ];
}

export function homeView(row) {
  return {yaw: 30, pitch: Number(row.dataset.elevation), zoom: 1};
}

function transform(m, x, y, z) {
  return [m[0]*x + m[1]*y + m[2]*z, m[3]*x + m[4]*y + m[5]*z, m[6]*x + m[7]*y + m[8]*z];
}

function multiply(a, b) {
  return [0, 1, 2].flatMap(i => transform(a, b[i], b[i+3], b[i+6]));
}

// Match the cropped preview at the reference angle, then keep the same pivot while orbiting.
function framing(vertices, basis, width, {yaw, pitch}) {
  const m = multiply(turn(yaw, pitch), basis);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 3) {
    for (let j = 0; j < 3; ++j) {
      const x = m[j]*vertices[i] + m[3+j]*vertices[i+1] + m[6+j]*vertices[i+2];
      lo[j] = Math.min(lo[j], x);
      hi[j] = Math.max(hi[j], x);
    }
  }
  const mid = lo.map((v, j) => (v + hi[j]) / 2);
  const center = transform(m, ...mid);
  // Bound the entire orbit, including the sides that the original crop doesn't show.
  const sin = Math.sin(rad(pitch)), cos = Math.cos(rad(pitch));
  let horizontal = 0, vertical = 0;
  for (let i = 0; i < vertices.length; i += 3) {
    const [x, y, z] = transform(basis, vertices[i] - center[0], vertices[i+1] - center[1], vertices[i+2] - center[2]);
    const radius = Math.sqrt(x*x + z*z);
    horizontal = Math.max(horizontal, radius);
    vertical = Math.max(vertical, Math.abs(y) * cos + radius * sin);
  }
  const scale = Math.min(2 * width / (hi[0] - lo[0]), .84 / horizontal);
  return {center, scale, vertical};
}

const vertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec2 uv;
layout(location=2) in vec4 color;
uniform mat3 rotation;
uniform vec3 center, scale;
out vec2 st;
out vec3 tint, cameraPosition;
void main() {
  st = uv;
  tint = color.rgb;
  cameraPosition = rotation * (position - center);
  gl_Position = vec4(cameraPosition * scale, 1.);
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec2 st;
in vec3 tint, cameraPosition;
uniform sampler2D albedo;
out vec4 pixel;
void main() {
  vec3 n = normalize(cross(dFdx(cameraPosition), dFdy(cameraPosition)));
  float diffuse = max(0., dot(n, normalize(vec3(-.32, .52, .85))));
  pixel = vec4(texture(albedo, st).rgb * tint * (.76 + .28 * diffuse), 1.);
}`;

function makeProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  return program;
}

// The release GLBs each contain a single indexed primitive. OpenLRM uses vertex
// colors; the other methods embed one diffuse texture. No external assets are read.
async function decode(bytes) {
  const file = new DataView(bytes);
  if (file.getUint32(0, true) !== 0x46546c67 || file.getUint32(8, true) !== bytes.byteLength) {
    throw Error('Incomplete GLB');
  }
  const length = file.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)));
  const primitive = json.meshes[0].primitives[0];
  const attributes = primitive.attributes;
  const slice = view => new Uint8Array(bytes, 28 + length + (view.byteOffset || 0), view.byteLength);
  function read(index) {
    const spec = json.accessors[index], view = json.bufferViews[spec.bufferView];
    return {spec, data: slice(view), stride: view.byteStride || 0};
  }
  const position = read(attributes.POSITION);
  const indices = read(primitive.indices);
  if (attributes.COLOR_0 !== undefined) return {position, indices, colors: read(attributes.COLOR_0)};
  const image = json.images[0];
  const blob = new Blob([slice(json.bufferViews[image.bufferView])], {type: image.mimeType});
  // The embedded square textures are 1024 or 2048 px. Bound GPU memory for all 28 views.
  const bitmap = await createImageBitmap(blob, {resizeWidth: 1024, resizeHeight: 1024, resizeQuality: 'high'});
  return {position, indices, bitmap, uv: read(attributes.TEXCOORD_0)};
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: false});
  if (!gl) throw Error('WebGL 2 is unavailable');
  const program = makeProgram(gl);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const uniforms = {};
  for (const name of ['rotation', 'center', 'scale']) uniforms[name] = gl.getUniformLocation(program, name);
  const models = new Map();
  let pending;
  let worker, stopWorker, queued = 0;

  function disposeWorker() {
    clearTimeout(stopWorker);
    worker?.terminate();
    worker = null;
    queued = 0;
  }
  canvas.addEventListener('webglcontextlost', disposeWorker, {once: true});

  // Transfer the decoded GLB after GPU upload. No duplicate vertex buffers or
  // alternate mesh downloads are needed for the optional low-frame-rate path.
  function prepareMotion(id, vertices, indices) {
    if (!window.Worker || !window.WebAssembly) return;
    clearTimeout(stopWorker);
    if (!worker) {
      worker = new Worker(new URL('./comparison-motion.js', import.meta.url), {type: 'module'});
      worker.onerror = disposeWorker;
      worker.onmessage = ({data: {id, motion}}) => {
        const model = models.get(id);
        const buffer = gl.createBuffer();
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, motion, gl.STATIC_DRAW);
        model.motion = {count: motion.length, componentType: gl.UNSIGNED_INT, buffer};
        if (--queued === 0) stopWorker = setTimeout(disposeWorker, 5000);
      };
    }
    const ArrayType = indices.spec.componentType === gl.UNSIGNED_SHORT ? Uint16Array : Uint32Array;
    const source = new ArrayType(indices.data.buffer, indices.data.byteOffset + (indices.spec.byteOffset || 0), indices.spec.count);
    worker.postMessage({id, vertices, indices: source}, [vertices.buffer]);
    queued++;
  }

  // Don't queue expensive draws behind a slow GPU, especially during interaction.
  function ready() {
    if (!pending) return true;
    if (gl.clientWaitSync(pending, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(pending);
    pending = null;
    return true;
  }

  async function load(cell, url, signal) {
    const response = await fetch(url, {signal, credentials: 'omit'});
    if (!response.ok) throw Error('Mesh request failed');
    const {position, indices, colors, uv, bitmap} = await decode(await response.arrayBuffer());
    if (signal.aborted) { bitmap?.close(); return; }

    // Calibrate the model's local axes (yaw, pitch, roll) once, before the camera orbits.
    const basis = turn(...cell.dataset.angle.split(' ').map(Number));
    // Match the image-right axis conversion used in the Magic123 figure.
    if (cell.dataset.model.startsWith('mesh_comparison/Magic123/')) {
      for (const i of [0, 3, 6]) basis[i] *= -1;
    }
    const vertices = new Float32Array(position.data.buffer,
      position.data.byteOffset + (position.spec.byteOffset || 0), position.spec.count * 3);
    const width = parseFloat(cell.querySelector('img').style.width) / 100;
    const frame = framing(vertices, basis, width, homeView(cell.parentElement));
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    function upload(target, data) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return buffer;
    }
    for (const [slot, attr] of [position, uv, colors].entries()) {
      if (!attr) continue;
      const {spec, data, stride} = attr;
      upload(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, Number(spec.type.at(-1)), spec.componentType,
        !!spec.normalized, stride, spec.byteOffset || 0);
    }
    const buffer = upload(gl.ELEMENT_ARRAY_BUFFER, indices.data);
    gl.bindVertexArray(null);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (bitmap) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      bitmap.close();
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
        new Uint8Array([255, 255, 255, 255]));
    }
    // Mipmaps can bleed black padding into these tightly packed UV islands.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const id = cell.dataset.model;
    models.set(id, {cell, vao, texture, basis, ...frame, index: {...indices.spec, buffer}});
    try {
      prepareMotion(id, vertices, indices);
    } catch (error) {
      // Workers may be disabled by the browser. The full mesh is already usable.
      disposeWorker();
    }
  }

  function draw(phase, views, visible, useMotion) {
    const dpr = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    const width = Math.round(canvas.clientWidth * dpr), height = Math.round(canvas.clientHeight * dpr);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    gl.vertexAttrib4f(2, 1, 1, 1, 1);
    const bounds = canvas.getBoundingClientRect();
    for (const model of models.values()) {
      const {cell} = model;
      if (!visible.has(cell)) continue;
      const box = cell.getBoundingClientRect();
      const x = Math.round((box.left - bounds.left) * dpr);
      const y = Math.round((bounds.bottom - box.bottom) * dpr);
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      gl.viewport(x, y, w, h);
      gl.scissor(x, y, w, h);
      const {yaw, pitch, zoom} = views.get(cell.parentElement);
      const rotation = turn(yaw + phase, pitch);
      gl.uniformMatrix3fv(uniforms.rotation, false, multiply(rotation, model.basis));
      gl.uniform3fv(uniforms.center, model.center);
      const scale = Math.min(model.scale, .82 * h / w / model.vertical) * zoom;
      gl.uniform3f(uniforms.scale, scale, scale * w / h, -model.scale * .2);
      gl.bindTexture(gl.TEXTURE_2D, model.texture);
      gl.bindVertexArray(model.vao);
      const {count, componentType, byteOffset, buffer} = useMotion && model.motion ? model.motion : model.index;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
      gl.drawElements(gl.TRIANGLES, count, componentType, byteOffset || 0);
    }
    pending = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  return {load, ready, draw};
}
