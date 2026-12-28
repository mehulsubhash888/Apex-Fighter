/**
 * Minimal structural WebGPU interfaces so the project compiles cleanly under strict
 * TypeScript without installing external @webgpu/types.
 */
export interface GpuBufferLike {
  readonly size: number;
  destroy(): void;
}

export interface GpuTextureViewLike {
  readonly __brand?: 'GPUTextureView';
}

export interface GpuTextureLike {
  createView(desc?: unknown): GpuTextureViewLike;
  destroy(): void;
}

export interface GpuQueueLike {
  writeBuffer(
    buffer: GpuBufferLike,
    bufferOffset: number,
    data: ArrayBufferView,
    dataOffset?: number,
    size?: number,
  ): void;
  writeTexture(
    destination: { texture: GpuTextureLike; mipLevel?: number; origin?: { x: number; y: number; z?: number } },
    data: ArrayBufferView,
    dataLayout: { bytesPerRow: number; rowsPerImage?: number },
    size: { width: number; height: number; depthOrArrayLayers?: number },
  ): void;
  submit(commandBuffers: readonly unknown[]): void;
}

export interface GpuRenderPassLike {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  setVertexBuffer(slot: number, buffer: GpuBufferLike): void;
  setIndexBuffer(buffer: GpuBufferLike, indexFormat: 'uint16' | 'uint32'): void;
  draw(vertexCount: number, instanceCount?: number, firstVertex?: number, firstInstance?: number): void;
  drawIndexed(
    indexCount: number,
    instanceCount?: number,
    firstIndex?: number,
    baseVertex?: number,
    firstInstance?: number,
  ): void;
  end(): void;
}

export interface GpuCommandEncoderLike {
  beginRenderPass(desc: unknown): GpuRenderPassLike;
  finish(): unknown;
}

export interface GpuPipelineLike {
  getBindGroupLayout(index: number): unknown;
}

export interface GpuDeviceLike {
  readonly queue: GpuQueueLike;
  createShaderModule(desc: { label?: string; code: string }): unknown;
  createBuffer(desc: { label?: string; size: number; usage: number }): GpuBufferLike;
  createTexture(desc: {
    label?: string;
    size: { width: number; height: number; depthOrArrayLayers?: number };
    format: string;
    usage: number;
    mipLevelCount?: number;
  }): GpuTextureLike;
  createSampler(desc?: unknown): unknown;
  createRenderPipeline(desc: unknown): GpuPipelineLike;
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): GpuCommandEncoderLike;
  addEventListener?(type: string, listener: (ev: { error?: { message?: string } }) => void): void;
}

export interface GpuCanvasContextLike {
  configure(desc: { device: GpuDeviceLike; format: string; alphaMode?: string }): void;
  getCurrentTexture(): GpuTextureLike;
}

export interface GpuAdapterLike {
  requestDevice(): Promise<GpuDeviceLike>;
}

export interface NavigatorGpuLike {
  requestAdapter(): Promise<GpuAdapterLike | null>;
  getPreferredCanvasFormat(): string;
}

export const GPU_BUFFER_USAGE = {
  VERTEX: 0x0020,
  INDEX: 0x0010,
  UNIFORM: 0x0040,
  COPY_DST: 0x0008,
} as const;

export const GPU_TEXTURE_USAGE = {
  COPY_DST: 0x0002,
  TEXTURE_BINDING: 0x0004,
  RENDER_ATTACHMENT: 0x0010,
} as const;
