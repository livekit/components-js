/**
 * Linting is defined for all packages of the monorepo in the eslint-config-custom package.
 * Config is extended from /tooling/eslint-config-custom/index.js
 */
import lkCustom from 'eslint-config-lk-custom';

export default [
  { ignores: ['dist/**', 'node_modules/**', 'next-env.d.ts'] },
  ...lkCustom,
  {
    // The token route runs in the user's Next.js app, where turbo does not read its env vars.
    files: ['components/agents-ui/nextjs-api-token-route.ts'],
    rules: {
      'turbo/no-undeclared-env-vars': 'off',
    },
  },
  {
    settings: {
      react: {
        version: '19',
      },
    },
  },
];
