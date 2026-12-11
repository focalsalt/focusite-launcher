FROM node:22-slim
WORKDIR /app
COPY proxy.mjs package.json ./
USER node
CMD ["node", "proxy.mjs"]
