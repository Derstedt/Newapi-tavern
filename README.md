---
locale: en
translations:
  zh-CN: README.zh-CN.md
---
# Context Preinject

[中文说明](README.zh-CN.md)

Compose an ordered conversation in New API using `user`, `assistant` or a shared custom role, then insert it into incoming Chat Completions or Responses requests before protocol conversion.

The complete plugin is [plugin.js](plugin.js). Install it in your existing New API service. New API supplies the editor, named configurations, request routing and database storage.

| Item | Value |
| --- | --- |
| Plugin key | `context_preinject` |
| Version | `1.1.0` |
| Author | Derstedt |
| Host contract | New API `v1.0.0-rc.52`, plugin API v1 |
| Request hook | Early `ingress` |
| Supported endpoints | `/v1/chat/completions`, `/v1/responses` |

## Install and edit

1. Download [plugin.js](plugin.js) with GitHub's **Download raw file** action, or use the file from the source ZIP.
2. Sign in as the New API root administrator. Open **Plugins** (`/task-plugins`) and choose **Upload plugin** to upload the JS file. New API checks the module when installing it.
3. Open **Administrator → Request processing** (`/request-processing`), click **Add**, and choose **Context Preinject**. Give the instance a useful name, such as “Academic discussion”. Use the pencil button at the end of an existing instance's row to edit it.
4. Choose the fixed groups that should use this configuration. Leave **All requests / Global** off. Select models if the block should apply to only part of the group; an empty model list means every model in that group.
5. In **Settings**, enter a **Custom role**, such as `system` or `developer`, in its separate field. Add entries under **Conversation**, choose `user`, `assistant` or **Custom**, and enter the text. Use the up/down controls to order the conversation. Text is used as entered, including spaces and line breaks.
6. Use the editor's dry run with a Chat Completions or Responses example, then save and enable the instance.
7. Make requests with a New API token fixed to the selected group. Your existing channels must serve the requested models in that group.

Install the JS once. Create more instances when you want more sets of messages. The form permits up to 512 entries per instance; an empty list leaves requests unchanged. Schema defaults and validation are handled by New API.

A configuration contains this data; the native editor lets you maintain it without hand-editing JSON:

```json
{
  "custom_role": "system",
  "messages": [
    { "role": "user", "content": "Explain your assumptions before deriving the result." },
    { "role": "assistant", "content": "I will state the assumptions, develop the derivation, and check the result." }
  ]
}
```

The plugin does not register a model or a channel. Clients continue calling the models already configured in New API.

### Custom role

**Custom role** is a separate text field above **Conversation**, saved per instance. New instances start with `system`. Every message's **Role** dropdown has the same **Custom** option; messages using it read the shared field when the request is assembled.

For example, save this configuration:

```json
{
  "custom_role": "developer",
  "messages": [
    { "role": "custom", "content": "State the assumptions first." },
    { "role": "user", "content": "Derive conservation of energy." },
    { "role": "custom", "content": "Check the dimensions at the end." }
  ]
}
```

The three injected roles are `developer`, `user`, and `developer`. Change the shared field to `system` and save to update both messages that use **Custom**. Other instances keep their own settings.

`custom` is the placeholder stored in the configuration. Message text, including text that looks like a placeholder, stays unchanged. Enter a role name supported by your channel and upstream; the plugin writes it literally to the request's `role`. Chat Completions and Responses use the same rule.

## Multiple named configurations

Each New API request-processing instance is one independently saved configuration. Its name, enabled state, groups and model filter select where its message block applies.

| Instance | Fixed token group | Model filter | Message block |
| --- | --- | --- | --- |
| Academic discussion | `academic` | Empty: all models in the group | Assumptions and derivation |
| Writing revision | `writing` | Empty: all models in the group | Editing conventions and examples |
| FC writing revision | `fc-writing` | `example-model-fc` | Writing conventions for that alias |

The same model can use different blocks through different groups. Give each group its usual channel/model access and use a token fixed to the desired group. To keep several alternatives for the same group and model, save several instances and enable the one you want.

Model filters use the client-facing model name, with New API's `@` modifiers removed. They are exact names, not wildcard patterns. For an FC alias, enter the alias such as `example-model-fc`.

Use non-overlapping group/model selections, or enable one alternative at a time. New API executes every matching enabled instance. Each instance inserts after the consecutive leading `system` / `developer` messages present at that point. A custom role injected by an earlier instance may extend that prefix when it resolves to `system` or `developer`, so the final placement depends on the actual message order.

## Request behavior

### Chat Completions

For `/v1/chat/completions`, the plugin inserts the configured block after the consecutive `system` and `developer` messages at the beginning of `messages`.

For example, this original conversation:

```json
[
  { "role": "system", "content": "You are a helpful assistant." },
  { "role": "user", "content": "Explain conservation of energy." }
]
```

becomes:

```json
[
  { "role": "system", "content": "You are a helpful assistant." },
  { "role": "user", "content": "Explain your assumptions before deriving the result." },
  { "role": "assistant", "content": "I will state the assumptions, develop the derivation, and check the result." },
  { "role": "user", "content": "Explain conservation of energy." }
]
```

Later system/developer messages remain where the client put them. Existing messages, tool calls, tool results and media are preserved by inserting new items into the original array.

### Responses

For `/v1/responses`, both input forms are supported:

| Input | Behavior |
| --- | --- |
| String | Use the configured block followed by a user message containing the original string |
| Array | Insert after the consecutive leading system/developer messages |
| Empty array | Use the configured block |
| Missing input or another input type | Continue without injection |

The plugin keeps `instructions` and existing input items, including reasoning items, function calls/results, assistant metadata and media. Responses support depends on the channel and upstream serving that endpoint.

