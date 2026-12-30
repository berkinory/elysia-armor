import { defineConfig } from 'oxlint'

export default defineConfig({
  plugins: ['typescript', 'unicorn', 'oxc', 'import', 'promise'],
  categories: {
    correctness: 'error', // code that is wrong
    suspicious: 'error', // code that is most likely wrong
    perf: 'off', // micro-optimizations; measured bottlenecks get fixed, not linted
    pedantic: 'off', // opinions; the bug-catching ones are picked below
    style: 'off', // oxfmt owns formatting; the rest is taste
  },
  options: { typeAware: true, reportUnusedDisableDirectives: 'error' },
  rules: {
    // picked: each one catches a real bug or enforces an architecture rule
    'no-console': 'error', // log through evlog
    'no-restricted-properties': [
      'error',
      {
        object: 'process',
        property: 'env',
        message: 'Read config through the validated env module.',
      },
      { object: 'Bun', property: 'env', message: 'Read config through the validated env module.' },
    ],
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'typescript/consistent-type-imports': [
      'error',
      { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
    ],
    'typescript/no-explicit-any': 'error',
    'typescript/no-unsafe-argument': 'error', // the no-unsafe-* family stops `any` from spreading
    'typescript/no-unsafe-assignment': 'error',
    'typescript/no-unsafe-call': 'error',
    'typescript/no-unsafe-member-access': 'error',
    'typescript/no-unsafe-return': 'error',
    'typescript/no-deprecated': 'error', // catches APIs on their way out before the major that removes them
    // `||` on a number or boolean takes the default at 0 or false; on strings an empty-string fallback is usually intended
    'typescript/prefer-nullish-coalescing': [
      'error',
      {
        ignorePrimitives: { string: true },
        ignoreTernaryTests: true,
        ignoreIfStatements: true,
        ignoreBooleanCoercion: true,
      },
    ],
    // a union case added later must not fall into `default` unnoticed; a switch with `default` counts as handled
    'typescript/switch-exhaustiveness-check': [
      'error',
      { considerDefaultExhaustiveForUnions: true },
    ],
    'typescript/only-throw-error': 'error',

    // off inside correctness/suspicious: they mostly fire on correct code
    'typescript/no-unsafe-type-assertion': 'off', // every narrowing cast; untrusted data is validated by a schema instead
    'typescript/unbound-method': 'off', // `Intl` formatters and saved `history` methods are fine
    'typescript/no-base-to-string': 'off', // `String(unknown)` written defensively
    'typescript/consistent-return': 'off', // noImplicitReturns in tsconfig already covers it
    'no-promise-executor-return': 'off', // `new Promise((r) => setTimeout(r, ms))`
    'no-unmodified-loop-condition': 'off', // flags (`while (!stopped)`) set from a signal handler or closure
    'no-unexpected-multiline': 'off', // oxfmt prints chained calls this way
    'unicorn/consistent-function-scoping': 'off', // moves closures around for no measurable gain
    'unicorn/no-array-sort': 'off', // fires on fresh copies too; `[...rows].sort()` is fine
    'unicorn/no-array-reverse': 'off',
    'unicorn/no-new-array': 'off', // `new Array(n).fill(0)` is clear
    'promise/always-return': 'off', // written for .then chains; wrong for async/await code
    'import/no-unassigned-import': 'off', // side-effect imports (CSS, instrumentation) are intentional
    'no-shadow': 'off', // mostly `data`/`error` in nested callbacks
    'no-underscore-dangle': 'off', // naming taste
    'unicorn/prefer-add-event-listener': 'off', // taste
    // cosmetic: the code is correct either way
    'unicorn/no-useless-spread': 'off',
    'typescript/no-unnecessary-type-assertion': 'off',
    'typescript/no-unnecessary-type-conversion': 'off',
    'typescript/no-unnecessary-type-arguments': 'off',
    'typescript/no-unnecessary-type-parameters': 'off',
    'typescript/no-unnecessary-template-expression': 'off',
    'typescript/no-unnecessary-boolean-literal-compare': 'off',
  },
  overrides: [
    { files: ['src/cli.ts'], rules: { 'no-console': 'off' } }, // a command prints
    {
      files: ['test/**'], // reads env, parses untyped JSON, throws what Eden returned
      rules: {
        'no-console': 'off',
        'no-restricted-properties': 'off',
        'typescript/only-throw-error': 'off',
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
      },
    },
  ],
})
