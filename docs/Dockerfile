# Production image for readable.pollium.io, built by Quantum on each push to main from the
# repository's root, since the docs install from the workspace's one lockfile. Quantum builds
# through the Docker API without BuildKit, so this sticks to plain Dockerfile syntax.
#
# One stage on purpose: next.config.mjs goes through fumadocs-mdx, which compiles source.config.ts
# again when `next start` loads it, so the server needs the sources it was built from.

FROM node:24-bookworm-slim
WORKDIR /app
RUN npm install -g pnpm@10.33.0

# postinstall runs fumadocs-mdx, which loads source.config.ts, so the sources go in first.
COPY . .
RUN pnpm install --frozen-lockfile --filter docs
RUN pnpm --filter docs build

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
EXPOSE 3000
WORKDIR /app/docs
CMD ["pnpm", "start"]
