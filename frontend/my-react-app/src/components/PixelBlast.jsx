import { useEffect, useRef } from 'react'
import * as THREE from 'three'

const MAX_RIPPLES = 48
const SHAPE_MAP = { square: 0, circle: 1, triangle: 2, diamond: 3 }

const VERTEX_SRC = `
void main() {
  gl_Position = vec4(position, 1.0);
}
`

const FRAGMENT_SRC = `
precision highp float;

uniform vec3  uColor;
uniform vec2  uResolution;
uniform float uTime;
uniform float uPixelSize;
uniform float uScale;
uniform float uDensity;
uniform float uPixelJitter;
uniform int   uEnableRipples;
uniform float uRippleSpeed;
uniform float uRippleThickness;
uniform float uRippleIntensity;
uniform float uEdgeFade;

uniform int   uShapeType;
const int SHAPE_SQUARE   = 0;
const int SHAPE_CIRCLE   = 1;
const int SHAPE_TRIANGLE = 2;
const int SHAPE_DIAMOND  = 3;

const int   MAX_RIPPLES = 48;

uniform vec2  uClickPos  [MAX_RIPPLES];
uniform float uClickTimes[MAX_RIPPLES];
uniform vec2  uPointerPos;
uniform float uPointerActive;
uniform float uPointerForce;
uniform float uPointerRadius;

out vec4 fragColor;

float Bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x / 2. + a.y * a.y * .75);
}
#define Bayer4(a) (Bayer2(.5*(a))*0.25 + Bayer2(a))
#define Bayer8(a) (Bayer4(.5*(a))*0.25 + Bayer2(a))

#define FBM_OCTAVES     5
#define FBM_LACUNARITY  1.25
#define FBM_GAIN        1.0

float hash11(float n){ return fract(sin(n)*43758.5453); }

float vnoise(vec3 p){
  vec3 ip = floor(p);
  vec3 fp = fract(p);
  float n000 = hash11(dot(ip + vec3(0.0,0.0,0.0), vec3(1.0,57.0,113.0)));
  float n100 = hash11(dot(ip + vec3(1.0,0.0,0.0), vec3(1.0,57.0,113.0)));
  float n010 = hash11(dot(ip + vec3(0.0,1.0,0.0), vec3(1.0,57.0,113.0)));
  float n110 = hash11(dot(ip + vec3(1.0,1.0,0.0), vec3(1.0,57.0,113.0)));
  float n001 = hash11(dot(ip + vec3(0.0,0.0,1.0), vec3(1.0,57.0,113.0)));
  float n101 = hash11(dot(ip + vec3(1.0,0.0,1.0), vec3(1.0,57.0,113.0)));
  float n011 = hash11(dot(ip + vec3(0.0,1.0,1.0), vec3(1.0,57.0,113.0)));
  float n111 = hash11(dot(ip + vec3(1.0,1.0,1.0), vec3(1.0,57.0,113.0)));
  vec3 w = fp*fp*fp*(fp*(fp*6.0-15.0)+10.0);
  float x00 = mix(n000, n100, w.x);
  float x10 = mix(n010, n110, w.x);
  float x01 = mix(n001, n101, w.x);
  float x11 = mix(n011, n111, w.x);
  float y0  = mix(x00, x10, w.y);
  float y1  = mix(x01, x11, w.y);
  return mix(y0, y1, w.z) * 2.0 - 1.0;
}

float fbm2(vec2 uv, float t){
  vec3 p = vec3(uv * uScale, t);
  float amp = 1.0;
  float freq = 1.0;
  float sum = 1.0;
  for (int i = 0; i < FBM_OCTAVES; ++i){
    sum  += amp * vnoise(p * freq);
    freq *= FBM_LACUNARITY;
    amp  *= FBM_GAIN;
  }
  return sum * 0.5 + 0.5;
}

float maskCircle(vec2 p, float cov){
  float r = sqrt(cov) * .25;
  float d = length(p - 0.5) - r;
  float aa = 0.5 * fwidth(d);
  return cov * (1.0 - smoothstep(-aa, aa, d * 2.0));
}

float maskTriangle(vec2 p, vec2 id, float cov){
  bool flip = mod(id.x + id.y, 2.0) > 0.5;
  if (flip) p.x = 1.0 - p.x;
  float r = sqrt(cov);
  float d  = p.y - r*(1.0 - p.x);
  float aa = fwidth(d);
  return cov * clamp(0.5 - d/aa, 0.0, 1.0);
}

float maskDiamond(vec2 p, float cov){
  float r = sqrt(cov) * 0.564;
  return step(abs(p.x - 0.49) + abs(p.y - 0.49), r);
}

void main(){
  float pixelSize = uPixelSize;
  vec2 fragCoord = gl_FragCoord.xy - uResolution * .5;
  float aspectRatio = uResolution.x / uResolution.y;

  vec2 pixelId = floor(fragCoord / pixelSize);
  vec2 pixelUV = fract(fragCoord / pixelSize);

  float cellPixelSize = 8.0 * pixelSize;
  vec2 cellId = floor(fragCoord / cellPixelSize);
  vec2 cellCoord = cellId * cellPixelSize;
  vec2 uv = cellCoord / uResolution * vec2(aspectRatio, 1.0);

  float base = fbm2(uv, uTime * 0.05);
  base = base * 0.5 - 0.65;

  float feed = base + (uDensity - 0.5) * 0.3;

  float speed     = uRippleSpeed;
  float thickness = uRippleThickness;
  const float dampT     = 1.0;
  const float dampR     = 10.0;

  if (uPointerActive > 0.5) {
    vec2 puv = (((uPointerPos - uResolution * .5 - cellPixelSize * .5) / (uResolution))) * vec2(aspectRatio, 1.0);
    float pr = distance(uv, puv);
    float hover = exp(-pow(pr / max(0.0001, uPointerRadius), 2.0)) * uPointerForce;
    float shimmer = (sin((uTime * 9.0) - pr * 80.0) * 0.5 + 0.5) * hover * 0.35;
    feed = max(feed, hover + shimmer);
  }

  if (uEnableRipples == 1) {
    for (int i = 0; i < MAX_RIPPLES; ++i){
      vec2 pos = uClickPos[i];
      if (pos.x < 0.0) continue;
      float cellPixelSize = 8.0 * pixelSize;
      vec2 cuv = (((pos - uResolution * .5 - cellPixelSize * .5) / (uResolution))) * vec2(aspectRatio, 1.0);
      float t = max(uTime - uClickTimes[i], 0.0);
      float r = distance(uv, cuv);
      float waveR = speed * t;
      float ring  = exp(-pow((r - waveR) / thickness, 2.0));
      float atten = exp(-dampT * t) * exp(-dampR * r);
      feed = max(feed, ring * atten * uRippleIntensity);
    }
  }

  float bayer = Bayer8(fragCoord / uPixelSize) - 0.5;
  float bw = step(0.5, feed + bayer);

  float h = fract(sin(dot(floor(fragCoord / uPixelSize), vec2(127.1, 311.7))) * 43758.5453);
  float jitterScale = 1.0 + (h - 0.5) * uPixelJitter;
  float coverage = bw * jitterScale;

  float M;
  if      (uShapeType == SHAPE_CIRCLE)   M = maskCircle (pixelUV, coverage);
  else if (uShapeType == SHAPE_TRIANGLE) M = maskTriangle(pixelUV, pixelId, coverage);
  else if (uShapeType == SHAPE_DIAMOND)  M = maskDiamond(pixelUV, coverage);
  else                                   M = coverage;

  if (uEdgeFade > 0.0) {
    vec2 norm = gl_FragCoord.xy / uResolution;
    float edge = min(min(norm.x, norm.y), min(1.0 - norm.x, 1.0 - norm.y));
    float fade = smoothstep(0.0, uEdgeFade, edge);
    M *= fade;
  }

  vec3 color = uColor;

  vec3 srgbColor = mix(
    color * 12.92,
    1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,
    step(0.0031308, color)
  );

  fragColor = vec4(srgbColor, M);
}
`

