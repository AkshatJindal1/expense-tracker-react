// Shared emulator setup for functional tests. The emulator enforces
// firestore.rules, so client-side tests act as a signed-in, allowed user.
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

export const PROJECT_ID = 'demo-expense-tracker';
// The two sign-ins allowed by firestore.rules.
export const OWNER = '4ODnhZP6JOUgdINPF8m6jW00ewM2';
export const OTHER_ALLOWED = 'YJcqnbjobCeSXJ0bT2uJCLO329r1';

const [host, port] = (
  process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'
).split(':');

export const createTestEnv = () =>
  initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port: Number(port),
      rules: readFileSync(
        new URL('../../firestore.rules', import.meta.url),
        'utf8'
      ),
    },
  });
