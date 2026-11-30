module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  setupFilesAfterEnv: ['<rootDir>/src/test/setup/local-ports.ts'],
  roots: ['<rootDir>/src'],
  // The first run downloads a MongoDB binary for the in-memory server.
  testTimeout: 60000,
};
