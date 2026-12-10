# Coolify only (compose.coolify.yaml): the Caddyfile is baked in, because Coolify does not keep
# repository files on the host, so a bind mount of ./deploy/Caddyfile finds nothing.
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY deploy/Caddyfile /etc/caddy/Caddyfile
