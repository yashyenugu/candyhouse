# NodeJS Version 16
    FROM node:16.18-buster-slim

# Copy Dir
COPY . ./app

# Work to Dir
WORKDIR /app

# Install Node Package
RUN yarn install

# Set Env
ENV NODE_ENV production
EXPOSE 5000

# Cmd script
# "exec" makes node the main process, so it receives SIGTERM and can shut down cleanly.
# Build output is shown only if the build fails, so a running container logs nothing but JSON.
CMD ["sh", "-c", "yarn -s build > /tmp/build.log 2>&1 || { cat /tmp/build.log; exit 1; }; exec node dist/server.js"]
