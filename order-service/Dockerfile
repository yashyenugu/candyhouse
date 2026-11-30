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
CMD ["sh", "-c", "yarn build && exec node dist/server.js"]