const PixelBlast = ({
  className,
  variant = 'square',
  pixelSize = 4,
  color = '#33c7ff',
  patternScale = 2,
  patternDensity = 1,
  pixelJitter = 0,
  enableRipples = true,
  rippleSpeed = 0.4,
  rippleThickness = 0.12,
  rippleIntensity = 1.5,
  speed = 0.5,
  edgeFade = 0.25,
  pointerRadius = 0.18,
  hoverStrength = 1.2,
  dragRippleRate = 32,
  clickBurst = 7,
  transparent = true,
  antialias = true
}) => {
  const containerRef = useRef(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return undefined

    let visible = true
    let clickIx = 0
    let raf = 0
    let pointerActive = false
    let pointerDown = false
    let pointerForceTarget = 0
    let lastEmitTime = 0
    let lastMoveSample = null
    const pointerPos = new THREE.Vector2(-1, -1)

    const renderer = new THREE.WebGLRenderer({
      antialias,
      alpha: true,
      powerPreference: 'high-performance'
    })

    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.cursor = 'crosshair'
    renderer.domElement.style.touchAction = 'none'
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    if (transparent) renderer.setClearAlpha(0)
    else renderer.setClearColor(0x000000, 1)

    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

    const uniforms = {
      uResolution: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uClickPos: {
        value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector2(-1, -1))
      },
      uClickTimes: { value: new Float32Array(MAX_RIPPLES) },
      uPointerPos: { value: new THREE.Vector2(-1, -1) },
      uPointerActive: { value: 0 },
      uPointerForce: { value: 0 },
      uPointerRadius: { value: pointerRadius },
      uShapeType: { value: SHAPE_MAP[variant] ?? 0 },
      uPixelSize: { value: pixelSize * renderer.getPixelRatio() },
      uScale: { value: patternScale },
      uDensity: { value: patternDensity },
      uPixelJitter: { value: pixelJitter },
      uEnableRipples: { value: enableRipples ? 1 : 0 },
      uRippleSpeed: { value: rippleSpeed },
      uRippleThickness: { value: rippleThickness },
      uRippleIntensity: { value: rippleIntensity },
      uEdgeFade: { value: edgeFade }
    }

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SRC,
      fragmentShader: FRAGMENT_SRC,
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      glslVersion: THREE.GLSL3
    })

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
    scene.add(quad)

    const clock = new THREE.Clock()

    const setSize = () => {
      const width = el.clientWidth || 1
      const height = el.clientHeight || 1
      renderer.setSize(width, height, false)
      uniforms.uResolution.value.set(renderer.domElement.width, renderer.domElement.height)
      uniforms.uPixelSize.value = pixelSize * renderer.getPixelRatio()
    }

    const clampPixelPoint = (fx, fy) => {
      const width = renderer.domElement.width || 1
      const height = renderer.domElement.height || 1
      return {
        fx: THREE.MathUtils.clamp(fx, 0, width),
        fy: THREE.MathUtils.clamp(fy, 0, height)
      }
    }

    const mapToPixels = (event) => {
      const rect = renderer.domElement.getBoundingClientRect()
      const scaleX = renderer.domElement.width / rect.width
      const scaleY = renderer.domElement.height / rect.height
      const fx = (event.clientX - rect.left) * scaleX
      const fy = (rect.height - (event.clientY - rect.top)) * scaleY
      return clampPixelPoint(fx, fy)
    }

    const emitRipple = (fx, fy, timeOffset = 0) => {
      const point = clampPixelPoint(fx, fy)
      const index = clickIx
      uniforms.uClickPos.value[index].set(point.fx, point.fy)
      uniforms.uClickTimes.value[index] = uniforms.uTime.value + timeOffset
      clickIx = (index + 1) % MAX_RIPPLES
    }

    const emitBurst = (fx, fy, burstCount = clickBurst) => {
      const width = renderer.domElement.width || 1
      const height = renderer.domElement.height || 1
      const spread = Math.max(24, Math.min(width, height) * 0.06)

      emitRipple(fx, fy)

      for (let i = 0; i < burstCount; i += 1) {
        const angle = (i / burstCount) * Math.PI * 2 + Math.random() * 0.45
        const radius = spread * (0.25 + Math.random() * 0.85)
        emitRipple(
          fx + Math.cos(angle) * radius,
          fy + Math.sin(angle) * radius,
          -Math.random() * 0.06
        )
      }
    }

    const updatePointer = (event, emitFromMove = true) => {
      const { fx, fy } = mapToPixels(event)
      pointerPos.set(fx, fy)
      uniforms.uPointerPos.value.set(fx, fy)
      pointerActive = true
      uniforms.uPointerActive.value = 1

      const now = performance.now()
      if (lastMoveSample) {
        const dx = fx - lastMoveSample.fx
        const dy = fy - lastMoveSample.fy
        const dt = Math.max(now - lastMoveSample.t, 1)
        const speedPxPerMs = Math.sqrt(dx * dx + dy * dy) / dt
        const speedBoost = THREE.MathUtils.clamp(speedPxPerMs / 1.1, 0, 1.25)
        pointerForceTarget = Math.max(pointerForceTarget, 0.5 + speedBoost * hoverStrength)

        if (emitFromMove && (now - lastEmitTime > dragRippleRate || speedPxPerMs > 1.2)) {
          emitRipple(fx, fy)
          if (speedPxPerMs > 1.7) emitRipple(fx - dx * 0.2, fy - dy * 0.2, -0.03)
          lastEmitTime = now
        }
      } else {
        pointerForceTarget = Math.max(pointerForceTarget, 0.5)
        if (emitFromMove) {
          emitRipple(fx, fy, -0.02)
          lastEmitTime = now
        }
      }

      lastMoveSample = { fx, fy, t: now }
    }

    const onPointerDown = (event) => {
      if (renderer.domElement.setPointerCapture) {
        try {
          renderer.domElement.setPointerCapture(event.pointerId)
        } catch (_) {
          // Ignore capture failures from unsupported pointers.
        }
      }
      pointerDown = true
      updatePointer(event, false)
      pointerForceTarget = Math.max(pointerForceTarget, 1.15 * hoverStrength)
      emitBurst(pointerPos.x, pointerPos.y)
    }

    const onPointerMove = (event) => {
      updatePointer(event, true)
    }

    const onPointerUp = (event) => {
      if (event?.pointerId != null && renderer.domElement.hasPointerCapture?.(event.pointerId)) {
        try {
          renderer.domElement.releasePointerCapture(event.pointerId)
        } catch (_) {
          // Ignore release failures.
        }
      }
      pointerDown = false
      pointerForceTarget = Math.max(pointerForceTarget, 0.35)
    }

    const onPointerLeave = () => {
      pointerActive = false
      pointerDown = false
      pointerForceTarget = Math.min(pointerForceTarget, 0.2)
      uniforms.uPointerActive.value = 0
      lastMoveSample = null
    }

    const onDoubleClick = (event) => {
      updatePointer(event, false)
      pointerForceTarget = Math.max(pointerForceTarget, 1.5 * hoverStrength)
      emitBurst(pointerPos.x, pointerPos.y, clickBurst + 5)
    }

    const onWindowBlur = () => {
      pointerActive = false
      pointerDown = false
      pointerForceTarget = 0
      uniforms.uPointerActive.value = 0
      lastMoveSample = null
    }

    const loop = () => {
      if (visible) {
        uniforms.uTime.value = clock.getElapsedTime() * speed

        const now = performance.now()
        if (pointerActive && pointerDown && now - lastEmitTime > dragRippleRate) {
          emitRipple(pointerPos.x, pointerPos.y, -0.01)
          lastEmitTime = now
        }

        const restingTarget = pointerActive ? (pointerDown ? 0.85 : 0.4) : 0
        pointerForceTarget = Math.max(restingTarget, pointerForceTarget * (pointerDown ? 0.955 : 0.92))
        uniforms.uPointerForce.value = THREE.MathUtils.lerp(
          uniforms.uPointerForce.value,
          pointerForceTarget,
          pointerActive ? 0.22 : 0.12
        )

        if (!pointerActive && uniforms.uPointerForce.value < 0.01) {
          uniforms.uPointerForce.value = 0
        }

        renderer.render(scene, camera)
      }
      raf = window.requestAnimationFrame(loop)
    }

    setSize()

    const resizeObserver = new ResizeObserver(setSize)
    resizeObserver.observe(el)

    const intersectionObserver = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting
      },
      { threshold: 0.1 }
    )
    intersectionObserver.observe(el)

    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true })
    renderer.domElement.addEventListener('pointerup', onPointerUp, { passive: true })
    renderer.domElement.addEventListener('pointercancel', onPointerUp, { passive: true })
    renderer.domElement.addEventListener('pointerleave', onPointerLeave)
    renderer.domElement.addEventListener('dblclick', onDoubleClick)
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('blur', onWindowBlur)
    raf = window.requestAnimationFrame(loop)

    return () => {
      window.cancelAnimationFrame(raf)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      renderer.domElement.removeEventListener('pointercancel', onPointerUp)
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave)
      renderer.domElement.removeEventListener('dblclick', onDoubleClick)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('blur', onWindowBlur)
      resizeObserver.disconnect()
      intersectionObserver.disconnect()
      quad.geometry.dispose()
      material.dispose()
      renderer.dispose()
      if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement)
    }
  }, [
    antialias,
    color,
    edgeFade,
    enableRipples,
    hoverStrength,
    patternDensity,
    patternScale,
    pixelJitter,
    pixelSize,
    pointerRadius,
    rippleIntensity,
    rippleSpeed,
    rippleThickness,
    dragRippleRate,
    clickBurst,
    speed,
    transparent,
    variant
  ])

  return <div ref={containerRef} className={className}></div>
}

export default PixelBlast
