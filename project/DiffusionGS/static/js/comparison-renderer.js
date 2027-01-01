// One WebGL context draws a row of seven meshes, using the paper's parallel projection.
// Matrices are row-major until passed to WebGL.
const rad = angle => angle * Math.PI / 180;
function turn(yaw, pitch) {
  const c = Math.cos(rad(yaw)), s = Math.sin(rad(yaw));
  const r = Math.cos(rad(pitch)), q = Math.sin(rad(pitch));
  return [c, 0, -s, -q*s, r, -q*c, r*s, q, r*c];
}

function transform(m, x, y, z) {
  return [m[0]*x + m[1]*y + m[2]*z, m[3]*x + m[4]*y + m[5]*z, m[6]*x + m[7]*y + m[8]*z];
}

function multiply(a, b) {
  return [0, 1, 2].flatMap(i => transform(a, b[i], b[i+3], b[i+6]));
}

// Match the cropped preview at the reference angle, then keep the same pivot while orbiting.
function framing(vertices, basis, width) {
  const m = multiply(turn(30, 10), basis);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 3) {
    for (let j = 0; j < 3; ++j) {
      const x = m[j]*vertices[i] + m[3+j]*vertices[i+1] + m[6+j]*vertices[i+2];
      lo[j] = Math.min(lo[j], x);
      hi[j] = Math.max(hi[j], x);
    }
  }
  const mid = lo.map((v, j) => (v + hi[j]) / 2);
  return {center: transform(m, ...mid), scale: 2 * width / (hi[0] - lo[0])};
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
  const bitmap = await createImageBitmap(blob);
  return {position, indices, bitmap, uv: read(attributes.TEXCOORD_0)};
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: true});
  if (!gl) throw Error('WebGL 2 is unavailable');
  const program = makeProgram(gl);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const uniforms = {};
  for (const name of ['rotation', 'center', 'scale']) uniforms[name] = gl.getUniformLocation(program, name);
  const models = new Map();

  async function load(cell, url, signal) {
    const response = await fetch(url, {signal, credentials: 'omit'});
    if (!response.ok) throw Error('Mesh request failed');
    const {position, indices, colors, uv, bitmap} = await decode(await response.arrayBuffer());
    if (signal.aborted) { bitmap?.close(); return; }

    const basis = turn(...cell.dataset.angle.split(' ').map(Number));
    // Match the image-right axis conversion used in the Magic123 figure.
    if (cell.dataset.model.startsWith('mesh_comparison/Magic123/')) {
      for (const i of [0, 3, 6]) basis[i] *= -1;
    }
    const vertices = new Float32Array(position.data.buffer,
      position.data.byteOffset + (position.spec.byteOffset || 0), position.spec.count * 3);
    const frame = framing(vertices, basis, parseFloat(cell.querySelector('img').style.width) / 100);
    const vao = gl.createVertexArray(), buffers = [];
    gl.bindVertexArray(vao);
    function upload(target, data) {
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
    }
    for (const [slot, attr] of [position, uv, colors].entries()) {
      if (!attr) continue;
      const {spec, data, stride} = attr;
      upload(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, Number(spec.type.at(-1)), spec.componentType,
        !!spec.normalized, stride, spec.byteOffset || 0);
    }
    upload(gl.ELEMENT_ARRAY_BUFFER, indices.data);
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
    models.set(cell, {vao, buffers, texture, basis, ...frame, index: indices.spec});
  }

  function draw(yaw, pitch, zoom) {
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
    const rotation = turn(yaw, pitch);
    for (const [cell, model] of models) {
      const x = Math.round(cell.offsetLeft * dpr), w = Math.round(cell.offsetWidth * dpr);
      gl.viewport(x, 0, w, height);
      gl.scissor(x, 0, w, height);
      gl.uniformMatrix3fv(uniforms.rotation, false, multiply(rotation, model.basis));
      gl.uniform3fv(uniforms.center, model.center);
      const scale = model.scale * zoom;
      gl.uniform3f(uniforms.scale, scale, scale * w / height, -model.scale * .2);
      gl.bindTexture(gl.TEXTURE_2D, model.texture);
      gl.bindVertexArray(model.vao);
      const {count, componentType, byteOffset} = model.index;
      gl.drawElements(gl.TRIANGLES, count, componentType, byteOffset || 0);
    }
  }

  function clear() {
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    for (const {vao, buffers, texture} of models.values()) {
      gl.deleteVertexArray(vao);
      gl.deleteTexture(texture);
      for (const buffer of buffers) gl.deleteBuffer(buffer);
    }
    models.clear();
    gl.disable(gl.SCISSOR_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  return {load, draw, clear};
}
