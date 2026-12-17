# Bunrei, from capstone-bunrei's published image, on the development stack's PostgreSQL, SeaweedFS,
# and NATS, with their published development credentials.
# See architecture/principles/development-secrets.md
FROM ghcr.io/jaimestill/capstone-bunrei:0.2.0

ENV BUNREI_DATABASE_HOST=postgres \
    BUNREI_DATABASE_NAME=bunrei \
    BUNREI_DATABASE_USER=bunrei \
    BUNREI_DATABASE_PASSWORD=bunrei \
    BUNREI_STORAGE_ENDPOINT=http://seaweedfs:8333 \
    BUNREI_STORAGE_ACCOUNT=admin \
    BUNREI_STORAGE_KEY=secret \
    BUNREI_NATS_URL=nats://nats:4222 \
    BUNREI_NATS_QUEUE_URL=nats://nats:4222 \
    BUNREI_GATEWAY_ALIASES_VISION=https://agentgateway.lab.internal/vision/v1 \
    BUNREI_GATEWAY_ALIASES_AUDIO=https://agentgateway.lab.internal/audio/v1 \
    BUNREI_GATEWAY_ALIASES_AGENT=https://agentgateway.lab.internal/agent/v1 \
    BUNREI_GATEWAY_ALIASES_EMBEDDING=https://agentgateway.lab.internal/embedding/v1

HEALTHCHECK --start-period=30s --start-interval=1s --interval=5s --timeout=3s --retries=5 \
    CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8080 && printf 'GET /readyz HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q ' 200 '"]
