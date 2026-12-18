FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json ./
COPY src ./src

# The updater atomically renames the host-mounted app directory and creates
# rollback folders. The container has no Docker socket and the only writable
# host mount is local-server/web, so root here cannot reach Supabase volumes or
# the installation's .env files.
USER root
CMD ["npm", "start"]
