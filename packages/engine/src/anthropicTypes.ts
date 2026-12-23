export interface AnthropicMessageResponse {
  content: Array<{ type: string; name?: string; input?: unknown; text?: string }>;
  usage: { input_tokens: number; output_tokens: number };
}

export interface ToolInputSchema {
  type: "object";
  properties?: unknown;
  required?: string[];
  [key: string]: unknown;
}

export type AnthropicContentBlock =
  { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: "image/png"; data: string } };

export interface AnthropicToolDefinition {
  name: string;
  description: string;
  input_schema: ToolInputSchema;
}

export interface AnthropicLike {
  messages: {
    create(parameters: {
      model: string;
      max_tokens: number;
      tools?: AnthropicToolDefinition[];
      tool_choice?: { type: "tool"; name: string };
      messages: Array<{ role: "user"; content: string }>;
    }): Promise<AnthropicMessageResponse>;
  };
}

export type AnthropicCreateParameters = Parameters<AnthropicLike["messages"]["create"]>[0];

export interface AnthropicVisionLike {
  messages: {
    create(
      parameters: Omit<AnthropicCreateParameters, "messages"> & {
        messages: Array<{ role: "user"; content: string | AnthropicContentBlock[] }>;
      },
    ): Promise<AnthropicMessageResponse>;
  };
}
