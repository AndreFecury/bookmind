# Imagem da API. Contexto de build: raiz do monorepo.
#   docker build -f apps/api/Dockerfile -t bookmind-api .
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @bookmind/api...
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @bookmind/api build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
# O bundle já inclui o código; as dependências nativas/externas vêm do node_modules instalado.
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY infra/migrations ./migrations
EXPOSE 3333
USER node
CMD ["node", "dist/server.js"]
