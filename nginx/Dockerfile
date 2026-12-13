FROM nginx:1.27-alpine

COPY default.conf.template /etc/nginx/templates/default.conf.template

ENV AUTH_RPS=5 \
    AI_RPS=10 \
    FILE_RPS=20 \
    NGINX_ENVSUBST_FILTER="^(AUTH_RPS|AI_RPS|FILE_RPS)$"

EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=3 \
  CMD wget -q --spider http://127.0.0.1/nginx-health || exit 1
