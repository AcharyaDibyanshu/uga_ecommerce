export interface ImageGenerationOptions {
  width?: number;
  height?: number;
  seed?: number;
  model?: string;
}

export interface GeneratedImageDescriptor {
  imagePrompt: string;
  imageUrl: string;
  provider: 'pollinations';
  generatedAt: string;
}

function stableHash(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) & 0x7fffffff;
  }
  return hash || 42;
}

export function buildPollinationsImageUrl(
  imagePrompt: string,
  options: ImageGenerationOptions = {}
): string {
  const width = options.width || 1024;
  const height = options.height || 512;
  const seed = options.seed !== undefined ? options.seed : stableHash(imagePrompt);
  const model = options.model || 'flux';
  const encodedPrompt = encodeURIComponent(imagePrompt.trim());

  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&nologo=true&model=${encodeURIComponent(model)}&seed=${seed}`;
}

export async function generateAdImage(
  imagePrompt: string,
  options: ImageGenerationOptions = {}
): Promise<GeneratedImageDescriptor> {
  const imageUrl = buildPollinationsImageUrl(imagePrompt, options);
  return {
    imagePrompt,
    imageUrl,
    provider: 'pollinations',
    generatedAt: new Date().toISOString(),
  };
}
