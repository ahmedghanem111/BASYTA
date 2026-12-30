FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY packages ./packages
COPY apps/api ./apps/api

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @basyta/api prisma:generate
RUN pnpm --filter @basyta/api build

EXPOSE 4100
CMD ["node", "apps/api/dist/src/main.js"]
