import type { AnthropicContentBlock, AnthropicMediaContentBlock, AnthropicMediaLike, AnthropicVisionLike } from "../anthropicTypes.js";
import { ProviderRequestError } from "./providerErrors.js";

const UNSUPPORTED_MEDIA_TYPE_STATUS = 415;

function rejectVideo(content: string | AnthropicMediaContentBlock[]): string | AnthropicContentBlock[] {
  if (typeof content === "string") {
    return content;
  }
  return content.map((block) => {
    if (block.type === "video") {
      throw new ProviderRequestError("anthropic", "video input is not supported", UNSUPPORTED_MEDIA_TYPE_STATUS);
    }
    return block;
  });
}

export function adaptVisionClient(client: AnthropicVisionLike): AnthropicMediaLike {
  return {
    messages: {
      create: async (parameters) =>
        client.messages.create({
          ...parameters,
          messages: parameters.messages.map((message) => ({ role: message.role, content: rejectVideo(message.content) })),
        }),
    },
  };
}