Requests with a non-null `previous_response_id` or `conversation` pass through without injection. Missing or null values permit injection.

A new response chain started through this plugin receives the block on its first request. Its `previous_response_id` continuations inherit that context from the upstream's stored history. Start a new chain when changing the block or selecting a different configuration; the plugin does not alter existing server-side history.

All requests referencing `conversation` pass through, including the first response sent to a newly created empty conversation. Prepopulate that conversation through the Conversations API if you use that workflow.

### Request boundaries

The plugin only handles the two endpoint/format combinations above at early ingress. It leaves other protocols, form requests and late ingress unchanged. Channel-bound instances, and instances matched only after `auto` group routing, run too late for this plugin; use fixed token groups for the intended behavior.

The plugin does not modify responses or add chat messages to the client's saved history. An ordinary client sends its own history on the next turn, and the plugin inserts the configured block into that outgoing request again. Responses server-side history follows the continuation rules above.

## Use with the FC gateway

Keep the request-processing instance on the outer request's fixed group:

| Setting | Value |
| --- | --- |
| Instance scope | Chosen fixed outer group, such as `default` or `academic` |
| Global / all requests | Off |
| Channel binding | None |
| Internal FC token group | `raw` |
| Instance groups | Exclude `raw` |
| Optional model filter | Client alias, such as `example-model-fc` |

The outer request receives the block. The FC gateway's internal request uses `raw`, which does not match this instance, so it carries the existing block onward without a second insertion.

[newapi-fc-gateway v2.1.1](https://github.com/Derstedt/newapi-fc-gateway) serves Chat Completions. Installing Context Preinject does not add a Responses route to that FC plugin. Send Responses requests through a channel that already supports Responses.

## Persistence and Docker updates

New API stores the uploaded JS in its primary database as `TaskPlugin.Source`. Named configurations are stored in the same database under the option `request_plugin_setting.instances`. Editing and saving an instance therefore uses the host's existing persistence.

### SQLite

The official Docker image uses `/data` as its working directory; the default SQLite database is `/data/one-api.db`. Preserve your existing `/data` mount when replacing or updating the New API container.

This is a fragment of the existing service, using `./data` as an example. Keep the mount source that contains your current database:

```yaml
services:
  new-api:
    volumes:
      - ./data:/data
```

If you set `SQLITE_PATH`, preserve the location you configured instead.

### MySQL or PostgreSQL

With `SQL_DSN`, the uploaded plugin and all configurations live in that primary database. Keep the existing database and its persistent volume when updating New API. The current official Compose example uses PostgreSQL with its own database volume; `/data` alone is not its database storage.

Back up the same primary database that already holds your New API settings. The plugin has no separate configuration directory to maintain.

## Cache behavior and token usage

Identical request content and configuration produce identical inserted content. Text is not trimmed, templated or decorated with timestamps, random values, version identifiers or instance names. The plugin does not change `cache_control`, `prompt_cache_key` or `prompt_cache_retention`.

A stable identical prefix preserves a condition needed for upstream prompt-cache reuse. Cache hits still depend on the provider, model, minimum cacheable length, retention and the rest of the request prefix. First enabling the plugin, editing messages, changing a custom role in use, or switching configurations changes the corresponding input. Changing the shared role field alone has no effect when no message uses **Custom**.

Injected messages are part of the input context and contribute input tokens under the channel's existing billing rules. Provider cache discounts apply according to the usage it reports.

## Call examples

Use the URL of your existing New API service and a token fixed to a configured group. Replace `YOUR_NEW_API_TOKEN` and `example-model` with your own values.

```sh
curl https://new-api.example.com/v1/chat/completions \
  -H 'Authorization: Bearer YOUR_NEW_API_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"model":"example-model","messages":[{"role":"user","content":"Explain conservation of energy."}]}'
```

```sh
curl https://new-api.example.com/v1/responses \
  -H 'Authorization: Bearer YOUR_NEW_API_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"model":"example-model","input":"Explain conservation of energy."}'
```

## Update and maintain

Upload a later plugin version with the same `context_preinject` key and activate it in New API's version controls. The named instances continue referring to that key. Save edits to an instance to apply them to new requests; start a new Responses chain when changing its injected context.

Upgrading from 1.0.x to 1.1.0 keeps existing `user` / `assistant` conversations working without recreating their instances. The new role field may appear empty when first opening an older instance. Fill it with the desired role before saving messages that use **Custom**. Leaving the field empty when saving uses the host-applied default, `system`.

To stop a configuration from applying, disable its instance. Keeping it saved makes it available for later editing or reuse.

The source uses plain JavaScript with no runtime dependencies or build step. Run the local behavior tests with Node 22:

```sh
npm test
```

Run the official host checks with the same release used by CI:

```sh
docker run --rm -v "$PWD:/workspace:ro" -w /workspace \
  calciumion/new-api:v1.0.0-rc.52 plugin lint plugin.js

docker run --rm -v "$PWD:/workspace:ro" -w /workspace \
  calciumion/new-api:v1.0.0-rc.52 \
  plugin test plugin.js --fixture fixtures/ingress.json
```

These are temporary development checks. Installation uses the running New API service. The workflow reports Node tests and host lint/fixture results in the PR checks; those checks do not install the plugin in your production instance.

## Contract references

- [New API request-processing API](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md#request-processing-part)
- [Native configuration form and validation](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md#instance-config)
- [Plugin source persistence](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/task_plugin.go) and [instance persistence](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/request_plugin.go)
- [Docker image](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/Dockerfile) and [Compose example](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/docker-compose.yml)
- [Responses conversation state](https://developers.openai.com/api/docs/guides/conversation-state) and [prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## License

[MIT](LICENSE), copyright 2026 Elian Derstedt.
