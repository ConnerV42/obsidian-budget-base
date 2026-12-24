import obsidianmd from 'eslint-plugin-obsidianmd';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['main.js', 'node_modules/', 'scripts/', '*.mjs', '*.config.*'] },
  ...obsidianmd.configs.recommended,
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } }
  },
  {
    // These turn YAML values of any type into text on purpose.
    files: ['src/parser.ts', 'src/compensation.ts', 'src/yamlAdapter.ts'],
    rules: { '@typescript-eslint/no-base-to-string': 'off' }
  },
  {
    // This delete can take many items at once, so it asks first.
    files: ['src/components/AllocationPieChart.tsx'],
    rules: { 'no-alert': 'off' }
  },
  {
    // The tests run this file without a window.
    files: ['src/yamlAdapter.ts'],
    rules: { 'obsidianmd/no-global-this': 'off' }
  }
);
