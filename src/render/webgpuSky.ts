import type { AtmosphereState, QuatTuple } from '../../shared/StateSnapshot';

/** Minimal structural WebGPU types so Phase 1 compiles strictly without external @webgpu/types. */
interface GpuQueueLike {
  writeBuffer(buffer: unknown, bufferOffset: number, data: ArrayBufferView): void;
  submit(commandBuffers: readonly unknown[]): void;
}
interface GpuDeviceLike {
  readonly queue: GpuQueueLike;
  createShaderModule(desc: { code: string }): unknown;
  createBuffer(desc: { size: number; usage: number }): unknown;
  createRenderPipeline(desc: unknown): unknown;
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): {
    beginRenderPass(desc: unknown): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, bindGroup: unknown): void;
      draw(vertexCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
}
interface GpuCanvasContextLike {
  configure(desc: { device: GpuDeviceLike; format: string; alphaMode?: string }): void;
  getCurrentTexture(): { createView(): unknown };
}
interface GpuAdapterLike {
  requestDevice(): Promise<GpuDeviceLike>;
}
interface NavigatorGpuLike {
  requestAdapter(): Promise<GpuAdapterLike | null>;
  getPreferredCanvasFormat(): string;
}

const GPU_BUFFER_USAGE_UNIFORM = 0x0040;
const GPU_BUFFER_USAGE_COPY_DST = 0x0008;

/** Single-pass linear HDR Rayleigh + Mie scattering sky dome with ACES filmic tone mapping. */
const SKY_SHADER_WGSL = /* wgsl */ `
struct SkyUniforms {
  quat : vec4<f32>,
  sunDir : vec4<f32>,
  params : vec4<f32>, // x=turbidity, y=humidity, z=aspect, w=timeOfDayHours
};

@group(0) @binding(0) var<uniform> u : SkyUniforms;

struct VsOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
};

@vertex
fn vsMain(@builtin(vertex_index) idx : u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = positions[idx];
  var out : VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = p;
  return out;
}

fn rotateByQuat(q : vec4<f32>, v : vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn acesFilm(x : vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fsMain(in : VsOut) -> @location(0) vec4<f32> {
  let aspect = max(u.params.z, 0.1);
  let localDir = normalize(vec3<f32>(in.uv.x * aspect * 0.72, in.uv.y * 0.72, -1.0));
  let ray = normalize(rotateByQuat(u.quat, localDir));
  let sunDir = normalize(u.sunDir.xyz);

  let elev = clamp(ray.y, -1.0, 1.0);
  let sunElev = clamp(sunDir.y, -1.0, 1.0);
  let cosTheta = clamp(dot(ray, sunDir), -1.0, 1.0);

  // Rayleigh phase 3/(16*pi)*(1+cos^2) + anisotropic Henyey-Greenstein Mie phase.
  let rayleighPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
  let g = 0.76;
  let g2 = g * g;
  let mieDenom = pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  let miePhase = ((1.0 - g2) / (4.0 * 3.14159265)) / mieDenom;

  let dayFactor = smoothstep(-0.18, 0.25, sunElev);
  let twilight = smoothstep(-0.22, 0.05, sunElev) * (1.0 - smoothstep(0.05, 0.35, sunElev));

  let horizonOpt = exp(-max(elev, 0.0) * 5.2);
  let rayleighCoeff = vec3<f32>(0.19, 0.44, 0.96);
  let sunsetTint = mix(vec3<f32>(1.0, 0.96, 0.9), vec3<f32>(1.25, 0.48, 0.18), twilight);
  let mieStrength = clamp(0.06 * u.params.x * (0.65 + 0.35 * u.params.y), 0.02, 0.8);

  var sky = rayleighCoeff * (0.32 + 1.15 * horizonOpt) * (0.55 + rayleighPhase * 4.2) * dayFactor * sunsetTint;
  sky += vec3<f32>(1.0, 0.82, 0.62) * miePhase * mieStrength * (0.25 + 0.75 * horizonOpt) * dayFactor;
  // Crisp solar disc + subtle aureole.
  let sunDisc = smoothstep(0.99935, 0.99985, cosTheta) * step(-0.02, sunElev);
  sky += vec3<f32>(18.0, 14.0, 10.0) * sunDisc;

  // Ground hemisphere subtle aerial perspective tint below horizon.
  let groundMask = smoothstep(0.015, -0.04, elev);
  let groundCol = mix(vec3<f32>(0.14, 0.20, 0.26), vec3<f32>(0.04, 0.06, 0.09), clamp(-elev * 2.5, 0.0, 1.0)) * (0.12 + 0.88 * dayFactor);
  let colorHdr = mix(sky, groundCol, groundMask) + vec3<f32>(0.008, 0.015, 0.032) * (1.0 - dayFactor);

  let mapped = acesFilm(colorHdr * 1.15);
  let srgb = pow(mapped, vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
`;

export interface WebGpuSkyRenderer {
  readonly backend: 'webgpu';
  render(
    quat: QuatTuple,
    atmosphere: AtmosphereState,
    width: number,
    height: number,
  ): void;
}

export async function tryCreateWebGpuSkyRenderer(
  canvas: HTMLCanvasElement,
): Promise<WebGpuSkyRenderer | null> {
  const gpu = (navigator as unknown as { gpu?: NavigatorGpuLike }).gpu;
  if (!gpu) return null;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    const ctx = canvas.getContext('webgpu') as unknown as GpuCanvasContextLike | null;
    if (!ctx) return null;

    const format = gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'opaque' });

    const shader = device.createShaderModule({ code: SKY_SHADER_WGSL });
    const uniformBuffer = device.createBuffer({
      size: 48,
      usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
    });
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: shader, entryPoint: 'vsMain' },
      fragment: {
        module: shader,
        entryPoint: 'fsMain',
        targets: [{ format }],
      },
      primitive: { topology: 'triangle-list' },
    }) as { getBindGroupLayout(index: number): unknown };

    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
    });

    const uniformData = new Float32Array(12);

    return {
      backend: 'webgpu',
      render(quat, atmosphere, width, height) {
        uniformData[0] = quat[0];
        uniformData[1] = quat[1];
        uniformData[2] = quat[2];
        uniformData[3] = quat[3];
        uniformData[4] = atmosphere.sunDirection[0];
        uniformData[5] = atmosphere.sunDirection[1];
        uniformData[6] = atmosphere.sunDirection[2];
        uniformData[7] = 0;
        uniformData[8] = atmosphere.turbidity;
        uniformData[9] = atmosphere.humidity;
        uniformData[10] = width / Math.max(1, height);
        uniformData[11] = atmosphere.timeOfDayHours;

        device.queue.writeBuffer(uniformBuffer, 0, uniformData);
        const encoder = device.createCommandEncoder();
        const view = ctx.getCurrentTexture().createView();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view,
              clearValue: { r: 0.02, g: 0.04, b: 0.08, a: 1.0 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
      },
    };
  } catch {
    return null;
  }
}
