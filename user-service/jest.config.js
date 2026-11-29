module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  // The first run downloads a MongoDB binary for the in-memory server.
  testTimeout: 60000,
};
