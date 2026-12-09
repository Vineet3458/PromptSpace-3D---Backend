export type Generation3dMode = "text-to-3d" | "image-to-3d";
export type Generation3dProviderId = "huggingface-gradio" | "procedural-glb";

export interface Generate3dModelInput {
  mode: Generation3dMode;
  prompt: string;
  imageDataUrl?: string;
  signal?: AbortSignal;
}

export interface Generate3dRawOutput {
  glbBuffer: Buffer;
  providerId: Generation3dProviderId;
  modelName: string;
  source: string;
  license: string;
  attribution: string;
  warnings: string[];
}

export interface Model3dProvider {
  readonly id: Generation3dProviderId;
  generateGlb(input: Generate3dModelInput): Promise<Generate3dRawOutput>;
}
