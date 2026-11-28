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

Each granted task copies `AI_GATEWAY_TOKEN` into `MIKOSHI_EMBEDDING_TOKEN` when that is unset,
so the service, and the integration tier's live embedding test, send it as the embedding
endpoint's bearer token ([Search](search.md#configuration)). A `MIKOSHI_EMBEDDING_TOKEN` you
export yourself takes precedence over the copy, and either, being an environment variable,
overrides a token in `secrets.json`. The key admits requests to Torii, ai-hosting's model gateway
on gb10-2, once gb10-2 has rendered the key list that holds its hash.

The file encrypts to two recipients, `laptop` and `backup`. Without a key that decrypts it, fnox
warns and leaves the variable unset, and the tasks run as they would without it: the service
sends no token, and an endpoint that requires one answers each search's embedding request with
an error, so the search ranks lexically only.

## The check's lint

`mise run check` runs [`scripts/lint-secrets.sh`](../scripts/lint-secrets.sh), which reads the
file without a key and refuses a secret with no description, an age-provider value that is not
age ciphertext, a tracked file holding an age secret key, and a `fnox.local.toml` or
`.fnox.local.toml` that git doesn't ignore or that is tracked. It needs git, jq, and the pinned
yq.

## The live embedding test

`TestEmbedding_LiveEndpointServesTheActiveSpace`, in the integration tier, runs only when
`MIKOSHI_INTEGRATION_EMBEDDING` names a live OpenAI-compatible embedding endpoint's base URL,
and skips otherwise; `mise run integration` leaves it unset. The test reads the active embedding
space's model, dimensions, and query prefix from a migrated throwaway database, and expects the
space to have 1,024 dimensions. It sends the model name `MIKOSHI_EMBEDDING_MODEL` holds, or
`embedding`, the name of Torii's alias, when that is unset
([Search](search.md#configuration)). With `MIKOSHI_EMBEDDING_TOKEN` as the bearer token, it
lists the endpoint's models and expects the entry under that name to have the active space's
model as its `root`, embeds the prefixed query directly and expects a vector of 1,024
dimensions, then runs the service against the endpoint with that model name and token and
expects a search to rank semantically. To run it against Torii's embedding alias:

```sh
MIKOSHI_INTEGRATION_EMBEDDING=http://gb10-2:3000/embedding/v1 mise run integration
```
