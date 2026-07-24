export default [
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    rules: {
      'no-unused-vars': 'error',
      'no-undef': 'off',
    },
  },
  { ignores: ['node_modules/**'] },
]
