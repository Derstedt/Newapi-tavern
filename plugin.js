export const meta = {
  apiVersion: 1,
  key: "context_preinject",
  name: { en: "Context Preinject", zh: "上下文预注入" },
  version: "1.1.0",
  author: { name: "Derstedt", url: "https://github.com/Derstedt" },
  website: "https://github.com/Derstedt/Newapi-tavern",
  description: {
    en: "Prepend saved conversations to Chat Completions and Responses requests",
    zh: "为 Chat Completions 与 Responses 请求预注入保存的对话",
  },
  configSchema: {
    type: "object",
    properties: {
      custom_role: {
        type: "string",
        title: { en: "Custom role", zh: "自定义角色" },
        description: {
          en: "Shared by messages whose role is Custom",
          zh: "供身份选择「自定义」的消息统一使用",
        },
        default: "system",
        minLength: 1,
      },
      messages: {
        type: "array",
        title: { en: "Conversation", zh: "预注入对话" },
        description: { en: "Messages in their insertion order", zh: "按顺序插入的消息" },
        default: [],
        maxItems: 512,
        items: {
          type: "object",
          title: { en: "Message", zh: "消息" },
          required: ["role", "content"],
          properties: {
            role: {
              type: "string",
              title: { en: "Role", zh: "身份" },
              enum: ["user", "assistant", "custom"],
              enumTitles: [
                { en: "user", zh: "user" },
                { en: "assistant", zh: "assistant" },
                { en: "Custom", zh: "自定义" },
              ],
              default: "user",
            },
            content: {
              type: "string",
              title: { en: "Content", zh: "正文" },
              format: "textarea",
            },
          },
        },
      },
    },
  },
  samples: [
    {
      name: { en: "Chat Completions example", zh: "Chat Completions 示例" },
      lang: "zh",
      format: "openai",
      body: { model: "example-model", messages: [{ role: "user", content: "解释一下什么是惯性" }] },
    },
    {
      name: { en: "Responses example", zh: "Responses 示例" },
      lang: "zh",
      format: "openai_responses",
      body: { model: "example-model", input: "解释一下什么是惯性" },
    },
  ],
};

export function ingress(ctx, req) {
  const chat = ctx.format === "openai" && ctx.path === "/v1/chat/completions";
  const responses = ctx.format === "openai_responses" && ctx.path === "/v1/responses";
  // A channel is present on late ingress, after upstream conversion.
  if (ctx.channel || req.form || (!chat && !responses) || !ctx.config.messages.length) {
    return { action: "continue" };
  }
  if (responses && (req.body?.previous_response_id != null || req.body?.conversation != null)) {
    return { action: "continue" };
  }
  const field = chat ? "messages" : "input";
  const items = req.body?.[field];
  const messages = ctx.config.messages.map(message =>
    message.role === "custom" ? { ...message, role: ctx.config.custom_role } : message
  );
  let ops;
  if (responses && typeof items === "string") {
    ops = [{
      op: "replace", path: "/input",
      value: [...messages, { role: "user", content: items }],
    }];
  } else {
    if (!Array.isArray(items)) return { action: "continue" };
    let position = 0;
    while (position < items.length && ["system", "developer"].includes(items[position]?.role)) {
      position++;
    }
    // Add only new text; existing items may contain host media placeholders.
    ops = messages.map((message, index) => ({
      op: "add", path: `/${field}/${position + index}`, value: message,
    }));
  }
  return { action: "continue", effects: [{ type: "json.patch", ops }] };
}
