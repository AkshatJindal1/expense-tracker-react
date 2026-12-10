import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.js'],
        },
      },
      {
        test: {
          name: 'functional',
          include: ['tests/functional/**/*.test.js'],
          // Talks to the Firestore emulator; give network calls room.
          testTimeout: 20000,
          hookTimeout: 20000,
        },
      },
    ],
  },
});
