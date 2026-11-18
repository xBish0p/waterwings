// Lint for `npm run lint` and the code review before each change goes to the Changes panel.
// typescript-eslint and angular-eslint recommended rules, plus the project's own: OnPush components,
// modern control flow, inject() over constructor injection.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import angular from 'angular-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'libs/ui/**', '.angular/**', '.nx/**', 'coverage/**', 'tmp/**', 'out-tsc/**', 'data/**', 'screenshots/**', '.review/**'] },
  {
    files: ['src/**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended, ...angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/prefer-on-push-component-change-detection': 'error',
      '@angular-eslint/prefer-inject': 'error',
      // Elements, or an attribute on a list item (li[app-pool-row] keeps the list a plain ul > li).
      '@angular-eslint/component-selector': ['error', { type: ['element', 'attribute'], prefix: 'app', style: 'kebab-case' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['src/**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {
      '@angular-eslint/template/prefer-control-flow': 'error',
      // spartan's switch is a form control a label can wrap.
      '@angular-eslint/template/label-has-associated-control': ['error', { controlComponents: ['hlm-switch'] }],
    },
  },
  {
    files: ['server/**/*.mjs', 'scripts/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly', fetch: 'readonly', URL: 'readonly', AbortSignal: 'readonly' } },
    rules: { 'no-empty': ['warn', { allowEmptyCatch: true }], 'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }] },
  },
);
