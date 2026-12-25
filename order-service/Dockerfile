# NodeJS Version 16
    FROM node:16.18-buster-slim

# Copy Dir
COPY . ./app

# Work to Dir
WORKDIR /app

# Install Node Package
RUN yarn install

# Compile once, here, so a new container starts in seconds and does not spend CPU compiling.
RUN yarn -s build

# Set Env
ENV NODE_ENV production
EXPOSE 5000

# Cmd script
# node is the main process, so it receives SIGTERM and can shut down cleanly.
CMD ["node", "dist/server.js"]
