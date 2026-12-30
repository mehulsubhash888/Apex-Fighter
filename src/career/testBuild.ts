declare const __APEX_TEST_UNLOCK__: boolean | undefined;

/**
 * Compile-time flag enabled strictly in `vite build --mode test-unlock` (`dist-test-unlock/`).
 * Release standalone, Poki, and CrazyGames builds compile this to `false` and strip test-only logic.
 */
export const IS_TEST_UNLOCK_BUILD: boolean =
  typeof __APEX_TEST_UNLOCK__ !== 'undefined' && __APEX_TEST_UNLOCK__ === true;
