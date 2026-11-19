import base from '@authaas/config/eslint';

export default [
  ...base,
  {
    files: ['src/modules/**/*.ts'],
    rules: {
      // Module boundaries: other modules are reachable only through their index.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: String.raw`^\.\./(?!\.)[^/]+/(?!index\.js$).+`,
              message: 'Import another module only through its index.js.',
            },
          ],
        },
      ],
    },
  },
];
