export interface EmbeddingProvider {
  modelName: string;
  embedText: (text: string) => Promise<number[]>;
}

export interface ChatGenerationResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ChatModelProvider {
  modelName: string;
  generate: (input: { systemPrompt: string; userMessage: string }) => Promise<ChatGenerationResult>;
}

/**
 * Creates a Gemini embedding client using REST fetch with a short timeout
 * so callers fall back cleanly to keyword search if Gemini is slow or down.
 */
export function createGeminiEmbeddingProvider(config: {
  apiKey: string;
  modelName: string;
  dimensions: number;
  timeoutMs?: number;
}): EmbeddingProvider {
  return {
    modelName: config.modelName,
    embedText: async (text: string): Promise<number[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 4000);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.modelName)}:embedContent?key=${encodeURIComponent(config.apiKey)}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            content: { parts: [{ text }] },
            outputDimensionality: config.dimensions
          })
        });
        if (!res.ok) {
          throw new Error(`Gemini embedding request failed (${res.status})`);
        }
        const json = (await res.json()) as { embedding?: { values?: number[] } };
        const values = json.embedding?.values;
        if (!Array.isArray(values) || values.length !== config.dimensions) {
          throw new Error("Unexpected embedding dimension from Gemini");
        }
        return values;
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

export function createGeminiChatProvider(config: {
  apiKey: string;
  modelName: string;
  timeoutMs?: number;
}): ChatModelProvider {
  return {
    modelName: config.modelName,
    generate: async (input): Promise<ChatGenerationResult> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 12_000);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.modelName)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: input.systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: input.userMessage }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 512 }
          })
        });
        if (!res.ok) {
          throw new Error(`Gemini chat request failed (${res.status})`);
        }
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        return {
          text,
          inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0
        };
      } finally {
        clearTimeout(timer);
      }
    }
  };
}
