# Secrets

Mikoshi's development-time secrets live in its committed, age-encrypted [`fnox.toml`](../fnox.toml),
following [development-time
secrets](https://github.com/standards-lab/architecture/blob/main/principles/development-secrets.md),
the one home for the convention: device keys, the offline backup, adding a device, rotating a
value, and supplying your own values in the gitignored `fnox.local.toml`. `mise secrets ls` lists
the secrets with their descriptions, with no key.

## What the file holds

| Secret | Granted to | Use |
|--------|------------|-----|
| `AI_GATEWAY_TOKEN` | `serve`, `dev`, `integration` | The model gateway key issued to consumer `mikoshi`, class `interactive`, by ai-hosting's [key procedure](https://github.com/standards-lab/ai-hosting/blob/main/docs/gateway.md#keys) |
| `BUNREI_GATEWAY_TOKEN` | `stack:up` | The model gateway key issued to consumer `mikoshi-bunrei`, class `bulk`, by ai-hosting's [key procedure](https://github.com/standards-lab/ai-hosting/blob/main/docs/gateway.md#keys) |

Each granted task copies `AI_GATEWAY_TOKEN` into `MIKOSHI_EMBEDDING_TOKEN` and
`MIKOSHI_AGENT_TOKEN`, each when it is unset, so the service, and the integration tier's live
tests, send it as the embedding endpoint's and the agent endpoint's bearer token
([Search](search.md#configuration), [Chat](chat.md#configuration)). A token variable you export
yourself takes precedence over the copy, and either, being an environment variable, overrides a
token in `secrets.json`. The key admits requests to agentgateway, the model gateway,
once the gateway has loaded the key list that holds its hash. Its HTTPS certificate comes from the
lab's own CA, which the host must trust.

The file encrypts to two recipients, `laptop` and `backup`. Without a key that decrypts it, fnox
warns and leaves each secret's variable unset. `serve`, `dev`, and `integration` then run as they
would without `AI_GATEWAY_TOKEN`: the service sends no token, and an endpoint that requires one
answers each search's embedding request with an error, so the search ranks lexically only, and
each model call with an error, so each answer ends with `model_error`.

`mise run stack:up` gives `BUNREI_GATEWAY_TOKEN` to the development stack's Bunrei as its
`AI_GATEWAY_TOKEN`, the bearer token of its model calls through the gateway. Unlike the tasks above,
`stack:up` needs it: without a key that decrypts it, Bunrei fails its startup and `stack:up`
reports it ([Stack](stack.md#bunrei-in-the-development-stack)). To use your own, get a bulk key
issued by ai-hosting's [key procedure](https://github.com/standards-lab/ai-hosting/blob/main/docs/gateway.md#keys),
or use any key the endpoint accepts, and set it as `BUNREI_GATEWAY_TOKEN` in `fnox.local.toml` or
export it.

## The check's lint

`mise run check` runs [`scripts/check/secrets.sh`](../scripts/check/secrets.sh), which
applies the `lint-secrets` rules that the principle lists under [Adding secrets to a
repository](https://github.com/standards-lab/architecture/blob/main/principles/development-secrets.md#adding-secrets-to-a-repository).

## The live embedding test

`TestEmbedding_LiveEndpointServesTheActiveSpace`, in the integration tier, runs only when
`MIKOSHI_INTEGRATION_EMBEDDING` names a live OpenAI-compatible embedding endpoint's base URL,
and skips otherwise; `mise run integration` leaves it unset. The test reads the active embedding
space's model, dimensions, and query prefix from a migrated throwaway database, and expects the
space to have 1,024 dimensions. It sends the model name `MIKOSHI_EMBEDDING_MODEL` holds, or
`embedding`, the name of the gateway's alias, when that is unset
([Search](search.md#configuration)). With `MIKOSHI_EMBEDDING_TOKEN` as the bearer token, it
lists the endpoint's models and expects the entry under that name to have the active space's
model as its `root`, embeds the prefixed query directly and expects a vector of 1,024
dimensions, then runs the service against the endpoint with that model name and token and
expects a search to rank semantically. To run it against the gateway's embedding alias:

```sh
MIKOSHI_INTEGRATION_EMBEDDING=https://agentgateway.lab.internal/embedding/v1 mise run integration
```

## The live agent tests

The integration tier's five live agent tests run only when `MIKOSHI_INTEGRATION_AGENT` names a
live OpenAI-compatible endpoint's base URL serving the agent model, and skip otherwise; `mise run
integration` leaves it unset. Each sends the model name `MIKOSHI_AGENT_MODEL` holds, or `agent`,
the name of the gateway's alias, when that is unset, with `MIKOSHI_AGENT_TOKEN` as the bearer token
([Chat](chat.md#configuration)). `TestAgent_LiveEndpointCompletesAToolCall` runs the service
against the endpoint and expects a message's answer to call the `list` tool, read its output, and
end with `done`. `TestAgent_LiveEndpointAcceptsAUserMessageAfterToolOutputs` calls the endpoint
directly with a person's message placed after a tool's output, as a queued message is delivered
([Chat](chat.md#messages-and-the-queue)), and expects the model to answer it.
`TestAgent_LiveEndpointExtractsSchemaConformingJSONIntoAnAnalysis` expects an `extract` call that
saves an analysis whose JSON its schema holds ([Chat](chat.md#extraction)).
`TestAgent_LiveEndpointStopsOnStartSubagentAndItsApprovalSavesItInTheTarget` expects a message
to stop with `interaction_required` on a `start_subagent` call naming its target by path, and an
approval through the decisions route to resume it to `done` with a markdown analysis placed in
the target ([Chat](chat.md#sub-agents)).
`TestAgent_LiveEndpointStartsTwoAllowedSubAgentsThatRunTogetherAndSaveAnAnalysisInEachTarget`
allows `start_subagent` on two targets and expects a message asking for an analysis of each to
start a sub-agent on both before either finishes, save an analysis in each target, and end with
`done`. To run them against the gateway's agent alias:

```sh
MIKOSHI_INTEGRATION_AGENT=https://agentgateway.lab.internal/agent/v1 mise run integration
```
