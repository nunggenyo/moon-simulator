/** GLSL shaders: semua pencahayaan datang daripada satu arah Matahari (uSunDir). Tiada cahaya ambien. */

/**
 * Pecahan cahaya Matahari yang masih sampai ke titik P apabila sebuah sfera (pusat C, jejari Rc)
 * berada di antara P dan Matahari (pusat S, jejari Rs). Dikira sebagai luas cakera Matahari yang
 * tidak bertindih dengan cakera penghalang seperti yang dilihat dari P — ini memberi umbra, penumbra
 * dan antumbra yang betul untuk gerhana Matahari (penghalang = Bulan) dan gerhana Bulan (penghalang = Bumi).
 * Dikira dalam sudut ternormal kepada jejari sudut Matahari supaya stabil dalam float32.
 */
const occlusionGlsl = /* glsl */ `
const float PI_OCC = 3.14159265;
float discOverlapN(float r2, float d) { // cakera 1 berjejari 1, cakera 2 berjejari r2, jarak pusat d
  if (d >= 1.0 + r2) return 0.0;
  if (d <= abs(1.0 - r2)) { float r = min(1.0, r2); return PI_OCC * r * r; }
  float c1 = clamp((d * d + 1.0 - r2 * r2) / (2.0 * d), -1.0, 1.0);
  float c2 = clamp((d * d + r2 * r2 - 1.0) / (2.0 * d * r2), -1.0, 1.0);
  float k = 0.5 * sqrt(max((-d + 1.0 + r2) * (d + 1.0 - r2) * (d - 1.0 + r2) * (d + 1.0 + r2), 0.0));
  return acos(c1) + r2 * r2 * acos(c2) - k;
}
float sunVisibility(vec3 P, vec3 S, float Rs, vec3 C, float Rc) {
  vec3 ds = S - P;
  vec3 dc = C - P;
  float ls = length(ds);
  float lc = length(dc);
  if (lc >= ls) return 1.0; // penghalang berada di belakang Matahari
  vec3 us = ds / ls;
  vec3 uc = dc / lc;
  float angS = asin(min(Rs / ls, 1.0));
  float angC = asin(min(Rc / lc, 1.0));
  float sep = atan(length(cross(us, uc)), dot(us, uc));
  return 1.0 - discOverlapN(angC / angS, sep / angS) / PI_OCC;
}
`;

export const earthVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const earthFrag = /* glsl */ `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uSpec;
uniform vec3 uSunDir;
uniform vec3 uSunPos;   // kedudukan & jejari Matahari yang dipaparkan
uniform float uSunRad;
uniform vec3 uMoonPos;  // kedudukan & jejari Bulan yang dipaparkan (penghalang: gerhana Matahari)
uniform float uMoonRad;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
${occlusionGlsl}
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndl = dot(N, L);

  // Gerhana Matahari: pecahan cakera Matahari yang tidak dihalang Bulan (1 = cahaya penuh, 0 = umbra)
  float vis = ndl > 0.0 ? sunVisibility(vWorldPos, uSunPos, uSunRad, uMoonPos, uMoonRad) : 1.0;

  vec3 dayCol = texture2D(uDay, vUv).rgb;
  vec3 nightCol = texture2D(uNight, vUv).rgb;
  float spec = texture2D(uSpec, vUv).r;

  // Siang: Lambert dengan peralihan lembut di terminator
  float diff = max(ndl, 0.0);
  float dayMask = smoothstep(-0.06, 0.10, ndl);
  vec3 lit = dayCol * pow(diff, 0.85) * 1.25 * vis;

  // Kilau lautan (hanya di sebelah siang)
  vec3 H = normalize(L + V);
  float s = pow(max(dot(N, H), 0.0), 70.0) * spec * 0.55 * step(0.0, ndl);

  // Senja: jalur jingga nipis di sepanjang terminator
  float twi = exp(-pow(ndl / 0.07, 2.0)) * step(-0.0001, ndl + 0.12);
  vec3 col = lit + vec3(1.0, 0.92, 0.80) * s + dayCol * vec3(1.0, 0.45, 0.2) * twi * 0.18 * vis;

  // Malam: hanya lampu bandar yang malap, tiada glow
  col += nightCol * vec3(1.0, 0.82, 0.55) * 0.55 * (1.0 - dayMask);

  // Atmosfera sangat nipis, hanya di bahagian siang
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.5);
  col += vec3(0.20, 0.42, 0.95) * fres * 0.45 * smoothstep(-0.05, 0.35, ndl) * vis;

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export const moonVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
void main() {
  vUv = uv;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const moonFrag = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSunDir;      // arah dari Bulan ke Matahari
uniform vec3 uMoonCenter;  // kedudukan Bulan yang dipaparkan (unit 1000 km, Bumi di asal)
uniform float uMoonRad;    // jejari Bulan yang dipaparkan
uniform vec3 uSunPos;      // kedudukan & jejari Matahari yang dipaparkan
uniform float uSunRad;
uniform float uEarthRad;   // jejari bayang Bumi (penghalang: gerhana Bulan)
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
${occlusionGlsl}
void main() {
  vec3 N = normalize(vN);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(cameraPosition - vW);
  float nl = dot(N, L);
  float nv = max(dot(N, V), 0.03);

  // Gabungan Lambert + Lommel-Seeliger (regolith Bulan): terminator jelas, cakera penuh hampir rata
  float lam = max(nl, 0.0);
  float ls = nl > 0.0 ? 2.0 * nl / (nl + nv) : 0.0;
  float I = mix(lam, ls, 0.7);

  vec3 albedo = texture2D(uMap, vUv).rgb;
  vec3 col = albedo * I * 1.9;

  // Bayang Bumi (gerhana Bulan): pecahan cakera Matahari yang masih kelihatan dari titik ini
  // (umbra = 0, penumbra = antara 0 dan 1); Bumi berada di asal
  vec3 P = uMoonCenter + N * uMoonRad;
  float sh = sunVisibility(P, uSunPos, uSunRad, vec3(0.0), uEarthRad);
  col *= mix(vec3(0.10, 0.025, 0.01), vec3(1.0), sh);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export const sunVert = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
varying vec3 vP;
void main() {
  vP = position;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const sunFrag = /* glsl */ `
uniform float uTime;
varying vec3 vN;
varying vec3 vW;
varying vec3 vP;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
                 mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                 mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float mu = max(dot(N, V), 0.0);
  float n = 0.0;
  float a = 0.5;
  vec3 q = vP * 6.0 + vec3(uTime * 0.02);
  for (int i = 0; i < 4; i++) { n += a * noise(q); q *= 2.1; a *= 0.5; }
  vec3 c1 = vec3(1.0, 0.45, 0.06);
  vec3 c2 = vec3(1.0, 0.86, 0.45);
  vec3 col = mix(c1, c2, smoothstep(0.25, 0.8, n));
  float limb = 0.35 + 0.65 * pow(mu, 0.45);
  col *= limb * 1.25;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;
