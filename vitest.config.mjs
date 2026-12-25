import { configDefaults, defineConfig } from 'vitest/config';

// .claude/ holds other git worktrees, with their own copies of the tests.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, '**/.claude/**'] },
});
